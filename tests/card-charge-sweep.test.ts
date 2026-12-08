/**
 * The hourly check for monthly donations whose card charge changed since the donor agreed (Yehuda, 07/12/2026: "email
 * once"). It flags them (and clears the flag when the charge is back to the agreed one), claiming each active one just
 * before its email (never twice for the same change; a later different change is emailed), never emails a paused one,
 * counts a send that may have gone as sent, gives the claim back and stops for the hour when the email service is
 * busy, leaves everyone unclaimed while email is off, and does nothing with no rates known. The database and email
 * service are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { monthlyCardChargeAt, type CardChargeRates } from "@/lib/fees";
import { EmailError, EmailMaybeSent } from "@/lib/email";

vi.mock("server-only", () => ({}));
const RATES: CardChargeRates = { percentPpm: 29_000, fixedCents: 100, vatOnTopPpm: 150_000 };
let rates: CardChargeRates | null = RATES;
vi.mock("@/lib/donations/card-charge", async (orig) => {
  const real = await orig<typeof import("@/lib/donations/card-charge")>();
  return { ...real, cardChargeRates: () => rates };
});

let rows: Record<string, unknown>[] = [];
/** Ids another run (or the donor) changed between the read and the claim: the claim doesn't win them. */
let lostClaims = new Set<string>();
/** What the claim answers with: the rows as they now stand (by default as read). */
let claimedAs: Record<string, unknown>[] | null = null;
const updates: { ids: unknown; patch: unknown; filters: unknown[][] }[] = [];
const audits: { entityId: string; details: Record<string, unknown> }[] = [];
const sent: { to: string; subject: string; text: string }[] = [];
let sendFails: unknown = null;
let sendSkips = false;
let transportName = "test";

function builder(table: string) {
  const b: Record<string, unknown> = {};
  let patch: Record<string, unknown> | null = null;
  let ids: string[] = [];
  const filters: unknown[][] = [];
  const self = () => b;
  for (const m of ["select", "not", "gt", "order", "limit", "is"]) b[m] = (...a: unknown[]) => (filters.push([m, ...a]), b);
  b.eq = (...a: unknown[]) => {
    filters.push(["eq", ...a]);
    if (a[0] === "id") ids = [a[1] as string];
    return b;
  };
  b.in = (col: string, v: string[]) => {
    if (col === "id") ids = v;
    return self();
  };
  b.update = (p: Record<string, unknown>) => {
    patch = p;
    return b;
  };
  b.then = (resolve: (v: unknown) => void) => {
    if (patch) {
      updates.push({ ids, patch, filters });
      // A claim (setting the flag) wins only the rows still unflagged; a clear or a give-back answers with the ids.
      const now = claimedAs ?? rows;
      const won = patch.card_charge_changed_at ? now.filter((r) => ids.includes(r.id as string) && !lostClaims.has(r.id as string)) : rows.filter((r) => ids.includes(r.id as string));
      return resolve({ data: won, error: null });
    }
    if (table === "recurring_donations") return resolve({ data: rows, error: null });
    if (table === "donation_checkout_details") return resolve({ data: rows.map((r) => ({ donation_id: r.first_donation_id, email: `${r.id}@example.org` })), error: null });
    return resolve({ data: [], error: null });
  };
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (e: { entityId: string; details: Record<string, unknown> }) => void audits.push(e) }));
vi.mock("@/lib/email", async (orig) => {
  const real = await orig<typeof import("@/lib/email")>();
  return {
    ...real,
    getEmailTransport: () => ({
      get name() {
        return transportName;
      },
      send: async (m: { to: string; subject: string; text: string }) => {
        if (sendFails) throw sendFails;
        if (sendSkips) return "skipped";
        sent.push(m);
        return "sent";
      },
    }),
  };
});

const { sweepCardChargeChanges, EMAILED_ACTION } = await import("@/lib/donations/card-charge-sweep");

const today = monthlyCardChargeAt(20_000, 0, true, RATES);
const monthly = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  status: "active",
  amount_cents: 20_000,
  contribution_cents: 0,
  covers_card_charge: true,
  card_charge_cents: today - 75,
  card_charge_changed_at: null,
  first_donation_id: `d-${id}`,
  charities: { name_en: "Sample Home" },
  ...over,
});
const later = () => Date.now() + 10_000;

const NOW = new Date("2026-12-07T12:00:00Z");
const CLAIM = { card_charge_changed_at: NOW.toISOString() };
const GIVE_BACK = { card_charge_changed_at: null };

beforeEach(() => {
  rates = RATES;
  rows = [];
  lostClaims = new Set();
  claimedAs = null;
  updates.length = 0;
  audits.length = 0;
  sent.length = 0;
  sendFails = null;
  sendSkips = false;
  transportName = "test";
  process.env.SITE_URL = "https://test.givezy.co.za";
});

describe("the hourly card charge check", () => {
  it("claims a changed one by setting its flag just before the email (only where unset, as read), then emails its donor", async () => {
    rows = [monthly("a")];
    const r = await sweepCardChargeChanges(later(), NOW);
    expect(r).toMatchObject({ checked: 1, flagged: 1, emailed: 1, finished: true });
    expect(updates).toHaveLength(1);
    expect(updates[0].ids).toEqual(["a"]);
    expect(updates[0].patch).toEqual(CLAIM);
    expect(updates[0].filters).toEqual(expect.arrayContaining([["eq", "status", "active"], ["is", "card_charge_changed_at", null], ["eq", "covers_card_charge", true], ["eq", "card_charge_cents", today - 75]]));
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("a@example.org");
    expect(sent[0].subject).toBe("The card charge on your monthly donation has changed");
    const fmt = (c: number) => `R${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;
    expect(sent[0].text).toContain(`so you agreed to ${fmt(20_000 + today - 75)} a month`);
    expect(sent[0].text).toContain(`so it would be ${fmt(20_000 + today)} a month`);
    expect(sent[0].text).toContain("https://test.givezy.co.za/account");
    expect(audits).toEqual([expect.objectContaining({ action: EMAILED_ACTION, entityId: "a", details: { agreed_cents: today - 75, today_cents: today } })]);
  });
  it("claims and emails one at a time, so each claim is made just before its own email", async () => {
    rows = [monthly("a"), monthly("b")];
    const r = await sweepCardChargeChanges(later(), NOW);
    expect(r).toMatchObject({ flagged: 2, emailed: 2 });
    expect(updates.map((u) => u.ids)).toEqual([["a"], ["b"]]);
  });
  it("never emails one already flagged (told, or just undone), and doesn't email when another run or the donor got there first", async () => {
    rows = [monthly("a", { card_charge_changed_at: "2026-12-07T10:00:00Z" })];
    expect((await sweepCardChargeChanges(later(), NOW)).emailed).toBe(0);
    expect(updates).toEqual([]);
    rows = [monthly("b")];
    lostClaims = new Set(["b"]);
    expect((await sweepCardChargeChanges(later(), NOW)).emailed).toBe(0);
    expect(sent).toEqual([]);
  });
  it("gives the flag back when the claimed row no longer has a question (the charge is back), without an email", async () => {
    rows = [monthly("a")];
    claimedAs = [monthly("a", { card_charge_cents: today })];
    const r = await sweepCardChargeChanges(later(), NOW);
    expect(r).toMatchObject({ flagged: 0, emailed: 0 });
    expect(updates.map((u) => [u.ids, u.patch])).toEqual([[["a"], CLAIM], [["a"], GIVE_BACK]]);
    expect(sent).toEqual([]);
  });
  it("flags a paused one but doesn't email it, and clears the flag once the charge is back to the agreed one", async () => {
    rows = [monthly("p", { status: "paused" }), monthly("b", { card_charge_cents: today, card_charge_changed_at: "2026-12-07T10:00:00Z" })];
    const r = await sweepCardChargeChanges(later(), NOW);
    expect(r).toMatchObject({ flagged: 1, cleared: 1, emailed: 0 });
    expect(updates.map((u) => [u.ids, u.patch])).toEqual([
      [["b"], GIVE_BACK],
      [["p"], CLAIM],
    ]);
    expect(sent).toEqual([]);
  });
  it("counts a send that may have gone as sent (never sent again), and records a refusal so it isn't tried again", async () => {
    rows = [monthly("a")];
    sendFails = new EmailMaybeSent("cut off");
    await sweepCardChargeChanges(later(), NOW);
    expect(audits[0].details).toEqual({ agreed_cents: today - 75, today_cents: today, maybe_sent: true });
    expect(updates.map((u) => u.patch)).toEqual([CLAIM]);
    audits.length = 0;
    updates.length = 0;
    sendFails = new EmailError("bad address", 422);
    await sweepCardChargeChanges(later(), NOW);
    expect(audits[0].details).toEqual({ agreed_cents: today - 75, today_cents: today, not_sent: "refused" });
    expect(updates.map((u) => u.patch)).toEqual([CLAIM]);
  });
  it("gives that claim back and stops when the email service is busy; the rest stay unclaimed for the next hour", async () => {
    rows = [monthly("a"), monthly("b")];
    sendFails = new EmailError("slow down", 429);
    const r = await sweepCardChargeChanges(later(), NOW);
    expect(r.emailed).toBe(0);
    expect(r.finished).toBe(false);
    expect(audits).toEqual([]);
    expect(updates.map((u) => [u.ids, u.patch])).toEqual([[["a"], CLAIM], [["a"], GIVE_BACK]]);
    // The give-back only undoes this run's own claim.
    expect(updates[1].filters).toContainEqual(["eq", "card_charge_changed_at", NOW.toISOString()]);
  });
  it("keeps the flag and records it when the address is held back (not on the test list, or erased), so it isn't tried every hour", async () => {
    rows = [monthly("a")];
    sendSkips = true;
    const r = await sweepCardChargeChanges(later(), NOW);
    expect(r).toMatchObject({ flagged: 1, emailed: 0 });
    expect(updates.map((u) => u.patch)).toEqual([CLAIM]);
    expect(audits[0].details).toEqual({ agreed_cents: today - 75, today_cents: today, not_sent: "skipped" });
  });
  it("claims and emails nobody while email is off here, so they are emailed once it is on", async () => {
    rows = [monthly("a"), monthly("p", { status: "paused" })];
    transportName = "console";
    const r = await sweepCardChargeChanges(later(), NOW);
    expect(r).toMatchObject({ emailOff: true, emailed: 0, flagged: 1 });
    // Only the paused one is flagged (it gets no email either way).
    expect(updates.map((u) => [u.ids, u.patch])).toEqual([[["p"], CLAIM]]);
    expect(sent).toEqual([]);
    expect(audits).toEqual([]);
  });
  it("does nothing with no rates known", async () => {
    rows = [monthly("a")];
    rates = null;
    expect(await sweepCardChargeChanges(later(), NOW)).toMatchObject({ skipped: "no rates", checked: 0 });
    expect(updates).toEqual([]);
    expect(sent).toEqual([]);
  });
});
