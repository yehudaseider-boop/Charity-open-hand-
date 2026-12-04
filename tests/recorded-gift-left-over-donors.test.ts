/**
 * Review 04/12/2026: a gift a charity recorded without an email has a donor record of its own (name, phone, address,
 * no email, no account). When that gift is removed (one gift, a whole import, or Undo), the record goes with it:
 * otherwise it is on no screen and no erasure can find it. Records with an email, an account or anything else of
 * theirs stay, and nothing outside the removed gifts' donors is touched. The database is an in-memory stand-in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/crypto", () => ({ encrypt: () => "", last4: () => "", receiptIdentity: () => "" }));
vi.mock("@/lib/charity/gift-proof-store", () => ({ dropEmptyProofs: async () => {}, removeProof: async () => ({ ok: true }) }));
vi.mock("@/lib/charity/team", () => ({ memberRole: async () => "owner" }));
vi.mock("@/lib/charity/public-cache", () => ({ revalidateCharityPages: async () => {} }));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;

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
      const run = () => {
        const rows = tables[table] ?? (tables[table] = []);
        const hit = rows.filter((r) => f.every((ok) => ok(r)));
        if (op === "update") hit.forEach((r) => Object.assign(r, patch));
        if (op === "delete") {
          // The donor record's own foreign keys: a gift, monthly donation or receipt still pointing at it blocks it.
          if (table === "donors" && hit.some((d) => ["donations", "recurring_donations", "s18a_receipts"].some((t) => (tables[t] ?? []).some((x) => x.donor_id === d.id)))) {
            return { data: null, error: { message: "violates foreign key constraint", code: "23503" }, count: null };
          }
          tables[table] = rows.filter((r) => !hit.includes(r));
        }
        return { data: hit.map((r) => ({ ...r })), error: null, count: counted ? hit.length : null };
      };
      const q: Record<string, unknown> = {
        select: (_c?: string, o?: { count?: string }) => ((counted = Boolean(o?.count)), q),
        update: (p: Row) => ((op = "update"), (patch = p), q),
        delete: (o?: { count?: string }) => ((op = "delete"), (counted = Boolean(o?.count)), q),
        eq: (c: string, v: unknown) => (f.push((r) => valueOf(r, c) === v), q),
        is: (c: string, v: unknown) => (f.push((r) => (valueOf(r, c) ?? null) === v), q),
        in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(valueOf(r, c))), q),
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

const C = "c0000000-0000-0000-0000-000000000001";
const OTHER = "c0000000-0000-0000-0000-000000000002";
const IMPORT = "10000000-0000-0000-0000-000000000001";
const id = (n: number) => `d0000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gift = (n: number, donor: string, o: Row = {}) => ({ id: `90000000-0000-0000-0000-${String(n).padStart(12, "0")}`, charity_id: C, gateway: "recorded", import_id: null, donor_id: donor, ...o });
const bare = (n: number, o: Row = {}) => ({ id: id(n), email: null, user_id: null, first_name: "Thandi", last_name: "Mokoena", phone: "082 000 0000", address_line1: "1 Main Road", ...o });

beforeEach(() => {
  tables = { donations: [], donors: [], recurring_donations: [], s18a_receipts: [], s18a_receipt_donations: [], gift_imports: [], charity_actions: [] };
});

describe("removing a gift recorded without an email", () => {
  it("deletes the donor record it had of its own, and takes their name off the charity's \"recorded a gift\" row", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.charity_actions = [{ id: "a1", charity_id: C, kind: "gift_recorded", details: { name: "Thandi Mokoena", amount: "R200", donorId: id(1) } }];
    const r = await removeRecorded({ charityId: C, userId: "u1", donationId: gift(1, id(1)).id });
    expect(r).toEqual({ ok: true, removed: 1 });
    expect(tables.donors).toEqual([]);
    expect(tables.charity_actions[0].details).toEqual({ name: "a donor", amount: "R200", donorId: id(1) });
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
      gift(6, id(5), { charity_id: OTHER, gateway: "recorded" }),
    ];
    tables.gift_imports = [{ id: IMPORT, charity_id: C }];
    const r = await removeRecorded({ charityId: C, userId: "u1", importId: IMPORT });
    expect(r).toEqual({ ok: true, removed: 5 });
    expect(tables.donors.map((d) => d.id).sort()).toEqual([id(3), id(4), id(5), id(6)]);
    expect(tables.gift_imports).toEqual([]);
  });

  it("keeps a record with a monthly donation or an s18A receipt", async () => {
    tables.donors = [bare(1), bare(2)];
    tables.donations = [gift(1, id(1)), gift(2, id(2))];
    tables.recurring_donations = [{ id: "m1", donor_id: id(1) }];
    tables.s18a_receipts = [{ id: "r1", donor_id: id(2) }];
    await removeRecorded({ charityId: C, userId: "u1", donationId: gift(1, id(1)).id });
    await removeRecorded({ charityId: C, userId: "u1", donationId: gift(2, id(2)).id });
    expect(tables.donors.map((d) => d.id).sort()).toEqual([id(1), id(2)]);
  });

  it("nothing is deleted when the gift could not be removed (it is on a receipt)", async () => {
    tables.donors = [bare(1)];
    tables.donations = [gift(1, id(1))];
    tables.s18a_receipt_donations = [{ donation_id: gift(1, id(1)).id }];
    const r = await removeRecorded({ charityId: C, userId: "u1", donationId: gift(1, id(1)).id });
    expect(r).toEqual({ ok: false, why: "receipted" });
    expect(tables.donors).toHaveLength(1);
  });

  it("Undo on \"what just happened\" does the same", async () => {
    tables.donors = [bare(1), bare(2, { email: "sipho@example.co.za" })];
    tables.donations = [gift(1, id(1)), gift(2, id(2))];
    tables.charity_actions = [
      { id: "a0000000-0000-0000-0000-00000000000a", charity_id: C, kind: "gift_recorded", details: { name: "Thandi Mokoena", donorId: id(1) }, undo: { type: "remove_recorded", donationIds: [gift(1, id(1)).id, gift(2, id(2)).id] }, undone_at: null, created_at: new Date().toISOString() },
    ];
    const r = await undoAction(C, "a0000000-0000-0000-0000-00000000000a", "u1", "approved");
    expect(r.ok).toBe(true);
    expect(tables.donations).toEqual([]);
    expect(tables.donors.map((d) => d.id)).toEqual([id(2)]);
    expect((tables.charity_actions[0].details as Row).name).toBe("a donor");
  });
});
