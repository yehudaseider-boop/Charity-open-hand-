/**
 * The proof store (review 05/12/2026): a file uploaded for a document whose record then can't be written is deleted
 * again (never a file without its record), and the tax-year check before removing a document asks about its gifts in
 * 200s, like every other id list, not up to 1 000 in one request.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const s = {
  uploadError: null as null | { message: string },
  rpcError: null as null | { message: string; code?: string },
  uploaded: [] as string[],
  removed: [] as string[],
  inSizes: [] as number[],
  covered: [] as string[],
};

function from(table: string) {
  const ops: [string, unknown[]][] = [];
  const answer = () => {
    if (table === "gift_proofs" && ops.some(([o]) => o === "delete")) return { data: [{ id: "p1" }], error: null };
    if (table === "gift_proofs") return { data: { id: "p1", storage_path: "c/p1.pdf", file_name: "slip.pdf", gift_proof_donations: s.covered.map((donation_id) => ({ donation_id })) }, error: null };
    if (table === "donations") return { data: [{ tax_year: 2026 }], error: null };
    if (table === "receipt_runs") return ops.some(([o, a]) => o === "eq" && a[1] === "done") ? { data: [], error: null } : { count: 0, error: null };
    throw new Error(`unexpected table ${table}`);
  };
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "eq", "in", "delete"]) {
    chain[op] = (...args: unknown[]) => {
      ops.push([op, args]);
      if (op === "in" && table === "donations") s.inSizes.push((args[1] as unknown[]).length);
      return chain;
    };
  }
  chain.maybeSingle = async () => answer();
  chain.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(answer()).then(ok, bad);
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from,
    rpc: async () => ({ data: s.rpcError ? null : "p1", error: s.rpcError }),
    storage: {
      from: () => ({
        upload: async (path: string) => (s.uploaded.push(path), { data: s.uploadError ? null : { path }, error: s.uploadError }),
        remove: async (paths: string[]) => (s.removed.push(...paths), { data: null, error: null }),
      }),
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));

const { saveProof, removeProof } = await import("@/lib/charity/gift-proof-store");
const CHARITY = "11111111-2222-4333-8444-000000000001";
const file = () => new File(["%PDF-1.4"], "slip.pdf", { type: "application/pdf" });

beforeEach(() => {
  s.uploadError = null;
  s.rpcError = null;
  s.uploaded = [];
  s.removed = [];
  s.inSizes = [];
  s.covered = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("adding proof", () => {
  it("deletes the uploaded file again when the record can't be written", async () => {
    s.rpcError = { message: "connection reset" };
    expect(await saveProof({ charityId: CHARITY, userId: "u1", file: file(), donationIds: ["g1"] })).toEqual({ ok: false, message: "That didn't save, so no proof was added. Please try again." });
    expect(s.uploaded).toHaveLength(1);
    expect(s.removed).toEqual(s.uploaded);
  });

  it("deletes it too when a gift stopped being one recorded by hand in between", async () => {
    s.rpcError = { message: "only gifts recorded by hand can have proof" };
    expect(await saveProof({ charityId: CHARITY, userId: "u1", file: file(), donationIds: ["g1"] })).toMatchObject({ ok: false, message: expect.stringMatching(/Refresh the page/) });
    expect(s.removed).toEqual(s.uploaded);
  });

  it("keeps the file with its record when both are written", async () => {
    expect(await saveProof({ charityId: CHARITY, userId: "u1", file: file(), donationIds: ["g1"] })).toEqual({ ok: true, proofId: "p1" });
    expect(s.removed).toEqual([]);
  });
});

describe("removing proof that covers many gifts", () => {
  it("asks about their tax years in 200s", async () => {
    s.covered = Array.from({ length: 1000 }, (_, i) => `g${i}`);
    expect(await removeProof({ charityId: CHARITY, userId: "u1", proofId: "p1" })).toEqual({ ok: true, fileName: "slip.pdf" });
    expect(s.inSizes).toEqual([200, 200, 200, 200, 200]);
  });
});
