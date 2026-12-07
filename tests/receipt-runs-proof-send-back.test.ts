/**
 * Decision 10 (Yehuda 07/12/2026): when Givezy doesn't accept a proof document, every other list of that charity waiting
 * for Givezy's check, in a tax year of the gifts the document covers, goes back in one update with the same note and one
 * audit entry. Lists being issued or already issued are never touched (only "charity_approved" changes). The database is
 * a stand-in that records the update's filters.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
  runs: [] as { id: string; charity_id: string; tax_year: number; status: string; cancelled_reason?: string }[],
  updates: 0,
  audits: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/audit", () => ({ logAudit: async (a: Record<string, unknown>) => void db.audits.push(a) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      if (table !== "receipt_runs") throw new Error(`unexpected table ${table}`);
      let patch: Record<string, unknown> = {};
      const keep: ((r: (typeof db.runs)[number]) => boolean)[] = [];
      const q = {
        update: (p: Record<string, unknown>) => ((patch = p), (db.updates += 1), q),
        eq: (c: string, v: unknown) => (keep.push((r) => (r as Record<string, unknown>)[c] === v), q),
        neq: (c: string, v: unknown) => (keep.push((r) => (r as Record<string, unknown>)[c] !== v), q),
        in: (c: string, v: unknown[]) => (keep.push((r) => v.includes((r as Record<string, unknown>)[c])), q),
        select: async () => {
          const hit = db.runs.filter((r) => keep.every((k) => k(r)));
          for (const r of hit) Object.assign(r, patch);
          return { data: hit.map((r) => ({ id: r.id, tax_year: r.tax_year })), error: null };
        },
      };
      return q;
    },
  }),
}));

const { sendBackListsForProof } = await import("@/lib/receipts/runs");

const C = "c1";
const args = { charityId: C, taxYears: [2026, 2027], exceptRunId: "this", proofId: "p1", userId: "admin1", reason: "Givezy didn't accept a proof document: wrong slip. Add other proof for the gifts it covered, then approve the list again." };

beforeEach(() => {
  db.runs = [
    { id: "this", charity_id: C, tax_year: 2027, status: "cancelled" },
    { id: "waiting-2026", charity_id: C, tax_year: 2026, status: "charity_approved" },
    { id: "issuing-2027", charity_id: C, tax_year: 2027, status: "issuing" },
    { id: "done-2026", charity_id: C, tax_year: 2026, status: "done" },
    { id: "waiting-2025", charity_id: C, tax_year: 2025, status: "charity_approved" },
    { id: "other-charity", charity_id: "c2", tax_year: 2026, status: "charity_approved" },
  ];
  db.updates = 0;
  db.audits = [];
});

describe("sending back the other lists a not-accepted document covers", () => {
  it("sends back only this charity's waiting lists in the document's tax years, in one update, with the note", async () => {
    expect(await sendBackListsForProof(args)).toEqual(["waiting-2026"]);
    expect(db.updates).toBe(1);
    const byId = Object.fromEntries(db.runs.map((r) => [r.id, r.status]));
    expect(byId).toEqual({
      this: "cancelled",
      "waiting-2026": "cancelled",
      // Being issued, already issued, another year, another charity: untouched.
      "issuing-2027": "issuing",
      "done-2026": "done",
      "waiting-2025": "charity_approved",
      "other-charity": "charity_approved",
    });
    expect(db.runs.find((r) => r.id === "waiting-2026")?.cancelled_reason).toBe(args.reason);
  });

  it("writes one audit entry naming every list sent back", async () => {
    db.runs.push({ id: "waiting-2027", charity_id: C, tax_year: 2027, status: "charity_approved" });
    db.runs = db.runs.filter((r) => r.id !== "issuing-2027");
    expect((await sendBackListsForProof(args)).sort()).toEqual(["waiting-2026", "waiting-2027"]);
    expect(db.audits).toEqual([
      {
        actorUserId: "admin1",
        action: "receipts.runs_cancelled_for_proof",
        entityType: "charity",
        entityId: C,
        details: { proofId: "p1", markedOn: "this", runIds: ["waiting-2026", "waiting-2027"], taxYears: [2026, 2027], reason: args.reason },
      },
    ]);
  });

  it("does nothing, and logs nothing, when no other list is waiting or the document covers no dated gift", async () => {
    db.runs = db.runs.filter((r) => r.id !== "waiting-2026");
    expect(await sendBackListsForProof(args)).toEqual([]);
    expect(db.audits).toEqual([]);
    expect(await sendBackListsForProof({ ...args, taxYears: [] })).toEqual([]);
    expect(db.updates).toBe(1);
  });
});
