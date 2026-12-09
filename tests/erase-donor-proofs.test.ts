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
  /** Storage refuses to remove these files (it answers with an error rather than throwing). */
  storageRefuses: new Set<string>(),
  /** Storage throws on these (a broken connection). */
  storageThrows: new Set<string>(),
  alerts: [] as string[][],
  /** The database breaks off when deleting these documents. */
  deleteFails: new Set<string>(),
  audits: [] as { action: string; entityId: string; details: Record<string, unknown> }[],
}));

vi.mock("@/lib/audit", () => ({ logAudit: async (a: { action: string; entityId: string; details: Record<string, unknown> }) => void db.audits.push(a) }));
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async (_s: string, lines: string[]) => (db.alerts.push(lines), "sent") }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          if (paths.some((x) => db.storageThrows.has(x))) throw new Error("connection reset");
          if (paths.some((x) => db.storageRefuses.has(x))) return { data: null, error: { message: "storage is unavailable" } };
          db.filesRemoved.push(...paths);
          return { data: [], error: null };
        },
      }),
    },
    from(table: string) {
      let ids: string[] = [];
      let head = false;
      let deleting = false;
      const eqs: Record<string, string> = {};
      const q = {
        select: (_c?: string, o?: { head?: boolean }) => ((head = Boolean(o?.head)), q),
        in: (_c: string, v: string[]) => ((ids = v), q),
        eq: (c: string, v: string) => ((eqs[c] = v), q),
        delete: () => ((deleting = true), q),
        then(resolve: (v: unknown) => void) {
          if (db.missing && table === "gift_proof_donations") return resolve({ data: null, error: { code: "PGRST205", message: "relation does not exist" } });
          if (table === "gift_proof_donations") {
            return resolve({ data: db.proofs.flatMap((p) => p.gifts.filter((g) => ids.includes(g)).map(() => ({ proof_id: p.id }))), error: null });
          }
          if (table === "gift_proofs" && deleting) {
            const p = db.proofs.find((x) => x.id === eqs.id && (!eqs.charity_id || x.charity_id === eqs.charity_id));
            if (!p) return resolve({ data: [], error: null });
            if (db.deleteFails.has(p.id)) return resolve({ data: null, error: { message: "connection lost" } });
            if (p.gifts.some((g) => db.raced.has(g))) return resolve({ data: null, error: { message: "Proof for a gift on an s18A receipt is kept" } });
            db.proofs = db.proofs.filter((x) => x !== p);
            return resolve({ data: [{ id: p.id }], error: null });
          }
          if (table === "gift_proofs") {
            return resolve({
              // By id (the erasure) or by charity (dropEmptyProofs).
              data: db.proofs.filter((p) => ids.includes(p.id) || p.charity_id === eqs.charity_id).map((p) => ({ ...p, gift_proof_donations: p.gifts.map((g) => ({ donation_id: g })) })),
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

const { DropProofsError, dropEmptyProofs, eraseDonorProofs } = await import("@/lib/charity/gift-proof-store");

const C = "11111111-2222-4333-8444-0000000000c1";
const path = (n: number) => `${C}/00000000-0000-4000-8000-00000000000${n}.pdf`;
const proof = (n: number, gifts: string[]): Proof => ({ id: `p${n}`, charity_id: C, storage_path: path(n), gifts });

beforeEach(() => {
  db.proofs = [];
  db.onReceipt = new Set();
  db.raced = new Set();
  db.missing = false;
  db.filesRemoved = [];
  db.storageRefuses = new Set();
  db.storageThrows = new Set();
  db.alerts = [];
  db.deleteFails = new Set();
  db.audits = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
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

  it("keeps the record of a document a receipt was issued on in the moment between, as the database refuses, and tells Givezy its file went", async () => {
    db.proofs = [proof(1, ["g1"])];
    db.raced.add("g1");
    expect(await eraseDonorProofs(["g1"], "admin1")).toEqual({ removed: 0, kept: 1 });
    expect(db.proofs).toHaveLength(1);
    // The file goes first (so it can never be left behind for good), so here it is already gone: a person is told.
    expect(db.filesRemoved).toEqual([path(1)]);
    expect(db.alerts).toEqual([[expect.stringMatching(/record is kept, but its file was already removed \(document p1\)/), expect.stringMatching(/add that proof again/)]]);
    expect(db.audits).toEqual([]);
  });

  for (const how of ["refuses", "throws"] as const) {
    it(`storage ${how === "refuses" ? "refuses to remove the file" : "breaks off"}: the record is kept, the erasure stops, and running it again finishes (review 07/12/2026)`, async () => {
      db.proofs = [proof(1, ["g1"]), proof(2, ["g2"])];
      (how === "refuses" ? db.storageRefuses : db.storageThrows).add(path(1));
      await expect(eraseDonorProofs(["g1", "g2"], "admin1")).rejects.toThrow(/file could not be removed, so its record is kept/);
      // Never a record gone with its file left: the record that finds the file is still there.
      expect(db.proofs.map((p) => p.id)).toEqual(["p1", "p2"]);
      expect(db.filesRemoved).toEqual([]);
      expect(db.audits).toEqual([]);
      // Storage is back: the erasure is run again and both go, files and records.
      db.storageRefuses.clear();
      db.storageThrows.clear();
      expect(await eraseDonorProofs(["g1", "g2"], "admin1")).toEqual({ removed: 2, kept: 0 });
      expect(db.proofs).toEqual([]);
      expect(db.filesRemoved).toEqual([path(1), path(2)]);
    });
  }

  it("a run cut off after the file went and before the record: the next run removes the record (a file already gone counts as removed)", async () => {
    db.proofs = [proof(1, ["g1"])];
    db.filesRemoved.push(path(1));
    expect(await eraseDonorProofs(["g1"], "admin1")).toEqual({ removed: 1, kept: 0 });
    expect(db.proofs).toEqual([]);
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

describe("removing a charity's empty proof documents, with a time limit (review 07/12/2026)", () => {
  it("stops between documents once the deadline has passed and says so; the rest go next time", async () => {
    db.proofs = Array.from({ length: 6 }, (_, i) => proof(i + 1, [])).concat([proof(7, ["kept-gift"])]);
    let clock = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    // Each file storage removes takes a second; three seconds are left.
    const push = db.filesRemoved.push.bind(db.filesRemoved);
    db.filesRemoved.push = (...paths: string[]) => ((clock += 1_000 * paths.length), push(...paths));
    const timed = await dropEmptyProofs(C, clock + 3_000);
    expect(timed).toEqual({ removed: 3, finished: false });
    expect([...db.filesRemoved]).toEqual([path(1), path(2), path(3)]);
    expect(db.proofs.map((p) => p.id)).toEqual(["p4", "p5", "p6", "p7"]);
    // Without a deadline (every other caller), all the empty ones go; a document that still covers a gift stays.
    expect(await dropEmptyProofs(C)).toEqual({ removed: 3, finished: true });
    expect(db.proofs.map((p) => p.id)).toEqual(["p7"]);
  });

  it("a failure part-way says how many were deleted before it (review 07/12/2026)", async () => {
    db.proofs = [proof(1, []), proof(2, []), proof(3, [])];
    db.deleteFails.add("p3");
    const err = await dropEmptyProofs(C).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DropProofsError);
    expect((err as InstanceType<typeof DropProofsError>).removed).toBe(2);
    expect(db.proofs.map((p) => p.id)).toEqual(["p3"]);
  });

  for (const how of ["refuses", "throws"] as const) {
    it(`storage ${how === "refuses" ? "refuses to remove a file" : "breaks off"}: that document keeps its record (never a file nothing points to), and the next run removes both`, async () => {
      db.proofs = [proof(1, []), proof(2, [])];
      (how === "refuses" ? db.storageRefuses : db.storageThrows).add(path(2));
      const err = await dropEmptyProofs(C).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DropProofsError);
      expect((err as InstanceType<typeof DropProofsError>).removed).toBe(1);
      expect(db.proofs.map((p) => p.id)).toEqual(["p2"]);
      db.storageRefuses.clear();
      db.storageThrows.clear();
      expect(await dropEmptyProofs(C)).toEqual({ removed: 1, finished: true });
      expect(db.proofs).toEqual([]);
      expect(db.filesRemoved).toContain(path(2));
    });
  }
});
