/**
 * The Donations page asks the database for its totals (charity_donation_totals, 10/12/2026): the filters go across as
 * the page means them, the answer is checked, and the gifts are read and added up only when the function is not on
 * the database yet. A refusal or any other error is never taken for "not there yet". The SQL is checked in
 * donation-totals-db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { donationTotalsArgs, parseDonationFilters } from "@/lib/charity/donation-filters";
import { loadTotals, totalsFromDatabase } from "@/lib/charity/donation-totals";

vi.mock("server-only", () => ({}));

type Answer = { data: unknown; error: { code?: string; message: string } | null };
let rpcAnswer: Answer;
let rows: { id: string; donor_id: string; status: string; amount_cents: number; refunded_cents: number }[] = [];
const calls: { rpc?: [string, unknown]; table?: string }[] = [];

function fakeDb() {
  const page = {
    select: () => page, eq: () => page, gte: () => page, lt: () => page, is: () => page, or: () => page, order: () => page,
    range: (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null, count: rows.length }),
  };
  return {
    rpc: (name: string, args: unknown) => {
      calls.push({ rpc: [name, args] });
      return Promise.resolve(rpcAnswer);
    },
    from: (t: string) => {
      calls.push({ table: t });
      return page;
    },
  } as never;
}
const NOW = new Date("2026-07-15T10:00:00+02:00");
const answer = { paid_cents: 80_000, paid_count: 3, reversed_cents: 85_000, reversed_count: 3, donor_count: 2 };

beforeEach(() => {
  calls.length = 0;
  rows = [
    { id: "a", donor_id: "d1", status: "paid", amount_cents: 20_000, refunded_cents: 5_000 },
    { id: "b", donor_id: "d2", status: "paid", amount_cents: 10_000, refunded_cents: 10_000 },
    { id: "c", donor_id: "d2", status: "charged_back", amount_cents: 4_000, refunded_cents: 0 },
  ];
});

describe("donationTotalsArgs", () => {
  it("passes the page's filters as the database's arguments", () => {
    const f = parseDonationFilters({ status: "paid", period: "this-month", campaign: "NONE", source: "unknown", q: '  100%  "x"_y ' }, NOW);
    expect(donationTotalsArgs("c1", f)).toEqual({
      p_charity_id: "c1", p_status: "paid", p_from: "2026-07-01T00:00:00+02:00", p_before: "2026-08-01T00:00:00+02:00",
      p_campaign: null, p_source: "unknown", p_search: "100 x _y",
    });
    expect(donationTotalsArgs("c1", parseDonationFilters({ campaign: "none", period: "custom", from: "31/12/2026", to: "31/12/2026" }, NOW))).toMatchObject({
      p_status: null, p_campaign: "none", p_source: null, p_search: null, p_from: "2026-12-31T00:00:00+02:00", p_before: "2027-01-01T00:00:00+02:00",
    });
  });
});

describe("loadTotals", () => {
  it("uses the database's answer and reads no gifts", async () => {
    rpcAnswer = { data: answer, error: null };
    expect(await loadTotals(fakeDb(), "c1", parseDonationFilters({}, NOW))).toEqual({ paidCents: 80_000, paidCount: 3, reversedCents: 85_000, reversedCount: 3, donorCount: 2 });
    expect(calls).toEqual([{ rpc: ["charity_donation_totals", expect.objectContaining({ p_charity_id: "c1" })] }]);
  });

  it.each([
    ["not in the schema cache", { code: "PGRST202", message: "Could not find the function public.charity_donation_totals(p_before, p_campaign) in the schema cache" }],
    ["not on the database", { code: "42883", message: "function public.charity_donation_totals(uuid, text) does not exist" }],
  ])("adds up the gifts itself when the function is %s", async (_why, error) => {
    rpcAnswer = { data: null, error };
    expect(await loadTotals(fakeDb(), "c1", parseDonationFilters({}, NOW))).toEqual({ paidCents: 15_000, paidCount: 1, reversedCents: 19_000, reversedCount: 2, donorCount: 1 });
    expect(calls.some((c) => c.table === "charity_donations")).toBe(true);
  });

  it.each([
    ["a permission error", { code: "42501", message: "permission denied for function charity_donation_totals" }],
    ["another function missing", { code: "42883", message: "function public.charity_can(uuid, text) does not exist" }],
    ["a timeout", { code: "57014", message: "canceling statement due to statement timeout" }],
  ])("never falls back on %s", async (_why, error) => {
    rpcAnswer = { data: null, error };
    await expect(loadTotals(fakeDb(), "c1", parseDonationFilters({}, NOW))).rejects.toThrow(error.message);
    expect(calls.some((c) => c.table)).toBe(false);
  });
});

describe("totalsFromDatabase", () => {
  it.each([null, [], "x", { ...answer, paid_cents: -1 }, { ...answer, donor_count: 1.5 }, { ...answer, paid_count: undefined }, { ...answer, reversed_cents: "9007199254740993" }])(
    "refuses an answer it can't trust: %j",
    (data) => expect(() => totalsFromDatabase(data)).toThrow(/donation totals/),
  );
  it("reads numbers sent as text", () => {
    expect(totalsFromDatabase({ paid_cents: "12345", paid_count: "1", reversed_cents: "0", reversed_count: "0", donor_count: "1" })).toEqual({ paidCents: 12_345, paidCount: 1, reversedCents: 0, reversedCount: 0, donorCount: 1 });
  });
});
