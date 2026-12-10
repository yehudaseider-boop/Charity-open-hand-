import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentGateway, ProviderPayment } from "@/lib/gateway";

vi.mock("server-only", () => ({}));
type Row = { gateway: string; gateway_ref: string; status: string; total_charged_cents: number; paid_at: string | null; amount_cents?: number; givezy_cut_cents?: number; processing_charge_cents?: number; platform_fee_cents?: number; fee_vat_cents?: number };
let rows: Row[] = [];
let failRead = false;
// A small stand-in for the database client: eq, in, gte, lt and limit over `rows`.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const filters: ((r: Row) => boolean)[] = [];
      const q = {
        select: () => q,
        eq: (k: keyof Row, v: unknown) => (filters.push((r) => r[k] === v), q),
        in: (k: keyof Row, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
        gte: (k: keyof Row, v: string) => (filters.push((r) => (r[k] as string) >= v), q),
        lt: (k: keyof Row, v: string) => (filters.push((r) => (r[k] as string) < v), q),
        limit: () => q,
        then: (ok: (x: unknown) => unknown) => ok(failRead ? { data: null, error: { message: "down" } } : { data: rows.filter((r) => filters.every((f) => f(r))), error: null }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/gateway", () => ({ getGateway: () => { throw new Error("pass a gateway"); } }));

const { reconcileWithProvider } = await import("@/lib/ops/reconcile");
const { reconcileLines } = await import("@/lib/ops/daily");

const now = new Date("2026-12-10T06:15:00Z");
const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
const gateway = (list: ProviderPayment[]) => ({ name: "paystack", practiceOnly: false, listSuccessfulPayments: vi.fn(async () => list) }) as unknown as PaymentGateway;
const gift = (ref: string, cents: number, status = "paid", hoursAgo = 24): Row => ({ gateway: "paystack", gateway_ref: ref, status, total_charged_cents: cents, paid_at: at(hoursAgo) });

beforeEach(() => {
  rows = [];
  failRead = false;
});

describe("comparing paid gifts with the payment provider's list (payment check, 10/12/2026)", () => {
  it("finds nothing when both agree, refunded and charged-back gifts included", async () => {
    rows = [gift("a", 3000), gift("b", 18000, "refunded"), gift("c", 5000, "charged_back")];
    const r = await reconcileWithProvider(now, Infinity, gateway([{ reference: "a", amountCents: 3000, currency: "ZAR" }, { reference: "b", amountCents: 18000, currency: "ZAR" }, { reference: "c", amountCents: 5000, currency: "ZAR" }]));
    expect(r).toEqual({ checked: 3, differences: [] });
  });

  it("flags a payment taken but not paid here, a different amount, and a paid gift the provider doesn't list", async () => {
    rows = [gift("pending-here", 3000, "pending"), gift("amount", 3000), gift("only-ours", 7500), gift("other-provider", 9000)];
    rows[3].gateway = "stitch";
    const r = await reconcileWithProvider(now, Infinity, gateway([
      { reference: "pending-here", amountCents: 3000, currency: "ZAR" },
      { reference: "unknown", amountCents: 4000, currency: "ZAR" },
      { reference: "amount", amountCents: 3100, currency: "ZAR" },
    ]));
    expect(r).toEqual({ checked: 3, differences: [
      { reference: "pending-here", problem: "missing here", ourCents: 3000, theirCents: 3000 },
      { reference: "unknown", problem: "missing here", ourCents: null, theirCents: 4000 },
      { reference: "amount", problem: "different amount", ourCents: 3000, theirCents: 3100 },
      { reference: "only-ours", problem: "missing there", ourCents: 7500, theirCents: null },
    ] });
  });

  it("never counts a gift paid on the edge of the window as missing", async () => {
    rows = [gift("just-now", 3000, "paid", 2.5), gift("long-ago", 3000, "paid", 74.5)];
    expect(await reconcileWithProvider(now, Infinity, gateway([]))).toEqual({ checked: 0, differences: [] });
  });

  it("asks the provider for 3 days ending 2 hours ago, from a day earlier (a checkout can start well before it is paid)", async () => {
    const g = gateway([]);
    await reconcileWithProvider(now, Infinity, g);
    expect(g.listSuccessfulPayments).toHaveBeenCalledWith({ from: at(98), to: at(2), deadline: Infinity });
  });

  it("skips a provider that can't list its payments, and the pretend one", async () => {
    expect(await reconcileWithProvider(now, Infinity, { name: "stitch", practiceOnly: false } as unknown as PaymentGateway)).toHaveProperty("notChecked");
    expect(await reconcileWithProvider(now, Infinity, { ...gateway([]), practiceOnly: true } as PaymentGateway)).toHaveProperty("notChecked");
  });

  it("throws (the daily job reports it) when our gifts can't be read", async () => {
    failRead = true;
    await expect(reconcileWithProvider(now, Infinity, gateway([{ reference: "a", amountCents: 1, currency: "ZAR" }]))).rejects.toThrow(/Could not read gifts/);
  });
});

describe("the daily email's lines", () => {
  it("says nothing when all matched or nothing was compared", () => {
    expect(reconcileLines(undefined)).toEqual([]);
    expect(reconcileLines({ checked: 4, differences: [] })).toEqual([]);
  });
  it("lists each difference in plain words, with Rand amounts and never a gateway name", () => {
    const lines = reconcileLines({ checked: 3, differences: [
      { reference: "GZ-1", problem: "different amount", ourCents: 3000, theirCents: 3150 },
      { reference: "GZ-2", problem: "missing there", ourCents: 125000, theirCents: null },
    ] });
    expect(lines).toEqual([
      "Comparing the last 3 days with the payment provider's list: 2 payments don't match. Nothing was changed. Check each in Admin, Payments and in the payment provider's dashboard:",
      "- GZ-1: a different amount (Givezy R30, payment provider R31.50)",
      "- GZ-2: paid on Givezy, but the payment provider doesn't list it as taken (R1 250)",
    ]);
    expect(lines.join(" ")).not.toMatch(/paystack|stitch/i);
  });
  it("shows ten and counts the rest; says plainly when the list couldn't be read", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ reference: `GZ-${i}`, problem: "missing here" as const, ourCents: null, theirCents: 3000 }));
    const lines = reconcileLines({ checked: 12, differences: many });
    expect(lines).toHaveLength(12);
    expect(lines.at(-1)).toBe("- and 2 more");
    expect(reconcileLines({ failed: true })[0]).toMatch(/couldn't compare.*Nothing was changed/);
  });
});

describe("the split amount check: what reached the charity's own account (Yehuda, 10/12/2026)", () => {
  // R100 gift, R5 Givezy cut, R3.50 card charge the donor covered: the charity's line is R98.50 of R103.50 charged.
  const split = (ref: string, status = "paid"): Row => ({ ...gift(ref, 10_350, status), amount_cents: 10_000, givezy_cut_cents: 500, processing_charge_cents: 350, platform_fee_cents: 0, fee_vat_cents: 0 });

  it("is quiet when the provider's share for the charity matches ours, or when it doesn't report one", async () => {
    rows = [split("a"), split("b"), split("c", "refunded")];
    const r = await reconcileWithProvider(now, Infinity, gateway([
      { reference: "a", amountCents: 10_350, currency: "ZAR", charityCents: 9_850 },
      { reference: "b", amountCents: 10_350, currency: "ZAR" },
      { reference: "c", amountCents: 10_350, currency: "ZAR", charityCents: 9_850 },
    ]));
    expect(r).toEqual({ checked: 3, differences: [] });
  });

  it("flags a different share, a warning only, in plain words in the daily email", async () => {
    rows = [split("a")];
    const r = await reconcileWithProvider(now, Infinity, gateway([{ reference: "a", amountCents: 10_350, currency: "ZAR", charityCents: 9_500 }]));
    expect(r).toEqual({ checked: 1, differences: [{ reference: "a", problem: "different split", ourCents: 9_850, theirCents: 9_500 }] });
    expect(rows[0].status).toBe("paid");
    const words = reconcileLines(r).join(" ");
    expect(words).toMatch(/a: the payment provider shows a different share for the charity \(Givezy expected R98\.50 for the charity, payment provider says R95\)/);
    expect(words).toMatch(/Nothing was changed/);
    expect(words).not.toMatch(/stitch|paystack/i);
  });

  it("a different total is reported once, as a different amount, not again as a different split", async () => {
    rows = [split("a")];
    const r = await reconcileWithProvider(now, Infinity, gateway([{ reference: "a", amountCents: 10_000, currency: "ZAR", charityCents: 9_000 }]));
    expect(r).toEqual({ checked: 1, differences: [{ reference: "a", problem: "different amount", ourCents: 10_350, theirCents: 10_000 }] });
  });

  it("never compares an older gift with a platform fee on it (how it was split wasn't recorded)", async () => {
    rows = [{ ...split("a"), platform_fee_cents: 300, total_charged_cents: 10_650 }];
    const r = await reconcileWithProvider(now, Infinity, gateway([{ reference: "a", amountCents: 10_650, currency: "ZAR", charityCents: 1 }]));
    expect(r).toEqual({ checked: 1, differences: [] });
  });
});
