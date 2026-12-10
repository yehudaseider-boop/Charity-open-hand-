/**
 * The stand-in gateway only acts on checkouts it signed itself.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

beforeAll(() => {
  process.env.TEST_GATEWAY_SECRET = "test-secret";
});

async function signedCheckout() {
  const { testGateway } = await import("@/lib/gateway/test-gateway");
  const { redirectUrl } = await testGateway.createCheckout({
    reference: "11111111-1111-1111-1111-111111111111",
    totalCents: 3240,
    lines: { charityCents: 3000, contributionCents: 240 },
    charityAccountRef: null,
    feeBearer: null,
    email: "donor@example.com",
    returnUrl: "/donate/return?reference=11111111-1111-1111-1111-111111111111",
    description: "Donation",
  });
  return new URL(redirectUrl, "http://localhost").searchParams;
}

describe("test gateway checkout signature", () => {
  it("accepts the checkout exactly as signed", async () => {
    const { readSignedTestCheckout } = await import("@/lib/gateway/test-gateway");
    const sp = await signedCheckout();
    const signed = readSignedTestCheckout((k) => sp.get(k), sp.get("sig"));
    expect(signed?.get("total")).toBe("3240");
  });

  it("refuses a changed amount, reference or return address", async () => {
    const { readSignedTestCheckout } = await import("@/lib/gateway/test-gateway");
    for (const [key, value] of [
      ["total", "1"],
      ["contribution", "0"],
      ["reference", "22222222-2222-2222-2222-222222222222"],
      ["return", "https://evil.example/"],
    ]) {
      const sp = await signedCheckout();
      sp.set(key, value);
      expect(readSignedTestCheckout((k) => sp.get(k), sp.get("sig"))).toBeNull();
    }
  });

  it("refuses a missing signature", async () => {
    const { readSignedTestCheckout } = await import("@/lib/gateway/test-gateway");
    const sp = await signedCheckout();
    expect(readSignedTestCheckout((k) => sp.get(k), null)).toBeNull();
  });
});

describe("test gateway webhooks", () => {
  it("reads a full refund in rand, so it is applied without a person", async () => {
    const { testGateway, testGatewaySign } = await import("@/lib/gateway/test-gateway");
    const body = JSON.stringify({ id: "evt_1", outcome: "refunded", reference: "11111111-1111-1111-1111-111111111111", amount: 3240 });
    const e = await testGateway.parseWebhook(body, new Headers({ "x-test-signature": testGatewaySign(body) }));
    expect(e).toMatchObject({ type: "refund_processed", amountCents: 3240, currency: "ZAR" });
  });
});

describe("the test gateway's answer about a closed dispute (10/12/2026)", () => {
  it("says lost only for a resolution of lost, with its amount, in rand; anything else is left with a person", async () => {
    const { testGateway } = await import("@/lib/gateway/test-gateway");
    const ev = (raw: unknown) => ({ eventId: "e", type: "dispute_resolved" as const, reference: "ref-1", raw });
    expect(await testGateway.lookupDispute!(ev({ reference: "ref-1", amount: 5000, resolution: "lost" }))).toEqual({ outcome: "lost", reference: "ref-1", amountCents: 5000, currency: "ZAR", word: "lost" });
    expect((await testGateway.lookupDispute!(ev({ reference: "ref-1", amount: 5000, resolution: "won" }))).outcome).toBe("other");
    expect((await testGateway.lookupDispute!(ev({ reference: "ref-1", amount: 50.5, resolution: "lost" }))).amountCents).toBeNull();
    expect(await testGateway.lookupDispute!(ev(null))).toMatchObject({ outcome: "other", reference: null, amountCents: null });
  });
});
