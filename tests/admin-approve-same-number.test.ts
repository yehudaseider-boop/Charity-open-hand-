/**
 * Approving a charity that shares its NPO or PBO number with another charity here needs a written reason, kept in
 * the audit trail (22/11/2026: it was only a warning). The database, checklist and emails are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VERSION_FIELD } from "@/lib/charity/submission-version-field";
import { SAME_NUMBER_FIELD, SPOKE_TO_FIELD, vettingChecks, vettingField } from "@/lib/charity/vetting";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// A decision ends on the charity's page with its outcome in the address (02/12/2026): the redirect is recorded.
const redirects: string[] = [];
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirects.push(to);
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` });
  },
}));
/** Runs an action that may end with a redirect: what it returned, or where it went. */
async function run(p: Promise<unknown>): Promise<{ ok: boolean; message?: string; to?: string }> {
  try {
    return (await p) as { ok: boolean; message?: string };
  } catch (e) {
    if (String((e as { digest?: string }).digest).startsWith("NEXT_REDIRECT")) return { ok: true, to: redirects.at(-1) };
    throw e;
  }
}
const audits: { action: string; details?: Record<string, unknown> }[] = [];
let updates = 0;
const rows: Record<string, unknown>[] = [];
let same: { id: string; name: string; status: string }[] = [];
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (a: { action: string; details?: Record<string, unknown> }) => void audits.push(a) }));
vi.mock("@/lib/charity/emails", async (orig) => ({ ...(await orig<object>()), notifyCharity: async () => mailOk }));
/** Whether the charity's email goes (false: it failed, or email isn't switched on here). */
let mailOk = true;
vi.mock("@/lib/charity/checklist", () => ({ applicationChecklist: () => [], isComplete: () => true }));
vi.mock("@/lib/charity/same-number", () => ({ charitiesWithSameNumber: async () => same }));
/** Only charities with s18A approval and a signed mandate are approved (08/12/2026). */
let s18aRef: string | null = "0930/012/345";
let mandateDocs: { document_type: string; signed_on: string | null; storage_path: string }[] = [];
/** What the application looks like now in the database (a change since the page was opened shows as another version). */
let currentVersion = "v1";
vi.mock("@/lib/charity/submission-version", async (orig) => ({
  ...(await orig<object>()),
  readSubmissionVersion: async () => ({ version: currentVersion, charityUpdatedAt: "c-time", privUpdatedAt: "p-time" }),
}));
vi.mock("@/lib/charity/queries", () => ({
  loadCharityForManager: async () => ({
    charity: { id: "c1", slug: "meals", status: "pending_review", npo_number: "930-012", pbo_number: "930012345", s18a_reference: s18aRef },
    priv: { contact_email: "office@meals.test" },
    documents: mandateDocs,
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["eq", "is"]) q[m] = () => q;
      q.update = (row: Record<string, unknown>) => ((updates++), rows.push(row), q);
      q.select = async () => ({ data: [{ id: "c1" }], error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok);
      return q;
    },
  }),
}));

const { approveCharity, rejectCharity } = await import("@/app/admin/charities/[id]/actions");
const { charityDecisionNotice } = await import("@/lib/admin/charity-decision-notice");
const form = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const c of vettingChecks) f.set(vettingField(c.key), "on");
  f.set("confirm_s18a", "on");
  f.set("confirm_mandate", "on");
  f.set(VERSION_FIELD, "v1");
  f.set(SPOKE_TO_FIELD, "Jo Smith, treasurer, by phone on 22/11/2026");
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
};

beforeEach(() => {
  audits.length = 0;
  updates = 0;
  rows.length = 0;
  same = [];
  mailOk = true;
  currentVersion = "v1";
  s18aRef = "0930/012/345";
  mandateDocs = [{ document_type: "receipting_mandate", signed_on: "2026-12-01", storage_path: "c1/mandate.pdf" }];
});

describe("approving needs s18A approval and a signed mandate (Yehuda, 08/12/2026: \"We only taking with 18A\")", () => {
  it("refuses without an s18A reference number, and changes nothing", async () => {
    s18aRef = null;
    const r = await run(approveCharity("c1", { ok: false }, form()));
    expect(r).toEqual({ ok: false, message: "This charity has no s18A reference number. Send the application back for it." });
    expect(updates).toBe(0);
  });

  it("refuses without both receipt ticks", async () => {
    for (const missing of ["confirm_s18a", "confirm_mandate"]) {
      const f = form();
      f.delete(missing);
      const r = await run(approveCharity("c1", { ok: false }, f));
      expect(r.ok, missing).toBe(false);
    }
    expect(updates).toBe(0);
  });

  it("refuses without a signed mandate with a signing date", async () => {
    mandateDocs = [{ document_type: "receipting_mandate", signed_on: null, storage_path: "c1/mandate.pdf" }];
    const r = await run(approveCharity("c1", { ok: false }, form()));
    expect(r).toEqual({ ok: false, message: "No signed mandate with a signing date has been uploaded." });
    expect(updates).toBe(0);
  });

  it("approves with both, and the audit trail says both were confirmed", async () => {
    const r = await run(approveCharity("c1", { ok: false }, form()));
    expect(r.ok).toBe(true);
    expect(audits[0].details).toMatchObject({ s18a_confirmed: true, mandate_confirmed: true });
    // In the same write as the approval: listed means able to issue s18A receipts.
    const approval = rows.find((r) => r.status === "approved")!;
    expect(approval).toMatchObject({ is_s18a: true, mandate_document_path: "c1/mandate.pdf" });
    expect(typeof approval.s18a_confirmed_at).toBe("string");
    expect(approval.mandate_signed_at).toMatch(/^2026-12-01T00:00:00/);
  });
});

describe("approving a charity whose number another charity here also has", () => {
  it("no other charity has it: approved as before, with no reason asked", async () => {
    const r = await run(approveCharity("c1", { ok: false }, form()));
    expect(r.ok).toBe(true);
    expect(audits[0].details).not.toHaveProperty("same_number_note");
  });

  it("another charity has it: refused without a reason, naming it, and nothing is changed", async () => {
    same = [{ id: "c2", name: "Hope Meals NPC", status: "approved" }];
    const r = await approveCharity("c1", { ok: false }, form());
    expect(r.ok).toBe(false);
    expect(r.message).toContain("Hope Meals NPC");
    expect(updates).toBe(0);
    expect(audits).toHaveLength(0);
  });

  it("with a reason: approved, and the reason and the other charity are kept in the audit trail", async () => {
    same = [{ id: "c2", name: "Hope Meals NPC", status: "rejected" }];
    const r = await run(approveCharity("c1", { ok: false }, form({ [SAME_NUMBER_FIELD]: "The other listing was their first try, sent back and closed." })));
    expect(r.ok).toBe(true);
    expect(audits[0]).toMatchObject({ action: "charity.approved", details: { same_number_as: ["c2"], same_number_note: "The other listing was their first try, sent back and closed." } });
  });
});

describe("approving says the charity was emailed only when the email went (review 23/11/2026)", () => {
  it("still approves when the email didn't go, and says so plainly", async () => {
    const sent = await run(approveCharity("c1", { ok: false }, form()));
    expect(charityDecisionNotice(new URLSearchParams(sent.to!.split("?")[1]).get("done"))?.text).toBe("Approved. The charity has been emailed.");
    mailOk = false;
    const notSent = await run(approveCharity("c1", { ok: false }, form()));
    expect(charityDecisionNotice(new URLSearchParams(notSent.to!.split("?")[1]).get("done"))).toEqual({ tone: "warning", text: "Approved. We couldn't email the charity, so please let them know." });
  });
});

describe("a decision's outcome shows after the status changes (real-person pass 02/12/2026)", () => {
  // The Decision box is only shown while the application waits for review, so its own message vanished with it.
  it("approving ends on the charity's page with the outcome in the address", async () => {
    expect(await run(approveCharity("c1", { ok: false }, form()))).toEqual({ ok: true, to: "/admin/charities/c1?done=approved" });
  });

  it("sending back does too, and says plainly when the charity wasn't emailed what to fix", async () => {
    const reason = new FormData();
    reason.set("reason", "The bank letter is for another account.");
    expect(await run(rejectCharity("c1", { ok: false }, reason))).toEqual({ ok: true, to: "/admin/charities/c1?done=sent_back" });
    expect(charityDecisionNotice("sent_back")?.text).toBe("Sent back to the charity, and they've been emailed what to fix.");
    mailOk = false;
    expect((await run(rejectCharity("c1", { ok: false }, reason))).to).toBe("/admin/charities/c1?done=sent_back_not_emailed");
    expect(charityDecisionNotice("sent_back_not_emailed")?.text).toBe("Sent back to the charity. We couldn't email them what to fix, so please let them know.");
  });

  it("shows only words from its own list, never what was typed into the address", () => {
    expect(charityDecisionNotice("<b>made up</b>")).toBeNull();
    expect(charityDecisionNotice(undefined)).toBeNull();
    expect(charityDecisionNotice(["approved"])).toBeNull();
    expect(charityDecisionNotice("toString")).toBeNull();
  });
});

describe("approving an application that changed since it was opened (review 23/11/2026)", () => {
  it("refuses, changes nothing and records nothing, so a changed bank account is never marked as checked unseen", async () => {
    currentVersion = "v2";
    const r = await approveCharity("c1", { ok: false }, form());
    expect(r).toEqual({ ok: false, message: "This application changed since you opened it. Refresh the page and check it again." });
    expect(updates).toBe(0);
    expect(audits).toHaveLength(0);
  });

  it("refuses a form that carries no version at all", async () => {
    const f = form();
    f.delete(VERSION_FIELD);
    expect((await approveCharity("c1", { ok: false }, f)).ok).toBe(false);
    expect(updates).toBe(0);
  });
});
