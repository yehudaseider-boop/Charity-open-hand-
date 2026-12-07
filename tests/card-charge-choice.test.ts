/**
 * A monthly donor whose card charge changed since they agreed (Yehuda, 07/12/2026): agree to the new amount, stop
 * covering the card charge, or undo an agreement just made. Only their own active or paused monthly donation; the
 * amount they saw is checked again (a rate change in between changes nothing); each change is guarded on the row as
 * read and written to the audit log, which Undo reads back. The database is a stand-in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { monthlyCardChargeAt, type CardChargeRates } from "@/lib/fees";

vi.mock("server-only", () => ({}));
const RATES: CardChargeRates = { percentPpm: 29_000, fixedCents: 100, vatOnTopPpm: 150_000 };
let rates: CardChargeRates | null = RATES;
vi.mock("@/lib/donations/card-charge", async (orig) => {
  const real = await orig<typeof import("@/lib/donations/card-charge")>();
  return { ...real, cardChargeRates: () => rates };
});

type Call = { table: string; op: string; args: unknown[] };
const calls: Call[] = [];
let row: Record<string, unknown> | null;
let auditRows: Record<string, unknown>[] = [];
let updateMatches = true;
/** What a read finds once an update has been tried (null: the same row). */
let rowAfterSave: Record<string, unknown> | null = null;
let saveTried = false;
const audits: { action: string; details: Record<string, unknown> }[] = [];

function builder(table: string) {
  const b: Record<string, unknown> = {};
  let op = "select";
  const chain = (name: string) => (...args: unknown[]) => {
    calls.push({ table, op: name, args });
    if (name === "update") {
      op = "update";
      saveTried = true;
    }
    return b;
  };
  for (const m of ["select", "eq", "in", "not", "gt", "order", "limit", "update", "or"]) b[m] = chain(m);
  b.maybeSingle = async () => ({ data: saveTried && rowAfterSave ? rowAfterSave : row, error: null });
  b.then = (resolve: (v: unknown) => void) => {
    if (table === "audit_log") return resolve({ data: auditRows, error: null });
    if (op === "update") return resolve({ data: updateMatches ? [{ id: row?.id }] : [], error: null });
    return resolve({ data: [], error: null });
  };
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => builder(t) }) }));
let auditFails = false;
vi.mock("@/lib/audit", () => ({
  logAudit: async (e: { action: string; details: Record<string, unknown> }) => {
    if (auditFails) throw new Error("audit down");
    audits.push(e);
  },
}));

const { agreeToNewCardCharge, stopCoveringCardCharge, undoAgreedCardCharge, AGREED_ACTION } = await import("@/lib/donations/card-charge-choice");

const ID = "6f52c335-dd9e-4ee2-8843-7eee93fceb76";
const today = monthlyCardChargeAt(20_000, 0, true, RATES);
const agreed = today - 75; // the rates went up since they agreed
const updates = () => calls.filter((c) => c.op === "update").map((c) => c.args[0]);
const guards = () => calls.filter((c) => c.op === "eq" && c.table === "recurring_donations").map((c) => c.args);

beforeEach(() => {
  rates = RATES;
  calls.length = 0;
  audits.length = 0;
  auditRows = [];
  updateMatches = true;
  rowAfterSave = null;
  saveTried = false;
  auditFails = false;
  row = { id: ID, status: "active", amount_cents: 20_000, contribution_cents: 0, covers_card_charge: true, card_charge_cents: agreed, card_charge_changed_at: "2026-12-07T10:00:00Z", next_charge_at: "2027-01-05T06:00:00Z", charities: { name_en: "Sample Home" } };
});

describe("agreeing to the new card charge", () => {
  it("saves today's charge as the agreed one, clears the flag, guarded on the row as read, and audits it", async () => {
    const r = await agreeToNewCardCharge("u1", ID, 20_000 + today, "website");
    expect(r).toEqual({ ok: true, kind: "agreed", totalCents: 20_000 + today, charityName: "Sample Home", status: "active", nextChargeAt: "2027-01-05T06:00:00Z", undoable: true });
    expect(updates()).toEqual([{ card_charge_cents: today, card_charge_changed_at: null }]);
    expect(guards()).toEqual(expect.arrayContaining([["id", ID], ["covers_card_charge", true], ["card_charge_cents", agreed]]));
    // Only the donor's own: the read is joined to their user id.
    expect(calls).toContainEqual({ table: "recurring_donations", op: "eq", args: ["donors.user_id", "u1"] });
    expect(audits).toEqual([{ actorUserId: "u1", action: AGREED_ACTION, entityType: "recurring_donation", entityId: ID, details: { from_cents: agreed, to_cents: today, monthly_total_cents: 20_000 + today, via: "website" } }]);
  });
  it("changes nothing when the amount shown is not today's (the rates moved in between)", async () => {
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today + 1, "app")).toEqual({ ok: false, reason: "moved" });
    expect(updates()).toEqual([]);
    expect(audits).toEqual([]);
  });
  it("changes nothing when the row changed since it was read", async () => {
    updateMatches = false;
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website")).toEqual({ ok: false, reason: "moved" });
    expect(audits).toEqual([]);
  });
  it("has nothing to agree to when the charge is the agreed one, the rates are unknown, or it isn't covered", async () => {
    row = { ...row, card_charge_cents: today };
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website")).toEqual({ ok: false, reason: "nothing" });
    row = { ...row, card_charge_cents: agreed };
    rates = null;
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website")).toEqual({ ok: false, reason: "nothing" });
    rates = RATES;
    row = { ...row, covers_card_charge: false };
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website")).toEqual({ ok: false, reason: "nothing" });
    expect(updates()).toEqual([]);
  });
  it("refuses another person's, a stopped one and a bad id", async () => {
    row = null;
    expect(await agreeToNewCardCharge("u2", ID, 20_000 + today, "website")).toEqual({ ok: false, reason: "gone" });
    row = { id: ID, status: "failed", amount_cents: 20_000, contribution_cents: 0, covers_card_charge: true, card_charge_cents: agreed };
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website")).toEqual({ ok: false, reason: "gone" });
    expect(await agreeToNewCardCharge("u1", "not-an-id", 20_000 + today, "website")).toEqual({ ok: false, reason: "gone" });
    expect(updates()).toEqual([]);
  });
  it("counts the contribution in the amounts, worked out on the whole payment", async () => {
    row = { ...row, contribution_cents: 1_000 };
    const t = monthlyCardChargeAt(20_000, 1_000, true, RATES);
    row = { ...row, card_charge_cents: t + 50 };
    const r = await agreeToNewCardCharge("u1", ID, 21_000 + t, "website");
    expect(r.ok && r.totalCents).toBe(21_000 + t);
  });
});

describe("while a payment is being collected", () => {
  const now = new Date("2027-01-05T06:05:00Z");
  const guard = `last_attempt_at.is.null,last_attempt_at.lt.${new Date(now.getTime() - 10 * 60_000).toISOString()}`;
  const ors = () => calls.filter((c) => c.op === "or" && c.table === "recurring_donations").map((c) => c.args[0]);
  const justAgreed = () => [{ action: AGREED_ACTION, actor_user_id: "u1", details: { from_cents: agreed, to_cents: today }, created_at: "2027-01-05T05:50:00Z" }];
  it("changes nothing for 10 minutes after a collection started: agree, stop and undo all wait", async () => {
    row = { ...row, last_attempt_at: "2027-01-05T06:00:00Z" };
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website", now)).toEqual({ ok: false, reason: "busy" });
    expect(await stopCoveringCardCharge("u1", ID, 20_000, "website", now)).toEqual({ ok: false, reason: "busy" });
    row = { ...row, card_charge_cents: today };
    auditRows = justAgreed();
    expect(await undoAgreedCardCharge("u1", ID, "website", now)).toEqual({ ok: false, reason: "busy" });
    expect(updates()).toEqual([]);
  });
  it("is answered once the collection is over, or when the payment date has passed with nothing being collected", async () => {
    row = { ...row, last_attempt_at: "2027-01-05T05:50:00Z", next_charge_at: "2027-01-05T06:00:00Z" };
    expect((await agreeToNewCardCharge("u1", ID, 20_000 + today, "website", now)).ok).toBe(true);
  });
  it("guards each save itself too (agree, stop and undo), so a collection that starts after the read still wins", async () => {
    await agreeToNewCardCharge("u1", ID, 20_000 + today, "website", now);
    expect(ors()).toEqual([guard]);
    calls.length = 0;
    await stopCoveringCardCharge("u1", ID, 20_000, "website", now);
    expect(ors()).toEqual([guard]);
    calls.length = 0;
    row = { ...row, card_charge_cents: today };
    auditRows = justAgreed();
    await undoAgreedCardCharge("u1", ID, "website", now);
    expect(ors()).toEqual([guard]);
  });
  it("says it's busy, not that the charge moved, when a collection claimed it between the read and the save", async () => {
    updateMatches = false;
    // The read after the save matched nothing sees the collection's claim.
    rowAfterSave = { ...row, last_attempt_at: "2027-01-05T06:04:00Z" };
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website", now)).toEqual({ ok: false, reason: "busy" });
    // Nothing being collected: the row itself changed.
    rowAfterSave = null;
    saveTried = false;
    expect(await agreeToNewCardCharge("u1", ID, 20_000 + today, "website", now)).toEqual({ ok: false, reason: "moved" });
  });
});

describe("when the agreement's record can't be written", () => {
  it("still saves the agreement, but says Undo can't take it back", async () => {
    auditFails = true;
    const r = await agreeToNewCardCharge("u1", ID, 20_000 + today, "website");
    expect(r.ok && r.undoable).toBe(false);
    expect(updates()).toHaveLength(1);
  });
});

describe("stopping covering the card charge", () => {
  it("turns covering off for the amount shown (gift and contribution), guarded, and audits it", async () => {
    const r = await stopCoveringCardCharge("u1", ID, 20_000, "app");
    expect(r.ok && r.kind).toBe("stopped");
    expect(r.ok && r.totalCents).toBe(20_000);
    expect(updates()).toEqual([{ covers_card_charge: false, card_charge_cents: null, card_charge_changed_at: null }]);
    expect(guards()).toEqual(expect.arrayContaining([["covers_card_charge", true], ["card_charge_cents", agreed]]));
    expect(audits[0]).toMatchObject({ action: "monthly.card_charge_cover_stopped", details: { from_cents: agreed, monthly_total_cents: 20_000, via: "app" } });
  });
  it("changes nothing for another amount, or when there is no question to answer", async () => {
    expect(await stopCoveringCardCharge("u1", ID, 20_001, "app")).toEqual({ ok: false, reason: "moved" });
    row = { ...row, card_charge_cents: today };
    expect(await stopCoveringCardCharge("u1", ID, 20_000, "app")).toEqual({ ok: false, reason: "nothing" });
    expect(updates()).toEqual([]);
  });
});

describe("undoing an agreement", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const justAgreed = (over: Record<string, unknown> = {}) => [{ action: AGREED_ACTION, actor_user_id: "u1", details: { from_cents: agreed, to_cents: today }, created_at: "2026-12-07T11:30:00Z", ...over }];
  it("puts the charge agreed before back, flagged again since today's differs, and audits it", async () => {
    row = { ...row, card_charge_cents: today, card_charge_changed_at: null };
    auditRows = justAgreed();
    const r = await undoAgreedCardCharge("u1", ID, "website", now);
    expect(r.ok && r.kind).toBe("undone");
    expect(r.ok && r.totalCents).toBe(20_000 + agreed);
    expect(updates()).toEqual([{ card_charge_cents: agreed, card_charge_changed_at: now.toISOString() }]);
    expect(guards()).toEqual(expect.arrayContaining([["card_charge_cents", today]]));
    expect(audits[0]).toMatchObject({ action: "monthly.card_charge_agreed_undone", details: { from_cents: today, to_cents: agreed } });
  });
  it("is refused after an hour, for someone else's agreement, when the latest change wasn't an agreement, or the charge has moved on", async () => {
    row = { ...row, card_charge_cents: today };
    auditRows = justAgreed({ created_at: "2026-12-07T10:59:00Z" });
    expect(await undoAgreedCardCharge("u1", ID, "website", now)).toEqual({ ok: false, reason: "too_late" });
    auditRows = justAgreed({ actor_user_id: "u2" });
    expect(await undoAgreedCardCharge("u1", ID, "website", now)).toEqual({ ok: false, reason: "too_late" });
    auditRows = justAgreed({ action: "monthly.card_charge_agreed_undone" });
    expect(await undoAgreedCardCharge("u1", ID, "website", now)).toEqual({ ok: false, reason: "too_late" });
    auditRows = justAgreed();
    row = { ...row, card_charge_cents: today + 1 };
    expect(await undoAgreedCardCharge("u1", ID, "website", now)).toEqual({ ok: false, reason: "too_late" });
    expect(updates()).toEqual([]);
  });
});
