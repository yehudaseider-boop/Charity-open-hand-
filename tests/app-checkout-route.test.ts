/**
 * The app's checkout endpoint, through to startDonation, with the database and gateway faked:
 * a monthly gift from the app must start a monthly record, save the card, record the
 * authorisation and send the donor back to the app.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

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

const details = {
  donor_type: "individual",
  email: "a@example.com",
  first_name: "Dana",
  last_name: "Levi",
  giving_kind: "maaser",
  age_confirmed: true,
  popia_consent: true,
};
const call = (body: unknown) =>
  POST(new Request("https://site.test/api/app/checkout", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }) as never);
// The app sends no contribution to Givezy (Yehuda, 04/12/2026): only the gift, and the card charge cover when ticked.
const gift = { slug: "meals", giftCents: 10_000, contributionCents: 0, shownTotalCents: 10_000 };

beforeEach(() => {
  ops.length = 0;
  checkouts.length = 0;
  limits.length = 0;
  signedIn = null;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  campaignRow = null;
  process.env.APP_GIVING = "yes";
  process.env.SITE_URL = "https://site.test";
});

describe("app checkout endpoint", () => {
  it("is closed unless the server switch is on", async () => {
    delete process.env.APP_GIVING;
    expect((await call({ ...gift, details })).status).toBe(404);
  });

  it("starts a monthly gift: monthly record, saved card, authorisation consent, return to the app", async () => {
    const res = await call({ ...gift, details: { ...details, monthly: true, monthly_authorised: true } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, redirectUrl: "https://pay.test/x", reference: expect.any(String), token: "tok" });

    const monthly = ops.find((o) => o.table === "recurring_donations" && o.op === "insert");
    expect(monthly?.row).toMatchObject({ amount_cents: 10_000, contribution_cents: 0, status: "pending" });
    const consents = ops.filter((o) => o.table === "consents").map((o) => o.row?.kind);
    expect(consents).toEqual(["donation", "monthly_authorisation"]);
    expect(checkouts[0]).toMatchObject({ saveCard: true, totalCents: 10_000 });
    expect(String(checkouts[0].returnUrl)).toMatch(/&from=app&sheet=1$/);
  });

  it("refuses a contribution to Givezy, once-off or monthly, and records nothing (Yehuda, 04/12/2026)", async () => {
    for (const extra of [{}, { monthly: true, monthly_authorised: true }]) {
      const res = await call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, details: { ...details, ...extra } });
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ ok: false, message: "A contribution to Givezy can't be added in the app, so nothing was charged. Please update the app and try again." });
    }
    expect(ops).toHaveLength(0);
    expect(checkouts).toHaveLength(0);
    expect(limits).toHaveLength(0);
  });

  it("startDonation itself refuses a contribution on a new gift the app started, before anything is recorded", async () => {
    const { startDonation } = await import("@/lib/donations/checkout");
    const { toCheckoutInput } = await import("@/lib/donations/app-api");
    const input = toCheckoutInput(details as never);
    if (!input.ok) throw new Error("the test's details should be valid");
    const r = await startDonation({ charitySlug: "meals", giftCents: 10_000, contributionCents: 1_000, shownTotalCents: 11_000, fromApp: true, input: input.input, ip: "1.2.3.4" });
    expect(r).toEqual({ ok: false, refusedContribution: true, message: expect.stringMatching(/can't be added to a gift started from the app, so nothing was charged/) });
    expect(ops).toHaveLength(0);
    expect(checkouts).toHaveLength(0);
  });

  it("refuses a monthly gift without the authorisation, and records nothing", async () => {
    const res = await call({ ...gift, details: { ...details, monthly: true } });
    expect(res.status).toBe(422);
    expect((await res.json()).fieldErrors.monthly_authorised).toBeTruthy();
    expect(ops).toHaveLength(0);
    expect(checkouts).toHaveLength(0);
  });

  it("a once-off gift starts no monthly record and does not save the card", async () => {
    const res = await call({ ...gift, details });
    expect(res.status).toBe(200);
    expect(ops.some((o) => o.table === "recurring_donations")).toBe(false);
    expect(checkouts[0]).toMatchObject({ saveCard: false });
  });

  it("counts only tries that would reach the payment page: per email on one address, per email overall and per address, short and daily", async () => {
    await call({ ...gift, giftCents: 100, shownTotalCents: 100, details });
    expect(limits).toHaveLength(0);
    await call({ ...gift, details });
    // Counted side by side (13/11/2026), so in no particular order.
    expect(limits.map((l) => [l.bucket, l.limit]).sort()).toEqual(
      [
        ["checkout-pair", 5],
        ["checkout-email", 50],
        ["checkout-ip", 60],
        ["checkout-pair-day", 20],
        ["checkout-email-day", 200],
        ["checkout-ip-day", 300],
        ["checkout-charity", 60],
      ].sort(),
    );
  });

  it("a donor signed in with the gift's own email is never counted against that email's ceiling; anyone else is (23/11/2026)", async () => {
    signedIn = { userId: "u1", email: "A@example.com" };
    await call({ ...gift, details });
    expect(limits.find((l) => l.bucket === "checkout-email")?.keys).toEqual([]);
    expect(limits.find((l) => l.bucket === "checkout-email-day")?.keys).toEqual([]);
    expect(limits.find((l) => l.bucket === "checkout-pair")?.keys).toHaveLength(1);
    limits.length = 0;
    signedIn = { userId: "u1", email: "someone.else@example.com" };
    await call({ ...gift, details });
    expect(limits.find((l) => l.bucket === "checkout-email")?.keys).toHaveLength(1);
  });

  it("fills in the saved ID number for the signed-in donor giving with their own email", async () => {
    signedIn = { userId: "u1", email: "A@example.com" };
    const res = await call({ ...gift, useSavedId: true, details: { ...details, wants_18a: true } });
    expect(res.status).toBe(200);
    const saved = ops.find((o) => o.table === "donation_checkout_details" && o.op === "insert")?.row;
    expect(saved?.id_number_last4).toBe("9087");
    // The address from the same earlier s18A gift, as none was typed.
    expect(saved).toMatchObject({ address_line1: "12 Main Road", city: "Johannesburg", postal_code: "2195" });
    // And the income tax number given with that gift (required for an s18A receipt since 03/12/2026).
    expect(saved?.tax_reference_last4).toBe("9050");
  });

  it("a typed income tax number is used instead of the saved one", async () => {
    signedIn = { userId: "u1", email: "A@example.com" };
    const res = await call({ ...gift, useSavedId: true, details: { ...details, wants_18a: true, tax_reference: "9000000001" } });
    expect(res.status).toBe(200);
    expect(ops.find((o) => o.table === "donation_checkout_details" && o.op === "insert")?.row?.tax_reference_last4).toBe("0001");
  });

  it("never uses a saved ID number without a signed-in donor, or with another email", async () => {
    const guest = await call({ ...gift, useSavedId: true, details: { ...details, wants_18a: true } });
    // Signed out (or the sign-in expired): the same answer saved cards get, and nothing is recorded.
    expect(guest.status).toBe(401);
    expect((await guest.json()).message).toMatch(/^Please sign in again/);
    expect(ops).toHaveLength(0);
    signedIn = { userId: "u1", email: "someone.else@example.com" };
    const other = await call({ ...gift, useSavedId: true, details: { ...details, wants_18a: true } });
    expect((await other.json()).fieldErrors.id_number).toMatch(/goes with your account's email/);
    expect(checkouts).toHaveLength(0);
  });

  it("stops when the total changed, and returns the new figures", async () => {
    const res = await call({ ...gift, shownTotalCents: 9_000, details });
    expect(res.status).toBe(409);
    expect((await res.json()).quote.totalCents).toBe(10_000);
    expect(checkouts).toHaveLength(0);
  });

  const CAMPAIGN = "6f1c2a52-3b7e-4d0a-9c41-2f6e8d5b7a10";

  it("labels a gift with the charity's active campaign", async () => {
    campaignRow = { id: CAMPAIGN, ends_at: null };
    const res = await call({ ...gift, campaignId: CAMPAIGN, details });
    expect(res.status).toBe(200);
    expect(ops.find((o) => o.table === "donations" && o.op === "insert")?.row).toMatchObject({ campaign_id: CAMPAIGN, came_from: "app" });
  });

  it("refuses an ended or unknown campaign, and a monthly campaign gift, before recording anything", async () => {
    campaignRow = { id: CAMPAIGN, ends_at: "2020-01-01T00:00:00Z" };
    expect((await call({ ...gift, campaignId: CAMPAIGN, details })).status).toBe(409);
    campaignRow = null;
    expect((await call({ ...gift, campaignId: CAMPAIGN, details })).status).toBe(409);
    campaignRow = { id: CAMPAIGN, ends_at: null };
    const monthly = await call({ ...gift, campaignId: CAMPAIGN, details: { ...details, monthly: true, monthly_authorised: true } });
    expect((await monthly.json()).message).toMatch(/once-off/);
    expect(ops.filter((o) => o.op === "insert")).toHaveLength(0);
    expect(checkouts).toHaveLength(0);
  });
});
