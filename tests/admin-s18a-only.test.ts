/**
 * Givezy lists only charities that can issue s18A receipts (Yehuda, 08/12/2026: "We only taking with 18A", then
 * "hide them at once"). Removing s18A from a listed charity suspends it in the same write, and a suspended charity
 * comes back only once it can issue s18A receipts again. The database and emails are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/charity/public-cache", () => ({ revalidateCharityPages: async () => {} }));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
const audits: { action: string; details?: Record<string, unknown> }[] = [];
vi.mock("@/lib/audit", () => ({ logAudit: async (a: { action: string; details?: Record<string, unknown> }) => void audits.push(a) }));
const mails: { subject: string }[] = [];
vi.mock("@/lib/charity/emails", async (orig) => ({ ...(await orig<object>()), notifyCharity: async (m: { subject: string }) => (mails.push(m), true) }));

type Charity = { id: string; slug: string; name_en: string; status: string; is_s18a: boolean; mandate_signed_at: string | null; gateway_subaccount_ref: string | null };
let charity: Charity;
vi.mock("@/lib/charity/queries", () => ({
  loadCharityForManager: async () => ({ charity, priv: { contact_email: "office@meals.test" }, documents: [] }),
}));
const writes: Record<string, unknown>[] = [];
/** The conditions on each write, as "method column value", and whether a write finds its row (false: someone else changed it). */
const filters: string[] = [];
let rowStillThere = true;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["eq", "is", "not"]) q[m] = (...args: unknown[]) => (filters.push([m, ...args].join(" ")), q);
      q.update = (row: Record<string, unknown>) => (writes.push(row), q);
      q.select = async () => ({ data: rowStillThere ? [{ id: "c1" }] : [], error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok);
      return q;
    },
  }),
}));

const { reinstateCharity, revokeS18a } = await import("@/app/admin/charities/[id]/actions");
const reason = (text = "SARS withdrew the approval on 05/12/2026") => {
  const f = new FormData();
  f.set("reason", text);
  return f;
};

beforeEach(() => {
  audits.length = 0;
  mails.length = 0;
  writes.length = 0;
  filters.length = 0;
  rowStillThere = true;
  charity = { id: "c1", slug: "meals", name_en: "Meals Fund", status: "approved", is_s18a: true, mandate_signed_at: "2026-12-01T00:00:00+02:00", gateway_subaccount_ref: "sub_1" };
});

describe("removing s18A from a listed charity hides it at once", () => {
  it("suspends it in the same write, logs both, and emails the reason", async () => {
    const r = await revokeS18a("c1", { ok: false }, reason());
    expect(r.ok).toBe(true);
    expect(writes).toEqual([{ is_s18a: false, s18a_confirmed_at: null, status: "suspended", rejection_reason: "SARS withdrew the approval on 05/12/2026" }]);
    expect(audits.map((a) => a.action)).toEqual(["charity.s18a_revoked", "charity.suspended"]);
    expect(audits[1].details).toMatchObject({ because: "s18a_revoked" });
    expect(mails).toHaveLength(1);
    expect(r.message).toContain("The charity is now suspended: hidden, and it can't receive donations.");
    // Only from the status the page read, so a reinstate at the same moment can't leave it listed without s18A.
    expect(filters).toContain("eq status approved");
  });

  it("says plainly when someone else changed the charity at the same moment, and logs and emails nothing", async () => {
    rowStillThere = false;
    const r = await revokeS18a("c1", { ok: false }, reason());
    expect(r).toEqual({ ok: false, message: "Someone else changed this charity just now. Refresh the page to see where it stands." });
    expect(audits).toHaveLength(0);
    expect(mails).toHaveLength(0);
  });

  it("leaves a charity that isn't listed where it is", async () => {
    charity.status = "pending_review";
    const r = await revokeS18a("c1", { ok: false }, reason());
    expect(r.ok).toBe(true);
    expect(writes).toEqual([{ is_s18a: false, s18a_confirmed_at: null }]);
    expect(audits.map((a) => a.action)).toEqual(["charity.s18a_revoked"]);
    expect(mails).toHaveLength(0);
  });

  it("asks for a reason first and changes nothing without one", async () => {
    const r = await revokeS18a("c1", { ok: false }, reason(""));
    expect(r.ok).toBe(false);
    expect(writes).toHaveLength(0);
  });
});

describe("reinstating needs s18A again", () => {
  beforeEach(() => {
    charity.status = "suspended";
  });

  it("refuses when the charity can't issue s18A receipts, and changes nothing", async () => {
    for (const change of [{ is_s18a: false }, { mandate_signed_at: null }]) {
      // Each half on its own: s18A without a signed mandate, and a signed mandate without s18A.
      Object.assign(charity, { is_s18a: true, mandate_signed_at: "2026-12-01T00:00:00+02:00" }, change);
      const r = await reinstateCharity("c1", { ok: false });
      expect(r).toEqual({ ok: false, message: "This charity can't issue s18A receipts, so it can't be listed. Confirm its s18A approval and signed mandate under s18A receipts first." });
    }
    expect(writes).toHaveLength(0);
  });

  it("lists it again when it can", async () => {
    const r = await reinstateCharity("c1", { ok: false });
    expect(r).toEqual({ ok: true, message: "Reinstated." });
    expect(writes).toEqual([{ status: "approved", rejection_reason: null }]);
    // Still able to issue s18A receipts at the moment of the write, not only when the page read it.
    expect(filters).toEqual(expect.arrayContaining(["eq status suspended", "eq is_s18a true", "not mandate_signed_at is "]));
  });
});
