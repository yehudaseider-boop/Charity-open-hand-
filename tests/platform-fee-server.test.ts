import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// A fake database: records every table read, answers with the row set for that table (or an error).
const reads: string[] = [];
let rows: Record<string, Record<string, unknown> | null> = {};
let failRead = false;
let readError: { code?: string; message: string } | null = null;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: (cols: string) => {
          reads.push(`${table}:${cols}`);
          return q;
        },
        eq: () => q,
        maybeSingle: async () => (readError ? { data: null, error: readError } : failRead ? { data: null, error: { message: "column does not exist" } } : { data: rows[table] ?? null, error: null }),
      };
      return q;
    },
  }),
}));

// The switches, changed per test.
const fee = { on: false, columnsReady: false, ratePpm: 50_000, includesVat: true as const };
vi.mock("@/config/platform", async (orig) => {
  const real = (await orig()) as { platformConfig: Record<string, unknown> };
  return { ...real, platformConfig: { ...real.platformConfig, platformFee: fee } };
});

const { cutForGift, savedCut, isMissingCutColumnError } = await import("@/lib/donations/platform-fee");

beforeEach(() => {
  reads.length = 0;
  rows = {};
  failRead = false;
  readError = null;
  fee.on = false;
  fee.columnsReady = false;
});

describe("platform fee on the server", () => {
  it("while off and before the database change, never touches the database", async () => {
    expect(await cutForGift("c1", 10_000)).toBe(0);
    expect(await savedCut("d1")).toBe(0);
    expect(reads).toEqual([]);
  });

  it("takes 5% from a charity that isn't founding, and nothing from a founding one", async () => {
    fee.on = true;
    fee.columnsReady = true;
    rows.charities = { is_founding: false };
    expect(await cutForGift("c1", 3_333)).toBe(166);
    rows.charities = { is_founding: true };
    expect(await cutForGift("c1", 10_000)).toBe(0);
  });

  it("charges nothing if the founding mark can't be read", async () => {
    fee.on = true;
    fee.columnsReady = true;
    failRead = true;
    await expect(cutForGift("c1", 10_000)).rejects.toThrow();
    rows = {};
    failRead = false;
    await expect(cutForGift("missing", 10_000)).rejects.toThrow();
  });

  it("refuses to work out a cut when switched on before the database change", async () => {
    fee.on = true;
    await expect(cutForGift("c1", 10_000)).rejects.toThrow(/columnsReady/);
  });

  it("a gift started with a cut is still charged with it after the fee is switched off", async () => {
    fee.on = false;
    fee.columnsReady = true;
    rows.donations = { givezy_cut_cents: 500 };
    expect(await savedCut("d1")).toBe(500);
  });
});

describe("a database without the platform fee's change (live before its migration)", () => {
  it("a saved cut reads as 0 there, so monthly collections and charges carry on", async () => {
    fee.columnsReady = true;
    readError = { code: "42703", message: 'column donations.givezy_cut_cents does not exist' };
    expect(await savedCut("d1")).toBe(0);
    readError = { code: "PGRST204", message: "Could not find the 'givezy_cut_cents' column of 'donations' in the schema cache" };
    expect(await savedCut("d1")).toBe(0);
  });

  it("any other failure is never hidden", async () => {
    fee.columnsReady = true;
    readError = { code: "08006", message: "connection failure" };
    await expect(savedCut("d1")).rejects.toThrow();
    readError = { code: "42703", message: "column donations.other_thing does not exist" };
    await expect(savedCut("d1")).rejects.toThrow();
  });

  it("only a missing cut or founding column counts", () => {
    expect(isMissingCutColumnError({ code: "42703", message: "column charities.is_founding does not exist" })).toBe(true);
    expect(isMissingCutColumnError({ code: "42703", message: "column x does not exist" })).toBe(false);
    expect(isMissingCutColumnError(null)).toBe(false);
    expect(isMissingCutColumnError("givezy_cut_cents")).toBe(false);
  });
});

describe("the payment check with a cut", () => {
  it("expects the charity's line less the cut, and holds anything else", async () => {
    vi.doMock("@/lib/gateway", () => ({ gatewayByName: () => ({ name: "pay", splitsPayments: true, reportsSplit: true }) }));
    vi.resetModules();
    const { splitProblem } = await import("@/lib/donations/confirm");
    rows.charities = { gateway: "pay", gateway_subaccount_ref: "SUB_1" };
    const donation = { charity_id: "c1", gateway: "pay", amount_cents: 10_000, processing_charge_cents: 0, givezy_cut_cents: 500 };
    expect(await splitProblem(donation, { settledTo: ["SUB_1"], splits: [{ account: "SUB_1", cents: 9_500 }] })).toBeNull();
    expect(await splitProblem(donation, { settledTo: ["SUB_1"], splits: [{ account: "SUB_1", cents: 10_000 }] })).not.toBeNull();
    // No cut saved (fee off, or a founding charity): the whole gift.
    expect(await splitProblem({ ...donation, givezy_cut_cents: 0 }, { settledTo: ["SUB_1"], splits: [{ account: "SUB_1", cents: 10_000 }] })).toBeNull();
    vi.doUnmock("@/lib/gateway");
  });
});
