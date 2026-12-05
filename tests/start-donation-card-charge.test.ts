/**
 * startDonation checks the donor's total with the payment provider's card charge rates (review 05/12/2026): with
 * "cover the card charge" ticked, the server's sum must include the charge, so a checkout that passed no rates (null)
 * instead of cardChargeRates() would charge the charity's card fee to nobody, or refuse every covered gift.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckoutInput } from "@/lib/donations/validation";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/donations/card-charge", async (importActual) => {
  const real = await importActual<typeof import("@/lib/donations/card-charge")>();
  // Real rates, worked out by the real function from a sample rate card (never a rate we claim for any provider).
  const rates = real.cardChargeRates({ gatewayChargePaidBy: "charity", gatewayPercent: "2.9", gatewayFixedCents: 100, gatewayRatesIncludeVat: false, gatewayRatesFor: "test" }, "15", "test");
  return { ...real, cardChargeRates: () => rates };
});
vi.mock("@/lib/donations/charity", () => ({
  loadDonatableCharity: async () => ({ id: "c1", slug: "meals", name: "Meals for All", acceptingPayments: true, givingPaused: false, receiptsAvailable: false }),
}));
const REACHED_DB = "reached the database: the total was accepted";
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error(REACHED_DB);
  },
}));

const { startDonation } = await import("@/lib/donations/checkout");
const { cardChargeRates } = await import("@/lib/donations/card-charge");
const { quoteDonation } = await import("@/lib/donations/quote");

const input = { donor_type: "individual", first_name: "Thandi", last_name: "Mokoena", email: "thandi@example.co.za", age_confirmed: "on", popia_consent: "on" } as CheckoutInput;
const start = (shownTotalCents: number) =>
  startDonation({ charitySlug: "meals", giftCents: 25_000, contributionCents: 0, coverCardCharge: true, shownTotalCents, input, ip: "203.0.113.9" });

describe("startDonation with the card charge covered", () => {
  let covered: number;
  beforeEach(() => {
    const q = quoteDonation(25_000, 0, true, cardChargeRates());
    if (!q.ok) throw new Error("sample quote failed");
    expect(q.quote.cardChargeCents).toBeGreaterThan(0);
    covered = q.quote.totalCents;
  });

  it("works the charge out with the provider's rates: a total without it is refused, and the new figures carry the charge", async () => {
    const r = await start(25_000);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.quote?.cardChargeCents).toBeGreaterThan(0);
    expect(r.ok === false && r.quote?.totalCents).toBe(covered);
  });

  it("accepts the total the donor saw with the charge in it", async () => {
    await expect(start(covered)).rejects.toThrow(REACHED_DB);
  });
});
