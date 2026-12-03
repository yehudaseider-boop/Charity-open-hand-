/**
 * Givezy marking a proof document "not accepted" (review 03/12/2026): nothing changes until every check passes. The
 * document must be this list's charity's, none of its gifts may be on an issued s18A receipt (marking it would not take
 * that receipt back), and the list must still be waiting: it is sent back first, so a list sent from another tab is
 * never left issued on a document marked not accepted.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin-1" }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));

const CHARITY = "11111111-2222-4333-8444-0000000000c1";
const RUN = "11111111-2222-4333-8444-0000000000a1";
const PROOF = "11111111-2222-4333-8444-0000000000b1";
const s = {
  proof: null as null | { charityId: string; status: "submitted" | "not_accepted"; onIssuedReceipt: boolean },
  run: null as null | { charity_id: string },
  waiting: true,
  cancelled: [] as string[],
  marked: [] as string[],
};

vi.mock("@/lib/charity/gift-proof-store", () => ({
  proofBeforeReview: async () => s.proof,
  markProofNotAccepted: async ({ proofId }: { proofId: string }) => (s.marked.push(proofId), { ok: true, charityId: CHARITY, gifts: 2 }),
}));
vi.mock("@/lib/receipts/runs", () => ({
  getRun: async () => s.run,
  cancelRun: async ({ runId }: { runId: string }) => (s.waiting ? (s.cancelled.push(runId), true) : false),
  allowReceiptEmailAgain: vi.fn(),
  finishRun: vi.fn(),
  markReceiptEmailArrived: vi.fn(),
  markRunStopped: vi.fn(),
  signOffRun: vi.fn(),
  REQUEST_MS: 1,
}));

const { notAcceptProof } = await import("@/app/admin/receipts/actions");
const form = (note = "The amount on the slip doesn't match the gift.") => {
  const f = new FormData();
  f.set("note", note);
  return f;
};
const press = () => notAcceptProof(RUN, PROOF, { ok: false }, form());

beforeEach(() => {
  s.proof = { charityId: CHARITY, status: "submitted", onIssuedReceipt: false };
  s.run = { charity_id: CHARITY };
  s.waiting = true;
  s.cancelled = [];
  s.marked = [];
});

describe("marking a proof document not accepted", () => {
  it("sends the list back first, then marks the document, and opens the list's record", async () => {
    await expect(press()).rejects.toThrow(`REDIRECT /admin/receipts?run=${RUN}`);
    expect(s.cancelled).toEqual([RUN]);
    expect(s.marked).toEqual([PROOF]);
  });

  it("changes nothing when the list was already sent (another tab, another admin)", async () => {
    s.waiting = false;
    const r = await press();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/no longer waiting.*Nothing was changed.*withdraw the receipt/);
    expect(s.marked).toEqual([]);
  });

  it("changes nothing when a gift it covers is already on an issued s18A receipt", async () => {
    s.proof!.onIssuedReceipt = true;
    const r = await press();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/already on an issued s18A receipt.*Nothing was changed.*withdraw that receipt first/);
    expect(s.cancelled).toEqual([]);
    expect(s.marked).toEqual([]);
  });

  it("changes nothing for a document of another charity than the list's", async () => {
    s.proof!.charityId = "11111111-2222-4333-8444-0000000000c2";
    const r = await press();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/isn't one of this list's. Nothing was changed/);
    expect(s.cancelled).toEqual([]);
    expect(s.marked).toEqual([]);
  });

  it("changes nothing for a document already marked, or removed", async () => {
    s.proof!.status = "not_accepted";
    expect((await press()).message).toMatch(/already marked not accepted/);
    s.proof = null;
    expect((await press()).message).toMatch(/removed/);
    expect(s.cancelled).toEqual([]);
    expect(s.marked).toEqual([]);
  });

  it("asks for a note first", async () => {
    const r = await notAcceptProof(RUN, PROOF, { ok: false }, form(""));
    expect(r.fieldErrors?.note).toBeTruthy();
    expect(s.cancelled).toEqual([]);
  });
});
