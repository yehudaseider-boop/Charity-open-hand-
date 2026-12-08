/**
 * The card charge a monthly donor agrees to is saved with the monthly donation, to the cent (07/12/2026): startDonation
 * saves on the monthly record exactly the card charge the first payment carries (fees.cardChargeCents), and asks the
 * provider for that same total. The database, the gateway and the provider's rates are stand-ins (made-up rates).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/donations/card-charge", async (importActual) => {
  const real = await importActual<typeof import("@/lib/donations/card-charge")>();
  const rates = real.cardChargeRates({ gatewayChargePaidBy: "each", gatewayPercent: "2.9", gatewayFixedCents: 100, gatewayRatesIncludeVat: false, gatewayRatesFor: "test" }, "15", "test");
  return { ...real, cardChargeRates: () => rates };
});

vi.mock("server-only", () => ({}));

type Op = { table: string; op: string; row?: Record<string, unknown> };
const ops: Op[] = [];
const checkouts: Record<string, unknown>[] = [];
let campaignRow: Record<string, unknown> | null = null;

function builder(table: string) {
  const result = { data: [] as unknown, error: null };
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "limit", "lt", "gte"]) b[m] = () => b;
  b.insert = (row: Record<string, unknown>) => {
    ops.push({ table, op: "insert", row });
    return b;
  };
  b.update = (row: Record<string, unknown>) => {
    ops.push({ table, op: "update", row });
    return b;
  };
  b.single = async () => ({ data: { id: "donor-1" }, error: null });
  b.maybeSingle = async () => ({ data: table === "campaigns" ? campaignRow : null, error: null });
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
const limits: { bucket: string; keys: string[]; limit: number }[] = [];
vi.mock("@/lib/rate-limit", () => ({
  hitRateLimit: async (bucket: string, keys: string[], limit: number) => (limits.push({ bucket, keys, limit }), false),
  takeAttempt: async (bucket: string, keys: string[], limit: number) => (limits.push({ bucket, keys, limit }), { limited: false, ids: [] }),
  forgetAttempts: async () => {},
  clearOldAttempts: async () => {},
  rateLimitReached: async () => false,
  ipKeys: (ip: string) => [`ip:${ip}`],
  hashedKey: (kind: string, value: string) => `${kind}#${value}`,
}));
vi.mock("@/lib/donors/link", () => ({ linkDonorsToUser: async () => {}, linkDonorsForSession: async () => 0 }));
let signedIn: { userId: string; email: string } | null = null;
vi.mock("@/lib/app-auth", () => ({ appAccount: async () => signedIn }));
vi.mock("@/lib/donations/saved-id", () => ({
  savedIdNumber: async () => "8001015009087",
  savedIdLast4: async () => "9087",
  savedTaxNumber: async () => "0001339050",
  savedAddress: async () => ({ address_line1: "12 Main Road", address_line2: null, suburb: "Linden", city: "Johannesburg", postal_code: "2195" }),
}));
vi.mock("@/lib/donations/confirmation-access", () => ({ issueConfirmationToken: async () => "tok" }));
vi.mock("@/lib/donations/charity", () => ({
  loadDonatableCharity: async () => ({ id: "c1", name_en: "Meals", acceptingPayments: true, receiptsAvailable: true, splitAccountRef: "ACCT_1" }),
}));
vi.mock("@/lib/donations/saved-card", () => ({ loadSavedCardToken: async () => null, requestCardSave: async () => {} }));
vi.mock("@/lib/gateway", () => ({
  GatewayError: class extends Error {},
  isGatewayRefusal: () => false,
  getGateway: () => ({
    name: "test",
    createCheckout: async (req: Record<string, unknown>) => {
      checkouts.push(req);
      return { redirectUrl: "https://pay.test/x" };
    },
  }),
}));

const { POST } = await import("@/app/api/app/checkout/route");
const { cardChargeRates } = await import("@/lib/donations/card-charge");
const { quoteDonation } = await import("@/lib/donations/quote");

const details = { donor_type: "individual", email: "a@example.com", first_name: "Dana", last_name: "Levi", age_confirmed: true, popia_consent: true };
const call = (body: unknown) =>
  POST(new Request("https://site.test/api/app/checkout", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }) as never);

beforeEach(() => {
  ops.length = 0;
  checkouts.length = 0;
  limits.length = 0;
  signedIn = null;
  campaignRow = null;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.APP_GIVING = "yes";
  process.env.SITE_URL = "https://site.test";
});

describe("a monthly donation covering the card charge", () => {
  it("saves the same cents as the first payment's card charge, and that is what the donor is asked to pay", async () => {
    const q = quoteDonation(25_000, 0, true, cardChargeRates());
    if (!q.ok) throw new Error("sample quote failed");
    const charge = q.quote.cardChargeCents;
    expect(charge).toBeGreaterThan(0);
    const res = await call({ slug: "meals", giftCents: 25_000, contributionCents: 0, coverCardCharge: true, shownTotalCents: q.quote.totalCents, details: { ...details, monthly: true, monthly_authorised: true } });
    expect(res.status).toBe(200);
    const monthly = ops.find((o) => o.table === "recurring_donations" && o.op === "insert")?.row;
    const first = ops.find((o) => o.table === "donations" && o.op === "insert")?.row;
    expect(monthly).toMatchObject({ amount_cents: 25_000, contribution_cents: 0, covers_card_charge: true, card_charge_cents: charge });
    expect(first).toMatchObject({ amount_cents: 25_000, processing_charge_cents: charge, total_charged_cents: 25_000 + charge });
    expect(monthly?.card_charge_cents).toBe(first?.processing_charge_cents);
    expect(checkouts[0]).toMatchObject({ saveCard: true, totalCents: 25_000 + charge });
  });

  it("not covering it: nothing saved, and the first payment carries no charge", async () => {
    const res = await call({ slug: "meals", giftCents: 25_000, contributionCents: 0, shownTotalCents: 25_000, details: { ...details, monthly: true, monthly_authorised: true } });
    expect(res.status).toBe(200);
    const monthly = ops.find((o) => o.table === "recurring_donations" && o.op === "insert")?.row;
    expect(monthly).not.toHaveProperty("card_charge_cents");
    expect(monthly).not.toHaveProperty("covers_card_charge");
    expect(ops.find((o) => o.table === "donations" && o.op === "insert")?.row).toMatchObject({ processing_charge_cents: 0 });
  });
});
