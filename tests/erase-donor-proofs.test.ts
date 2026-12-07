/**
 * Decision 9 (Yehuda 07/12/2026): erasing a donor deletes the proof a charity added for their gifts recorded by hand (the
 * file and its records), except proof behind an s18A receipt (the charity's tax records) and a slip that also covers
 * another donor's gift, which stays for them (its link to the erased donor's gift stays too, as the gift itself does).
 * The database and storage are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Proof = { id: string; charity_id: string; storage_path: string; gifts: string[] };
const db = vi.hoisted(() => ({
  proofs: [] as { id: string; charity_id: string; storage_path: string; gifts: string[] }[],
  /** Gift ids on an s18A receipt (issued or withdrawn). */
  onReceipt: new Set<string>(),
  /** Gift ids put on a receipt in the moment between the check and the delete: the database refuses. */
  raced: new Set<string>(),
  missing: false,
  filesRemoved: [] as string[],
  audits: [] as { action: string; entityId: string; details: Record<string, unknown> }[],
}));

vi.mock("@/lib/audit", () => ({ logAudit: async (a: { action: string; entityId: string; details: Record<string, unknown> }) => void db.audits.push(a) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ remove: async (paths: string[]) => (db.filesRemoved.push(...paths), { error: null }) }) },
    from(table: string) {
      let ids: string[] = [];
      let head = false;
      let deleting = false;
      let eqId = "";
      const q = {
        select: (_c?: string, o?: { head?: boolean }) => ((head = Boolean(o?.head)), q),
        in: (_c: string, v: string[]) => ((ids = v), q),
        eq: (_c: string, v: string) => ((eqId = v), q),
        delete: () => ((deleting = true), q),
        then(resolve: (v: unknown) => void) {
          if (db.missing && table === "gift_proof_donations") return resolve({ data: null, error: { code: "PGRST205", message: "relation does not exist" } });
          if (table === "gift_proof_donations") {
            return resolve({ data: db.proofs.flatMap((p) => p.gifts.filter((g) => ids.includes(g)).map(() => ({ proof_id: p.id }))), error: null });
          }
          if (table === "gift_proofs" && deleting) {
            const p = db.proofs.find((x) => x.id === eqId);
            if (!p) return resolve({ data: [], error: null });
            if (p.gifts.some((g) => db.raced.has(g))) return resolve({ data: null, error: { message: "Proof for a gift on an s18A receipt is kept" } });
            db.proofs = db.proofs.filter((x) => x.id !== eqId);
            return resolve({ data: [{ id: eqId }], error: null });
          }
          if (table === "gift_proofs") {
            return resolve({
              data: db.proofs.filter((p) => ids.includes(p.id)).map((p) => ({ ...p, gift_proof_donations: p.gifts.map((g) => ({ donation_id: g })) })),
              error: null,
            });
          }
          if (table === "s18a_receipt_donations" && head) return resolve({ count: ids.filter((g) => db.onReceipt.has(g)).length, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return q;
    },
  }),
}));

const { eraseDonorProofs } = await import("@/lib/charity/gift-proof-store");

const C = "11111111-2222-4333-8444-0000000000c1";
const path = (n: number) => `${C}/00000000-0000-4000-8000-00000000000${n}.pdf`;
const proof = (n: number, gifts: string[]): Proof => ({ id: `p${n}`, charity_id: C, storage_path: path(n), gifts });

beforeEach(() => {
  db.proofs = [];
  db.onReceipt = new Set();
  db.raced = new Set();
  db.missing = false;
  db.filesRemoved = [];
  db.audits = [];
});

describe("erasing a donor's proof documents", () => {
  it("deletes a document that covers only their gifts, none on an s18A receipt: the file and its records", async () => {
    db.proofs = [proof(1, ["g1", "g2"])];
    expect(await eraseDonorProofs(["g1", "g2", "g3"], "admin1")).toEqual({ removed: 1, kept: 0 });
    expect(db.proofs).toEqual([]);
    expect(db.filesRemoved).toEqual([path(1)]);
    // Ids only in the audit log: no names, no file names.
    expect(db.audits).toEqual([{ actorUserId: "admin1", action: "gift_proof.removed", entityType: "charity", entityId: C, details: { proofId: "p1", why: "donor_erased" } }]);
  });

  it("keeps a document behind an s18A receipt (the charity's tax records), also when only one of its gifts is on it", async () => {
    db.proofs = [proof(1, ["g1", "g2"])];
    db.onReceipt.add("g2");
    expect(await eraseDonorProofs(["g1", "g2"], "admin1")).toEqual({ removed: 0, kept: 1 });
    expect(db.proofs).toHaveLength(1);
    expect(db.filesRemoved).toEqual([]);
  });

  it("keeps a slip that also covers another donor's gift, with its links", async () => {
    db.proofs = [proof(1, ["g1", "other-donor-gift"])];
    expect(await eraseDonorProofs(["g1"], "admin1")).toEqual({ removed: 0, kept: 1 });
    expect(db.proofs[0].gifts).toEqual(["g1", "other-donor-gift"]);
    expect(db.filesRemoved).toEqual([]);
    expect(db.audits).toEqual([]);
  });

  it("sorts several documents: deletes the unused ones, keeps the rest", async () => {
    db.proofs = [proof(1, ["g1"]), proof(2, ["g2"]), proof(3, ["g3", "someone-else"]), proof(4, ["g4"])];
    db.onReceipt.add("g2");
    expect(await eraseDonorProofs(["g1", "g2", "g3", "g4"], "admin1")).toEqual({ removed: 2, kept: 2 });
    expect(db.proofs.map((p) => p.id)).toEqual(["p2", "p3"]);
    expect(db.filesRemoved).toEqual([path(1), path(4)]);
  });

  it("keeps a document a receipt was issued on in the moment between, as the database refuses", async () => {
    db.proofs = [proof(1, ["g1"])];
    db.raced.add("g1");
    expect(await eraseDonorProofs(["g1"], "admin1")).toEqual({ removed: 0, kept: 1 });
    expect(db.filesRemoved).toEqual([]);
  });

  it("is safe to run again, quiet with no gifts, and quiet before the proof tables exist", async () => {
    db.proofs = [proof(1, ["g1"])];
    await eraseDonorProofs(["g1"], "admin1");
    expect(await eraseDonorProofs(["g1"], "admin1")).toEqual({ removed: 0, kept: 0 });
    expect(await eraseDonorProofs([], "admin1")).toEqual({ removed: 0, kept: 0 });
    db.missing = true;
    expect(await eraseDonorProofs(["g1"], "admin1")).toEqual({ removed: 0, kept: 0 });
  });
});
