/**
 * The "cover the card charge" rates belong to one payment provider (src/config/platform.ts names which). The box only
 * shows while that provider is the one taking payments: another provider's rates would leave the charity short or
 * overcharge the donor (code review 02/12/2026). The app's copy of the rates (/api/app/ready) follows the same rule.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { platformConfig } = await import("@/config/platform");
const { cardChargeRates } = await import("@/lib/donations/card-charge");
const { cardRatesApply } = await import("@/lib/gateway/active");

const fees = { gatewayChargePaidBy: "charity" as const, gatewayPercent: "2.9", gatewayFixedCents: 100, gatewayRatesIncludeVat: false, gatewayRatesFor: "provider-a" };

afterEach(() => vi.unstubAllEnvs());

describe("whose rates they are", () => {
  it("platform.ts names the provider the rates came from", () => {
    expect(typeof platformConfig.fees.gatewayRatesFor).toBe("string");
  });
  it("shows the rates only while the provider they belong to is the active one", () => {
    expect(cardChargeRates(fees, "15", "provider-a")).toEqual({ percentPpm: 29_000, fixedCents: 100, vatOnTopPpm: 150_000 });
    expect(cardChargeRates(fees, "15", "provider-b")).toBeNull();
  });
  it("never shows rates that don't say whose they are", () => {
    expect(cardChargeRates({ ...fees, gatewayRatesFor: null }, "15", "provider-a")).toBeNull();
  });
  it("the pretend gateway (no real money) shows them, so the box can be tried on the test site", () => {
    expect(cardRatesApply("provider-a", "test")).toBe(true);
    expect(cardRatesApply(null, "test")).toBe(false);
  });
  it("follows PAYMENT_GATEWAY by default", () => {
    const owner = platformConfig.fees.gatewayRatesFor as string;
    vi.stubEnv("PAYMENT_GATEWAY", owner);
    expect(cardChargeRates()).not.toBeNull();
    vi.stubEnv("PAYMENT_GATEWAY", owner === "stitch" ? "paystack" : "stitch");
    expect(cardChargeRates()).toBeNull();
  });
});
