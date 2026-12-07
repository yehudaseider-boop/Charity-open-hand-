/**
 * Review 04/12/2026: a gift a charity recorded without an email has a donor record of its own (name, phone, address,
 * no email, no account). When that gift is removed (one gift, a whole import, or Undo), the record goes with it:
 * otherwise it is on no screen and no erasure can find it. Records with an email, an account or anything else of
 * theirs stay, and nothing outside the removed gifts' donors is touched. The clean-up never fails the removal; what it
 * can't finish, the nightly sweep does. The database is an in-memory stand-in (the real one: left-over-donors-db.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const audits: Record<string, unknown>[] = [];
vi.mock("@/lib/audit", () => ({ logAudit: async (e: Record<string, unknown>) => void audits.push(e) }));
vi.mock("@/lib/crypto", () => ({ encrypt: () => "", last4: () => "", receiptIdentity: () => "" }));
let proofsDropped = 0;
/** Stands in for the proof clean-up failing (review 07/12/2026). */
let proofCleanupFails = false;
vi.mock("@/lib/charity/gift-proof-store", () => ({
  dropEmptyProofs: async () => {
    if (proofCleanupFails) throw new Error("gift_proofs delete failed");
    proofsDropped++;
  },
  removeProof: async () => ({ ok: true }),
  awaitingFinishMessage: () => "",
}));
vi.mock("@/lib/charity/team", () => ({ memberRole: async () => "owner" }));
vi.mock("@/lib/charity/public-cache", () => ({ revalidateCharityPages: async () => {} }));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
/** "table:op" that fail, to stand in for the database failing part way. */
let failing: Set<string>;

/** A column's value, also inside a JSON column ("details->>donorId"). */
const valueOf = (r: Row, c: string) => {
  const [col, key] = c.split("->>");
  return key ? ((r[col] ?? {}) as Row)[key] : r[col];
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const f: ((r: Row) => boolean)[] = [];
      let op: "select" | "update" | "delete" = "select";
      let patch: Row | null = null;
      let counted = false;
      let window: [number, number] | null = null;
      const run = () => {
        if (failing.has(`${table}:${op}`)) return { data: null, error: { message: `${table} ${op} failed`, code: "XX000" }, count: null };
        const rows = tables[table] ?? (tables[table] = []);
        let hit = rows.filter((r) => f.every((ok) => ok(r)));
        if (op === "update") hit.forEach((r) => Object.assign(r, patch));
        if (op === "delete") {
          // The donor record's own links: a gift, monthly donation or receipt still pointing at it refuses the delete.
          if (table === "donors" && hit.some((d) => ["donations", "recurring_donations", "s18a_receipts"].some((t) => (tables[t] ?? []).some((x) => x.donor_id === d.id)))) {
            return { data: null, error: { message: "violates foreign key constraint", code: "23503" }, count: null };
          }
          tables[table] = rows.filter((r) => !hit.includes(r));
        }
        if (op === "select" && window) hit = hit.slice(window[0], window[1] + 1);
        return { data: hit.map((r) => ({ ...r })), error: null, count: counted ? hit.length : null };
      };
      const q: Record<string, unknown> = {
        select: (_c?: string, o?: { count?: string }) => ((counted = counted || Boolean(o?.count)), q),
        update: (p: Row) => ((op = "update"), (patch = p), q),
        delete: (o?: { count?: string }) => ((op = "delete"), (counted = Boolean(o?.count)), q),
        eq: (c: string, v: unknown) => (f.push((r) => valueOf(r, c) === v), q),
        is: (c: string, v: unknown) => (f.push((r) => (valueOf(r, c) ?? null) === v), q),
        in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(valueOf(r, c))), q),
        gt: (c: string, v: string) => (f.push((r) => String(valueOf(r, c)) > v), q),
        order: () => q,
        limit: (n: number) => ((window = [0, n - 1]), q),
        range: (a: number, b: number) => ((window = [a, b]), q),
        maybeSingle: async () => {
          const r = run();
          return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
        },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
      };
      return q;
    },
  }),
}));

const { removeRecorded } = await import("@/lib/charity/recorded-gifts-store");
const { undoAction } = await import("@/lib/charity/charity-actions");
const { sweepLeftOverDonors } = await import("@/lib/charity/left-over-donors");

const C = "c0000000-0000-0000-0000-000000000001";
const OTHER = "c0000000-0000-0000-0000-000000000002";
const IMPORT = "10000000-0000-0000-0000-000000000001";
const ACTION = "a0000000-0000-0000-0000-00000000000a";
const id = (n: number) => `d0000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const giftId = (n: number) => `90000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gift = (n: number, donor: string, o: Row = {}) => ({ id: giftId(n), charity_id: C, gateway: "recorded", import_id: null, donor_id: donor, ...o });
const bare = (n: number, o: Row = {}) => ({ id: id(n), email: null, user_id: null, first_name: "Thandi", last_name: "Mokoena", phone: "082 000 0000", address_line1: "1 Main Road", ...o });
const recordedRow = (o: Row = {}) => ({ id: ACTION, charity_id: C, kind: "gift_recorded", details: { name: "Thandi Mokoena", amount: "R200", donorId: id(1) }, undo: { type: "remove_recorded", donationIds: [giftId(1)] }, undone_at: null, created_at: new Date().toISOString(), ...o });

beforeEach(() => {
  tables = { donations: [], donors: [], recurring_donations: [], s18a_receipts: [], s18a_receipt_donations: [], gift_imports: [], charity_actions: [] };
  failing = new Set();
  audits.length = 0;
  proofsDropped = 0;
  proofCleanupFails = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("removing a gift recorded without an email", () => {
  it("deletes the donor record it had of its own, takes their name off the charity's \"recorded a gift\" row, and counts it in the audit", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.charity_actions = [recordedRow()];
    const r = await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(1) });
    expect(r).toEqual({ ok: true, removed: 1 });
    expect(tables.donors).toEqual([]);
    expect((tables.charity_actions[0].details as Row).name).toBe("a donor");
    expect(audits).toEqual([expect.objectContaining({ action: "gifts.removed", details: { removed: 1, importId: null, donorsRemoved: 1 } })]);
    expect(JSON.stringify(audits)).not.toMatch(/Thandi|Mokoena|082/);
  });

  it("an older \"recorded a gift\" row without the donor record on it is found by the removed gift, as erasure finds it", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.charity_actions = [
      recordedRow({ details: { name: "Thandi Mokoena", amount: "R200" } }),
      // Another charity's row for a gift with the same id never matches: the fallback is for this charity only.
      recordedRow({ id: "b0000000-0000-0000-0000-00000000000b", charity_id: OTHER, details: { name: "Someone Else" } }),
    ];
    await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(1) });
    expect((tables.charity_actions[0].details as Row).name).toBe("a donor");
    expect((tables.charity_actions[1].details as Row).name).toBe("Someone Else");
  });

  it("a whole import: every left-over record without an email goes; one with an email, an account or another gift stays", async () => {
    tables.donors = [
      bare(1),
      bare(2),
      bare(3, { email: "sipho@example.co.za" }),
      bare(4, { user_id: "u-4" }),
      bare(5), // also gave at another charity: still has a gift, so stays
      bare(6), // not in this import at all: never touched
    ];
    tables.donations = [
      gift(1, id(1), { import_id: IMPORT }),
      gift(2, id(2), { import_id: IMPORT }),
      gift(3, id(3), { import_id: IMPORT }),
      gift(4, id(4), { import_id: IMPORT }),
      gift(5, id(5), { import_id: IMPORT }),
      gift(6, id(5), { charity_id: OTHER }),
    ];
    tables.gift_imports = [{ id: IMPORT, charity_id: C }];
    const r = await removeRecorded({ charityId: C, userId: "u1", importId: IMPORT });
    expect(r).toEqual({ ok: true, removed: 5 });
    expect(tables.donors.map((d) => d.id).sort()).toEqual([id(3), id(4), id(5), id(6)]);
    expect(tables.gift_imports).toEqual([]);
    expect(audits[0].details).toMatchObject({ removed: 5, donorsRemoved: 2 });
  });

  it("keeps a record with a monthly donation or an s18A receipt", async () => {
    tables.donors = [bare(1), bare(2)];
    tables.donations = [gift(1, id(1)), gift(2, id(2))];
    tables.recurring_donations = [{ id: "m1", donor_id: id(1) }];
    tables.s18a_receipts = [{ id: "r1", donor_id: id(2) }];
    await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(1) });
    await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(2) });
    expect(tables.donors.map((d) => d.id).sort()).toEqual([id(1), id(2)]);
  });

  it("nothing is deleted when the gift could not be removed (it is on a receipt)", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.s18a_receipt_donations = [{ donation_id: giftId(1) }];
    const r = await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(1) });
    expect(r).toEqual({ ok: false, why: "receipted" });
    expect(tables.donors).toHaveLength(1);
  });
});

describe("when the clean-up fails part way", () => {
  it("the removal still succeeds: the gift is gone, proofs are tidied, the audit entry is written; the record waits for tonight", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.charity_actions = [recordedRow()];
    failing.add("donors:delete");
    const r = await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(1) });
    expect(r).toEqual({ ok: true, removed: 1 });
    expect(tables.donations).toEqual([]);
    expect(proofsDropped).toBe(1);
    expect(audits).toEqual([expect.objectContaining({ action: "gifts.removed", details: { removed: 1, importId: null, donorsRemoved: 0, donorsLeftForTonight: true } })]);
    // The record stays, and so does the name on its row: names come off only once the record is really gone.
    expect(tables.donors).toHaveLength(1);
    expect((tables.charity_actions[0].details as Row).name).toBe("Thandi Mokoena");

    // The nightly sweep finishes it.
    failing.clear();
    expect(await sweepLeftOverDonors(Date.now() + 5_000)).toEqual({ removed: 1, finished: true });
    expect(tables.donors).toEqual([]);
    expect((tables.charity_actions[0].details as Row).name).toBe("a donor");
  });

  it("Undo still takes the gift back and says so, rather than \"Nothing changed\"", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.charity_actions = [recordedRow()];
    failing.add("donors:select");
    const r = await undoAction(C, ACTION, "u1", "approved");
    expect(r.ok).toBe(true);
    expect(tables.donations).toEqual([]);
    expect(tables.charity_actions[0].undone_at).not.toBeNull();
    expect(audits).toEqual([expect.objectContaining({ action: "charity.action_undone", details: expect.objectContaining({ donorsRemoved: 0, donorsLeftForTonight: true }) })]);
  });
});

describe("when removing proof left with no gifts fails (review 07/12/2026)", () => {
  it("the removal still reports success and the audit entry is written, saying the proof was left for later", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    proofCleanupFails = true;
    const r = await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(1) });
    expect(r).toEqual({ ok: true, removed: 1 });
    expect(tables.donations).toEqual([]);
    expect(audits).toEqual([expect.objectContaining({ action: "gifts.removed", details: { removed: 1, importId: null, donorsRemoved: 1, emptyProofLeft: true } })]);
    // The next removal tidies it: the proof clean-up looks at all the charity's proof, not only the gifts removed.
    proofCleanupFails = false;
    tables.donations = [gift(2, id(2))];
    tables.donors = [bare(2)];
    await removeRecorded({ charityId: C, userId: "u1", donationId: giftId(2) });
    expect(proofsDropped).toBe(1);
    expect(audits[1].details).not.toHaveProperty("emptyProofLeft");
  });

  it("Undo still takes the gifts back and says so, and its audit entry says the proof was left for later", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.charity_actions = [recordedRow()];
    proofCleanupFails = true;
    const r = await undoAction(C, ACTION, "u1", "approved");
    expect(r.ok).toBe(true);
    expect(tables.donations).toEqual([]);
    expect(tables.charity_actions[0].undone_at).not.toBeNull();
    expect(audits).toEqual([expect.objectContaining({ action: "charity.action_undone", details: expect.objectContaining({ donorsRemoved: 1, emptyProofLeft: true }) })]);
  });
});

describe("Undo on \"what just happened\"", () => {
  it("does the same, counts it in the audit, and keeps the name taken off its own row", async () => {
    tables.donors = [bare(1), bare(2, { email: "sipho@example.co.za" })];
    tables.donations = [gift(1, id(1)), gift(2, id(2))];
    tables.charity_actions = [recordedRow({ undo: { type: "remove_recorded", donationIds: [giftId(1), giftId(2)] } })];
    const r = await undoAction(C, ACTION, "u1", "approved");
    expect(r.ok).toBe(true);
    expect(tables.donations).toEqual([]);
    expect(tables.donors.map((d) => d.id)).toEqual([id(2)]);
    expect((tables.charity_actions[0].details as Row).name).toBe("a donor");
    expect(audits).toEqual([expect.objectContaining({ action: "charity.action_undone", details: { kind: "gift_recorded", actionId: ACTION, donorsRemoved: 1 } })]);
  });
});

describe("the nightly sweep", () => {
  it("deletes only records with no email, no account and nothing that keeps them, with one count-only audit entry", async () => {
    tables.donors = [bare(1), bare(2), bare(3, { email: "x@example.co.za" }), bare(4, { user_id: "u-4" }), bare(5), bare(6)];
    tables.donations = [gift(2, id(2))];
    tables.recurring_donations = [{ id: "m1", donor_id: id(5) }];
    tables.s18a_receipts = [{ id: "r1", donor_id: id(6) }];
    expect(await sweepLeftOverDonors(Date.now() + 5_000)).toEqual({ removed: 1, finished: true });
    expect(tables.donors.map((d) => d.id).sort()).toEqual([id(2), id(3), id(4), id(5), id(6)]);
    expect(audits).toEqual([{ actorUserId: null, action: "privacy.left_over_donors_removed", entityType: "donor", entityId: null, details: { donorsRemoved: 1, finished: true } }]);
  });

  it("writes nothing when there is nothing to delete, and stops at its deadline", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    expect(await sweepLeftOverDonors(Date.now() + 5_000)).toEqual({ removed: 0, finished: true });
    expect(audits).toEqual([]);
    tables.donations = [];
    expect(await sweepLeftOverDonors(Date.now() - 1)).toEqual({ removed: 0, finished: false });
    expect(tables.donors).toHaveLength(1);
  });

  it("a record the database refuses (a gift added meanwhile) stays, and the others still go", async () => {
    tables.donors = [bare(1), bare(2)];
    // The checks see nothing keeping record 1, but the delete is refused: a gift arrived between the two.
    const donations: Row[] = [];
    let checked = false;
    // Right after the check reads the gifts, a gift for record 1 arrives.
    tables.donations = new Proxy(donations, {
      get(target, prop, recv) {
        if (prop !== "filter" || checked) return Reflect.get(target, prop, recv);
        checked = true;
        return (fn: (r: Row) => boolean) => {
          const seen = target.filter(fn);
          target.push(gift(9, id(1)));
          return seen;
        };
      },
    });
    const r = await sweepLeftOverDonors(Date.now() + 5_000);
    expect(r).toEqual({ removed: 1, finished: true });
    expect(tables.donors.map((d) => d.id)).toEqual([id(1)]);
  });
});

describe("what \"Remove\" asks first", () => {
  it("says plainly when a donor with no email goes too, with the charity's notes, tags and follow-ups about them", async () => {
    const { removeGiftsQuestion } = await import("@/app/charity-admin/[id]/donations/record-forms");
    expect(removeGiftsQuestion(1, 1)).toBe(
      "Remove this gift? It will no longer count in your totals or on any s18A receipt. This donor has no email, so their record goes too, with your notes, tags and follow-ups about them. This can't be undone. If you record the gift again, they start as a new donor.",
    );
    expect(removeGiftsQuestion(12, 3)).toMatch(/3 of these donors have no email, so their records go too, with your notes, tags and follow-ups about them\. This can't be undone\. If you import them again, those donors start as new\.$/);
    expect(removeGiftsQuestion(12, 1)).toMatch(/One of these donors has no email, so their record goes too.*that donor starts as new\.$/);
    // Without one, the question is as before: they can be recorded again.
    expect(removeGiftsQuestion(1)).toBe("Remove this gift? It will no longer count in your totals or on any s18A receipt. This can't be undone, but you can record or import it again.");
    for (const q of [removeGiftsQuestion(1, 1), removeGiftsQuestion(5, 2), removeGiftsQuestion(5)]) expect(q).not.toMatch(/[!—]/);
  });
});

describe("counting gifts from donors with no email, for the question", () => {
  it("counts per gift or per import, only donors with no email and no account", async () => {
    const { giftsWithoutEmail } = await import("@/lib/charity/recorded-gifts-store");
    tables.donors = [bare(1), bare(2), bare(3, { email: "x@example.co.za" }), bare(4, { user_id: "u-4" })];
    tables.donations = [1, 2, 3, 4].map((n) => gift(n, id(n), { import_id: IMPORT }));
    expect(await giftsWithoutEmail(C, { importIds: [IMPORT] })).toEqual(new Map([[IMPORT, 2]]));
    expect(await giftsWithoutEmail(C, { donationId: giftId(1) })).toEqual(new Map([[giftId(1), 1]]));
    expect(await giftsWithoutEmail(C, { donationId: giftId(3) })).toEqual(new Map());
  });
});
