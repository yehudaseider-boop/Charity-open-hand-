/**
 * Tick and act on the Donors list (07/12/2026): who is left out and why, the hour's thank-you limit, the done panel's
 * words, tag Undo (taken back for 30 minutes), win-back for owner and admins, and the list working without this tax
 * year's totals.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
let role = "owner";
vi.mock("@/lib/charity/team", async () => {
  const p = await import("@/lib/charity/permissions");
  return {
    memberRole: async () => role,
    isOwner: async () => role === "owner",
    viewerCan: async (_c: string, perm: Parameters<typeof p.can>[1]) => p.can(role as "owner", perm),
    refusal: async (_c: string, perm: Parameters<typeof p.can>[1]) => (p.can(role as "owner", perm) ? null : p.refusedFor(perm)),
  };
});

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let rpcError: { code: string; message: string } | null = null;
let rpcArgs: unknown[] = [];
/** What the database says this tax year's total is (a string, as Postgres sends a bigint). */
let rpcTaxYear = "50000";
const enrolmentsRemoved: string[][] = [];
vi.mock("@/lib/charity/journey-write", () => ({
  readJourneyState: async () => ({ enabled: true, switched_on_at: null, steps: [] }),
  writeJourney: async () => {},
  findJourney: async () => ({ id: "j1" }),
  removeEnrolments: async (_c: string, ids: string[]) => (enrolmentsRemoved.push(ids), { removed: ids.length, stayed: 0 }),
}));
vi.mock("@/lib/charity/journey-store", () => ({ enrolmentStates: async () => [] }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...fakeDb(),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcArgs.push({ fn, args });
      if ("p_tax_year_from" in args && rpcError) return { data: null, error: rpcError };
      return { data: [{ donor_id: "d1", display_name: "Naledi", email: "n@x.co", donation_count: "2", total_cents: "150000", ...("p_tax_year_from" in args ? { tax_year_cents: rpcTaxYear } : {}) }], error: null };
    },
  }),
}));
function fakeDb() {
  return {
    from: (table: string) => {
      const f: [string, unknown, "eq" | "in" | "is"][] = [];
      let op: "select" | "update" | "delete" = "select";
      let patch: Row | null = null;
      const match = (r: Row) => f.every(([c, v, k]) => (k === "in" ? (v as unknown[]).includes(r[c]) : (r[c] ?? null) === v));
      const run = () => {
        const rows = tables[table] ?? (tables[table] = []);
        const hit = rows.filter(match);
        if (op === "update") hit.forEach((r) => Object.assign(r, patch));
        if (op === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
        return { data: hit.map((r) => ({ ...r })), error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        update: (p: Row) => ((op = "update"), (patch = p), q),
        delete: () => ((op = "delete"), q),
        eq: (c: string, v: unknown) => (f.push([c, v, "eq"]), q),
        is: (c: string, v: unknown) => (f.push([c, v, "is"]), q),
        in: (c: string, v: unknown[]) => (f.push([c, v, "in"]), q),
        maybeSingle: async () => { const r = run(); return { data: r.data[0] ?? null, error: null }; },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      return q;
    },
  };
}

const { undoAction } = await import("@/lib/charity/charity-actions");
const { describeDone, describeUndone, headlineOf, ASK_FIRST, pageOf } = await import("@/lib/charity/done");
const { screenChosen, thankPlan, leftOutSentence, nextMondayLabel, namesSentence } = await import("@/lib/charity/donor-bulk");
const { can, permissionForAction } = await import("@/lib/charity/permissions");
const { loadDonorsWithTaxYear } = await import("@/lib/charity/dashboard-queries");

const C = "c0000000-0000-0000-0000-000000000001";
const ACT = "a0000000-0000-0000-0000-00000000000a";
const D1 = "11111111-1111-4111-8111-111111111111";
const D2 = "22222222-2222-4222-8222-222222222222";
const D3 = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  tables = { charity_actions: [] };
  role = "owner";
  rpcError = null;
  rpcArgs = [];
  rpcTaxYear = "50000";
});

describe("who is left out, and why", () => {
  const d = (id: string, name: string, email: string | null) => ({ donor_id: id, display_name: name, email });
  const facts = { gaveOnGivezy: new Set([D1, D2]), stoppedThanks: new Set(["p@x.co"]), noNews: new Set(["n@x.co"]), thisWeek: new Set([D1]) };
  it("one reason each, the first that applies", () => {
    const thank = screenChosen("thank", [d(D1, "Naledi M", "n@x.co"), d(D2, "Priya M", "p@x.co"), d(D3, "Recorded", "r@x.co")], facts);
    expect(thank.goes).toEqual([]);
    expect(thank.left.map((l) => l.why)).toEqual(["this_week", "opted_out", "recorded_only"]);
    const email = screenChosen("email", [d(D2, "Priya M", "p@x.co")], { ...facts, thisWeek: new Set() });
    expect(email.goes.map((x) => x.donor_id)).toEqual([D2]);
  });
  it("says when someone messaged this week can be thanked", () => {
    const s = leftOutSentence("thank", [{ d: d(D1, "David Naidoo", "d@x.co"), why: "this_week" }], "14/12/2026");
    expect(s).toMatch(/already had a message from you this week.*from Monday 14\/12\/2026\./);
    expect(nextMondayLabel("2026-12-07")).toBe("14/12/2026");
  });
  it("names in a sentence, never a long list", () => {
    const many = Array.from({ length: 8 }, (_, i) => d(`id${i}`, `Person ${i} Smith`, "x@x.co"));
    expect(namesSentence(many)).toMatch(/and 3 others$/);
  });
});

describe("the thank-you limit: 20 an hour", () => {
  it("the first ones go now, the rest wait", () => {
    const goes = Array.from({ length: 25 }, (_, i) => i);
    expect(thankPlan(goes, 20)).toEqual({ now: goes.slice(0, 20), later: goes.slice(20) });
    expect(thankPlan(goes, 3).now).toHaveLength(3);
    expect(thankPlan(goes, -4).now).toHaveLength(0);
  });
});

describe("what the done panel says", () => {
  const c = { base: "/charity-admin/c1", publicUrl: null, approved: true };
  it("thank-yous sent to 2 of 3, why, and a next step; asked first, no Undo", () => {
    const details = { sent: 2, chosen: 3, sentNames: "Naledi M. and Priya M.", leftOut: "David N. already had a message from you this week.", laterId: D3, laterName: "David N.", overHour: 0 };
    expect(headlineOf("donors_thanked", details)).toEqual({ text: "Thank-yous sent to 2 of 3", partly: true });
    const done = describeDone("donors_thanked", details, c);
    expect(done.what).toMatch(/Your thank-you went to Naledi M\. and Priya M\. David N\. already/);
    expect(done.next).toEqual({ label: "Add a follow-up to thank David N.", href: `/charity-admin/c1/donors/${D3}#follow-ups` });
    expect(ASK_FIRST).toContain("donors_thanked");
    expect(describeUndone("donors_thanked", details)).toMatch(/can't be taken back/);
  });
  it("one full stop after a name that ends in an initial, also when the name is isolated", () => {
    const what = describeDone("donors_thanked", { sent: 1, chosen: 1, sentNames: namesSentence([{ donor_id: D1, display_name: "Priya Moodley", email: "p@x.co" }]) }, c).what;
    expect(what.replace(/[\u2066-\u2069]/g, "")).toBe("Your thank-you went to Priya M.");
  });
  it("over the hour's limit: points to Email donors", () => {
    expect(describeDone("donors_thanked", { sent: 20, chosen: 25, overHour: 5 }, c).next?.label).toBe("Email the rest from Email donors");
  });
  it("tagged, with what to do next", () => {
    const details = { tag: "Volunteer", tagId: "t1", added: 2, had: 1, names: "Naledi M. and Priya M." };
    expect(headlineOf("donors_tagged", details).text).toBe("Donors tagged");
    expect(describeDone("donors_tagged", details, c).what).toBe('2 donors are tagged "Volunteer": Naledi M. and Priya M. 1 donor already had it.');
    expect(describeDone("donors_tagged", details, c).next?.href).toBe("/charity-admin/c1/email-donors?to=tag:t1");
    expect(pageOf("donors_tagged")).toBe("donors");
    expect(pageOf("donors_thanked")).toBe("donors");
  });
});

describe("tag Undo", () => {
  const action = () => ({ id: ACT, charity_id: C, kind: "donors_tagged", details: { tag: "Volunteer", added: 2 }, undo: { type: "untag", tagId: "t1", donorIds: [D1, D2] }, undone_at: null, created_at: new Date().toISOString() });
  it("takes the tag off only the donors this press tagged", async () => {
    tables.charity_actions = [action()];
    tables.charity_donor_tags = [
      { charity_id: C, tag_id: "t1", donor_id: D1 },
      { charity_id: C, tag_id: "t1", donor_id: D2 },
      { charity_id: C, tag_id: "t1", donor_id: D3 }, // had it before: keeps it
    ];
    expect(await undoAction(C, ACT, "u1", "approved")).toMatchObject({ ok: true });
    expect(tables.charity_donor_tags.map((r) => r.donor_id)).toEqual([D3]);
    expect(tables.charity_actions[0].undone_at).toBeTruthy();
  });
  it("after 30 minutes it can't be taken back", async () => {
    tables.charity_actions = [{ ...action(), created_at: new Date(Date.now() - 31 * 60_000).toISOString() }];
    tables.charity_donor_tags = [{ charity_id: C, tag_id: "t1", donor_id: D1 }];
    expect(await undoAction(C, ACT, "u1", "approved")).toMatchObject({ ok: false, why: "late" });
    expect(tables.charity_donor_tags).toHaveLength(1);
  });
  it("finance can't take a tag back", async () => {
    role = "finance";
    tables.charity_actions = [action()];
    tables.charity_donor_tags = [{ charity_id: C, tag_id: "t1", donor_id: D1 }];
    expect(await undoAction(C, ACT, "u1", "approved")).toMatchObject({ ok: false, why: "owner" });
  });
  it("another charity's tags are never touched", async () => {
    tables.charity_actions = [action()];
    tables.charity_donor_tags = [{ charity_id: "someone-else", tag_id: "t1", donor_id: D1 }];
    await undoAction(C, ACT, "u1", "approved");
    expect(tables.charity_donor_tags).toHaveLength(1);
  });
});

describe("win-back: owner and admins everywhere", () => {
  it("the permission", () => {
    expect(["owner", "admin", "fundraiser", "finance", "viewer"].filter((r) => can(r as "owner", "winback"))).toEqual(["owner", "admin"]);
    expect(permissionForAction("journey_winback_added")).toBe("winback");
  });
  it("an admin can take back win-back places; a fundraiser can't", async () => {
    const act = { id: ACT, charity_id: C, kind: "journey_winback_added", details: {}, undo: { type: "journey_enrolments", ids: ["e1"] }, undone_at: null, created_at: new Date().toISOString() };
    role = "admin";
    enrolmentsRemoved.length = 0;
    tables.charity_actions = [{ ...act }];
    expect(await undoAction(C, ACT, "u1", "approved")).toMatchObject({ ok: true });
    expect(enrolmentsRemoved).toEqual([["e1"]]);
    // Adding existing donors to the welcome journey stays the owner's: an admin can't take that back.
    tables.charity_actions = [{ ...act, kind: "journey_existing_added" }];
    expect(await undoAction(C, ACT, "u1", "approved")).toMatchObject({ ok: false, why: "owner" });
    role = "fundraiser";
    tables.charity_actions = [{ ...act }];
    expect(await undoAction(C, ACT, "u1", "approved")).toMatchObject({ ok: false, why: "owner" });
  });
});

describe("the list without this tax year's totals", () => {
  it("with the new function: this tax year's total for each donor", async () => {
    const r = await loadDonorsWithTaxYear(C, new Date("2026-12-07T10:00:00+02:00"));
    expect(r.taxYear).toBe(true);
    expect(r.rows[0]).toMatchObject({ total_cents: 150_000, tax_year_cents: 50_000, donation_count: 2 });
    expect(rpcArgs[0]).toEqual({ fn: "charity_donor_list_all", args: { p_charity_id: C, p_tax_year_from: "2026-03-01" } });
  });
  it("this tax year never shows more than all time, whatever the database says (a gift without its checkout details)", async () => {
    rpcTaxYear = "400000";
    const r = await loadDonorsWithTaxYear(C, new Date("2026-12-07T10:00:00+02:00"));
    expect(r.rows[0]).toMatchObject({ total_cents: 150_000, tax_year_cents: 150_000 });
  });
  it("before the migration: the same list, the tax year unknown, no error", async () => {
    rpcError = { code: "PGRST202", message: "Could not find the function public.charity_donor_list_all(p_charity_id, p_tax_year_from) in the schema cache" };
    const r = await loadDonorsWithTaxYear(C, new Date("2026-12-07T10:00:00+02:00"));
    expect(r.taxYear).toBe(false);
    expect(r.rows[0]).toMatchObject({ donor_id: "d1", total_cents: 150_000, tax_year_cents: null });
  });
  it("any other database error is not hidden", async () => {
    rpcError = { code: "42501", message: "permission denied" };
    await expect(loadDonorsWithTaxYear(C)).rejects.toThrow(/permission denied/);
  });
});
