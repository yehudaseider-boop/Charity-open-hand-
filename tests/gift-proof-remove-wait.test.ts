/**
 * Proof can't be removed while its gifts are on a list waiting for Givezy's sign-off (review 03/12/2026): Givezy checks
 * the proof on that list, and a document removed (and another added) in between would let receipts go out on proof
 * Givezy never saw, with nothing in the list itself changing. A failed file delete is logged, not dropped.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Call = { table: string; ops: [string, unknown[]][] };
const state = {
  proof: null as null | { id: string; charity_id: string; storage_path: string; file_name: string; gift_proof_donations: { donation_id: string }[] },
  giftYears: [] as number[],
  openRuns: 0,
  /** Signed-off ("done") runs in those years, by what each still has to issue (null: an older summary without it). */
  doneRuns: [] as (number | null)[],
  removeError: null as null | { message: string },
  calls: [] as Call[],
  deleted: false,
  filesRemoved: [] as string[],
};

function answer(c: Call): unknown {
  const has = (op: string) => c.ops.some(([o]) => o === op);
  // Like the database: a document is found only by its own id and its own charity's id (review 05/12/2026: the fake
  // ignored the charity filter, so a check that left it out would still have passed).
  const eqs = c.ops.filter(([o]) => o === "eq").map(([, a]) => a as [string, unknown]);
  const matches = (row: Record<string, unknown> | null) => Boolean(row) && eqs.every(([col, v]) => row![col] === v);
  if (c.table === "gift_proofs") {
    expect(eqs.map(([col]) => col)).toEqual(expect.arrayContaining(["id", "charity_id"]));
    const found = matches(state.proof) ? state.proof : null;
    if (has("delete")) {
      if (found) state.deleted = true;
      return { data: found ? [{ id: found.id }] : [], error: null };
    }
    return { data: found, error: null };
  }
  if (c.table === "donations") return { data: state.giftYears.map((y) => ({ tax_year: y })), error: null };
  if (c.table === "receipt_runs" && c.ops.some(([o, a]) => o === "eq" && a[0] === "status" && a[1] === "done")) {
    return { data: state.doneRuns.map((remaining) => ({ remaining })), error: null };
  }
  if (c.table === "receipt_runs") {
    const statuses = c.ops.filter(([o, a]) => o === "in" && a[0] === "status").map(([, a]) => a[1]);
    expect(statuses).toEqual([["charity_approved", "issuing"]]);
    return { count: state.openRuns, error: null };
  }
  throw new Error(`unexpected table ${c.table}`);
}

function from(table: string) {
  const call: Call = { table, ops: [] };
  state.calls.push(call);
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "eq", "in", "delete"]) {
    chain[op] = (...args: unknown[]) => {
      call.ops.push([op, args]);
      return chain;
    };
  }
  chain.maybeSingle = async () => answer(call);
  chain.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(answer(call)).then(ok, bad);
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from,
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          state.filesRemoved.push(...paths);
          return { data: null, error: state.removeError };
        },
      }),
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));

const { awaitingFinishMessage, removeProof } = await import("@/lib/charity/gift-proof-store");
const CHARITY = "11111111-2222-4333-8444-000000000001";
const PROOF = "11111111-2222-4333-8444-0000000000p1".replace("p", "a");

beforeEach(() => {
  state.proof = { id: PROOF, charity_id: CHARITY, storage_path: "charity/one.pdf", file_name: "deposit slip.pdf", gift_proof_donations: [{ donation_id: "g1" }, { donation_id: "g2" }] };
  state.giftYears = [2026];
  state.openRuns = 0;
  state.doneRuns = [];
  state.removeError = null;
  state.calls = [];
  state.deleted = false;
  state.filesRemoved = [];
});

describe("removing proof while the receipt list waits for Givezy", () => {
  it("refuses, removing nothing, when a gift it covers is in a year with a list awaiting sign-off", async () => {
    state.openRuns = 1;
    expect(await removeProof({ charityId: CHARITY, userId: "u1", proofId: PROOF })).toEqual({ ok: false, why: "awaiting_sign_off" });
    expect(state.deleted).toBe(false);
    expect(state.filesRemoved).toEqual([]);
    // It asked about this charity, in the years of the gifts the document covers.
    const runs = state.calls.find((c) => c.table === "receipt_runs")!;
    expect(runs.ops).toContainEqual(["eq", ["charity_id", CHARITY]]);
    expect(runs.ops).toContainEqual(["in", ["tax_year", [2026]]]);
  });

  it("refuses while a signed-off run that stopped for time still has approved receipts to issue (code review, 04/12/2026)", async () => {
    state.doneRuns = [0, 3];
    // Its own reason: the charity can't take a signed-off approval back, so it isn't told to.
    expect(await removeProof({ charityId: CHARITY, userId: "u1", proofId: PROOF })).toEqual({ ok: false, why: "awaiting_finish" });
    expect(state.deleted).toBe(false);
    expect(state.filesRemoved).toEqual([]);
    const done = state.calls.find((c) => c.table === "receipt_runs" && c.ops.some(([o, a]) => o === "eq" && a[1] === "done"))!;
    expect(done.ops).toContainEqual(["eq", ["charity_id", CHARITY]]);
    expect(done.ops).toContainEqual(["in", ["tax_year", [2026]]]);
  });

  it("a signed-off run with nothing left to issue no longer holds it", async () => {
    state.doneRuns = [0, null];
    expect(await removeProof({ charityId: CHARITY, userId: "u1", proofId: PROOF })).toEqual({ ok: true, fileName: "deposit slip.pdf" });
    expect(state.deleted).toBe(true);
  });

  it("removes it, file and all, when no list is waiting", async () => {
    expect(await removeProof({ charityId: CHARITY, userId: "u1", proofId: PROOF })).toEqual({ ok: true, fileName: "deposit slip.pdf" });
    expect(state.deleted).toBe(true);
    expect(state.filesRemoved).toEqual(["charity/one.pdf"]);
  });

  it("logs a file storage could not delete, and the removal still stands", async () => {
    state.removeError = { message: "storage down" };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await removeProof({ charityId: CHARITY, userId: "u1", proofId: PROOF })).toEqual({ ok: true, fileName: "deposit slip.pdf" });
    expect(logged).toHaveBeenCalledWith("[gift-proof] file left behind", "charity/one.pdf", "storage down");
    logged.mockRestore();
  });

  it("says it's gone when the document isn't this charity's, and touches nothing", async () => {
    const OTHER = "11111111-2222-4333-8444-000000000002";
    expect(await removeProof({ charityId: OTHER, userId: "u1", proofId: PROOF })).toEqual({ ok: false, why: "gone" });
    expect(state.deleted).toBe(false);
    expect(state.filesRemoved).toEqual([]);
  });

  it("says it's gone when it was removed already", async () => {
    state.proof = null;
    expect(await removeProof({ charityId: CHARITY, userId: "u1", proofId: PROOF })).toEqual({ ok: false, why: "gone" });
  });

  it("says what is happening, that nothing was removed, when it can change, and how to reach a person", () => {
    expect(awaitingFinishMessage()).toBe(
      "Givezy is still issuing the s18A receipts on the list you approved, and this proof is part of it. Nothing was removed. You can change it once they've gone out, or contact us at hello@givezy.co.za.",
    );
    expect(awaitingFinishMessage()).not.toMatch(/take back your approval|!/);
  });
});
