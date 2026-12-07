/**
 * The nightly sweep of proof documents left with no gifts (Yehuda 07/12/2026): only documents that cover no gift go, a
 * few charities a night, one charity failing never stops the others, one count-only audit entry per charity, and Givezy
 * is alerted only when something failed. The database is an in-memory stand-in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type Row = Record<string, unknown>;
const audits: Row[] = [];
vi.mock("@/lib/audit", () => ({ logAudit: async (e: Row) => void audits.push(e) }));

let proofs: { id: string; charity_id: string; gift_proof_donations: { donation_id: string }[] }[];
let failingCharities: Set<string>;
let listFails: { code?: string; message: string } | null;
const dropped: string[] = [];

// The removal's own rule, as gift-proof-store's dropEmptyProofs does it: this charity's documents with no gift.
vi.mock("@/lib/charity/gift-proof-store", () => ({
  dropEmptyProofs: async (charityId: string) => {
    dropped.push(charityId);
    if (failingCharities.has(charityId)) throw new Error("storage remove failed");
    proofs = proofs.filter((p) => p.charity_id !== charityId || p.gift_proof_donations.length > 0);
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      let after = "";
      let limit = Infinity;
      const q: Record<string, unknown> = {
        select: () => q,
        gt: (_c: string, v: string) => ((after = v), q),
        order: () => q,
        limit: (n: number) => ((limit = n), q),
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
          Promise.resolve(
            listFails
              ? { data: null, error: listFails }
              : { data: [...proofs].sort((a, b) => a.id.localeCompare(b.id)).filter((p) => p.id > after).slice(0, limit).map((p) => ({ ...p })), error: null },
          ).then(ok, bad),
      };
      return q;
    },
  }),
}));

const { sweepEmptyProofs, proofSweepProblem } = await import("@/lib/charity/empty-proof-sweep");

const charity = (n: number) => `c0000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
let seq = 0;
const proof = (c: number, gifts: number) => ({
  id: `p0000000-0000-0000-0000-${String(++seq).padStart(12, "0")}`,
  charity_id: charity(c),
  gift_proof_donations: Array.from({ length: gifts }, (_, i) => ({ donation_id: `g${seq}-${i}` })),
});

beforeEach(() => {
  seq = 0;
  proofs = [];
  failingCharities = new Set();
  listFails = null;
  audits.length = 0;
  dropped.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the nightly sweep of proof left with no gifts", () => {
  it("removes only documents that cover no gift, with one count-only audit entry per charity", async () => {
    proofs = [proof(1, 0), proof(1, 0), proof(1, 2), proof(2, 1), proof(3, 0)];
    const r = await sweepEmptyProofs(Date.now() + 5_000);
    expect(r).toEqual({ charities: 2, proofsRemoved: 3, failed: 0, finished: true });
    expect(proofs.map((p) => [p.charity_id, p.gift_proof_donations.length])).toEqual([[charity(1), 2], [charity(2), 1]]);
    // A charity with only covered documents is never touched.
    expect(dropped).toEqual([charity(1), charity(3)]);
    expect(audits).toEqual([
      { actorUserId: null, action: "gift_proofs.empty_removed", entityType: "charity", entityId: charity(1), details: { proofsRemoved: 2, by: "nightly" } },
      { actorUserId: null, action: "gift_proofs.empty_removed", entityType: "charity", entityId: charity(3), details: { proofsRemoved: 1, by: "nightly" } },
    ]);
    expect(proofSweepProblem(r)).toBeNull();
  });

  it("one charity failing doesn't stop the others; its proof is kept and no audit entry is written for it", async () => {
    proofs = [proof(1, 0), proof(2, 0), proof(3, 0)];
    failingCharities.add(charity(2));
    const r = await sweepEmptyProofs(Date.now() + 5_000);
    expect(r).toEqual({ charities: 2, proofsRemoved: 2, failed: 1, finished: true });
    expect(proofs.map((p) => p.charity_id)).toEqual([charity(2)]);
    expect(audits.map((a) => a.entityId)).toEqual([charity(1), charity(3)]);
    expect(proofSweepProblem(r)).toBe(
      "Proof documents left with no gifts could not be removed for 1 charity tonight. They are kept as they are, nothing else changed, and the next nightly run tries again.",
    );
  });

  it("does at most the night's cap of charities; the rest carry on the next night", async () => {
    proofs = [1, 2, 3, 4, 5].map((c) => proof(c, 0));
    const first = await sweepEmptyProofs(Date.now() + 5_000, 2);
    expect(first).toEqual({ charities: 2, proofsRemoved: 2, failed: 0, finished: false });
    expect(dropped).toEqual([charity(1), charity(2)]);
    expect(proofSweepProblem(first)).toBeNull();
    await sweepEmptyProofs(Date.now() + 5_000, 2);
    const third = await sweepEmptyProofs(Date.now() + 5_000, 2);
    expect(third.finished).toBe(true);
    expect(proofs).toEqual([]);
  });

  it("does nothing once its time is up, and is quiet before the proof tables exist", async () => {
    proofs = [proof(1, 0)];
    expect(await sweepEmptyProofs(Date.now() - 1)).toEqual({ charities: 0, proofsRemoved: 0, failed: 0, finished: false });
    expect(dropped).toEqual([]);
    listFails = { code: "PGRST205", message: "Could not find the table 'public.gift_proofs' in the schema cache" };
    expect(await sweepEmptyProofs(Date.now() + 5_000)).toEqual({ charities: 0, proofsRemoved: 0, failed: 0, finished: true });
    listFails = { code: "XX000", message: "connection lost" };
    await expect(sweepEmptyProofs(Date.now() + 5_000)).rejects.toThrow();
    expect(proofSweepProblem({ failed: true })).toBe(
      "Proof documents left with no gifts could not be checked tonight. Nothing was removed and they are kept as they are; the next nightly run tries again.",
    );
  });
});

describe("the nightly job and the proof sweep", () => {
  const runNight = async (sweep: () => Promise<unknown>) => {
    vi.resetModules();
    const alerts: string[][] = [];
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => true, alertGivezy: async (_s: string, lines: string[]) => (alerts.push(lines), "sent") }));
    vi.doMock("@/lib/ops/rest-window", () => ({ jobsResting: () => false, REST_SKIP_LOG: "" }));
    vi.doMock("@/lib/charity/left-over-donors", () => ({ sweepLeftOverDonors: async () => ({ removed: 0, finished: true }) }));
    vi.doMock("@/lib/ops/vercel-housekeeping", () => ({ runVercelHousekeeping: async () => ({ nightlyBuild: "off", cleanup: { off: true } }), housekeepingProblems: () => [] }));
    vi.doMock("@/lib/charity/empty-proof-sweep", async () => ({ ...(await vi.importActual<object>("@/lib/charity/empty-proof-sweep")), sweepEmptyProofs: sweep }));
    const { GET } = await import("@/app/api/jobs/nightly/route");
    const res = await GET(new Request("https://x.test/api/jobs/nightly") as never);
    return { res, alerts };
  };

  it("alerts nobody when the sweep went well or had nothing to do", async () => {
    const { res, alerts } = await runNight(async () => ({ charities: 3, proofsRemoved: 4, failed: 0, finished: false }));
    expect(res.status).toBe(200);
    expect(alerts).toEqual([]);
    expect((await res.json()).emptyProofs).toEqual({ charities: 3, proofsRemoved: 4, failed: 0, finished: false });
  });

  it("tells Givezy in one sentence when a charity's proof could not be removed, or the sweep could not run", async () => {
    const some = await runNight(async () => ({ charities: 1, proofsRemoved: 1, failed: 2, finished: true }));
    expect(some.res.status).toBe(500);
    expect(some.alerts).toEqual([[expect.stringMatching(/^Proof documents left with no gifts could not be removed for 2 charities tonight\./)]]);
    const none = await runNight(async () => {
      throw new Error("database down");
    });
    expect(none.res.status).toBe(500);
    expect(none.alerts).toEqual([[expect.stringMatching(/^Proof documents left with no gifts could not be checked tonight\./)]]);
  });
});
