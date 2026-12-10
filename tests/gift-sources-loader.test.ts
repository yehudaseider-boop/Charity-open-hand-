/**
 * The Overview asks the database where this tax year's gifts came from (charity_gift_sources, 10/12/2026): the answer
 * is checked, counts add up like single gifts, and the gifts are read one by one only when the function is not on the
 * database yet. A refusal or any other error is never taken for "not there yet". The SQL is checked in
 * gift-sources-db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Answer = { data: unknown; error: { code?: string; message: string } | null };
let rpcAnswer: Answer;
let rows: { came_from: string | null; amount_cents: number; refunded_cents: number }[] = [];
const calls: { rpc?: [string, unknown]; table?: string }[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const page = {
      select: () => page, eq: () => page, gte: () => page, lt: () => page, order: () => page,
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
    };
  },
}));

const { loadGiftSources } = await import("@/lib/charity/dashboard-queries");
const { giftSourceCounts, giftSourcesFromDatabase } = await import("@/lib/charity/overview");

const PERIOD = { from: "2026-03-01T00:00:00+02:00", to: "2027-03-01T00:00:00+02:00" };

beforeEach(() => {
  calls.length = 0;
  rows = [
    { came_from: "website", amount_cents: 20_000, refunded_cents: 5_000 },
    { came_from: "app", amount_cents: 10_000, refunded_cents: 10_000 }, // refunded in full in parts: not a gift
    { came_from: null, amount_cents: 4_000, refunded_cents: 0 },
  ];
});

describe("loadGiftSources", () => {
  it("asks the database for the period and uses its counts", async () => {
    rpcAnswer = { data: [{ came_from: "website", count: 3 }, { came_from: null, count: 1 }], error: null };
    const got = await loadGiftSources("c1", PERIOD);
    expect(calls).toEqual([{ rpc: ["charity_gift_sources", { p_charity_id: "c1", p_from: PERIOD.from, p_to: PERIOD.to }] }]);
    expect(got).toEqual([{ came_from: "website", count: 3 }, { came_from: null, count: 1 }]);
  });

  it.each([
    { code: "PGRST202", message: "Could not find the function public.charity_gift_sources" },
    { code: "42883", message: "function public.charity_gift_sources(uuid, timestamptz, timestamptz) does not exist" },
  ])("reads the gifts one by one when the function is not there yet ($code)", async (error) => {
    rpcAnswer = { data: null, error };
    const got = await loadGiftSources("c1", PERIOD);
    expect(calls.map((c) => c.table ?? c.rpc?.[0])).toContain("charity_donations");
    expect(got).toEqual([{ came_from: "website" }, { came_from: null }]);
  });

  it.each([
    { code: "42501", message: "permission denied for function charity_gift_sources" },
    { code: "42883", message: "function public.something_else() does not exist" },
    { code: "57014", message: "canceling statement due to statement timeout" },
  ])("never falls back on any other error ($code)", async (error) => {
    rpcAnswer = { data: null, error };
    await expect(loadGiftSources("c1", PERIOD)).rejects.toThrow(error.message);
    expect(calls.some((c) => c.table)).toBe(false);
  });

  it("refuses an answer it can't read", async () => {
    rpcAnswer = { data: { website: 3 }, error: null };
    await expect(loadGiftSources("c1", PERIOD)).rejects.toThrow("came back unreadable");
  });
});

describe("giftSourcesFromDatabase", () => {
  it("takes an empty list", () => {
    expect(giftSourcesFromDatabase([])).toEqual([]);
  });
  it("takes counts sent as text", () => {
    expect(giftSourcesFromDatabase([{ came_from: "qr", count: "12" }])).toEqual([{ came_from: "qr", count: 12 }]);
  });
  it.each([null, "x", [null], [{ came_from: 4, count: 1 }], [{ came_from: "qr", count: 0 }], [{ came_from: "qr", count: -1 }], [{ came_from: "qr", count: 1.5 }], [{ came_from: "qr" }], [{ count: 1 }]])(
    "refuses %j",
    (bad) => {
      expect(() => giftSourcesFromDatabase(bad)).toThrow("came back unreadable");
    },
  );
});

describe("giftSourceCounts with counts", () => {
  it("adds counted rows the same as single gifts", () => {
    const single = giftSourceCounts([{ came_from: "app" }, { came_from: "app" }, { came_from: "qr" }, { came_from: null }, { came_from: "bogus" }]);
    const counted = giftSourceCounts([{ came_from: "app", count: 2 }, { came_from: "qr", count: 1 }, { came_from: null, count: 1 }, { came_from: "bogus", count: 1 }]);
    expect(counted).toEqual(single);
    expect(Object.fromEntries(counted.map((s) => [s.key, s.count]))).toEqual({ app: 2, qr: 1, unknown: 2 });
  });
});
