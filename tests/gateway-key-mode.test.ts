/**
 * The wrong kind of payment key is refused when a payment is made, not only flagged on Admin, Settings (code review
 * 02/12/2026): a test key on the live site (no real gift would be paid) or a live key on the test site (tests would
 * charge real cards) stops before anything is sent to the provider. Live or test is decided as the Settings page
 * decides it, from SITE_URL. Paystack's secret key says which it is (sk_live_ / sk_test_); Stitch's client id does
 * (test ids start with "test-", docs.stitch.money test mode, see docs/stitch-docs-review.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { paystackGateway } = await import("@/lib/gateway/paystack");
const { clientToken, forgetTokens } = await import("@/lib/gateway/stitch");
const { GatewayError } = await import("@/lib/gateway/types");
const { gatewaySettings } = await import("@/lib/gateway/settings");
const { keyModeProblem } = await import("@/lib/gateway/key-mode");

const LIVE = "https://givezy.co.za";
const TEST = "https://test.givezy.co.za";
let fetched: string[];

beforeEach(() => {
  fetched = [];
  forgetTokens();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      fetched.push(url);
      if (url.includes("stitch")) return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
      return new Response(JSON.stringify({ status: true, data: { status: "success", reference: "r", amount: 100, currency: "ZAR", id: 1 } }), { status: 200 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const verify = () => paystackGateway.verifyTransaction("11111111-1111-1111-1111-111111111111");

describe("Paystack's key at payment time", () => {
  it("refuses a test key on the live site before anything is sent", async () => {
    vi.stubEnv("SITE_URL", LIVE);
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_abc");
    const e = await verify().catch((x) => x);
    expect(e).toBeInstanceOf(GatewayError);
    expect(e.beforeSend).toBe(true);
    expect(e.message).toMatch(/test key on the live site/);
    expect(fetched).toEqual([]);
  });
  it("refuses a live key on the test site before anything is sent", async () => {
    vi.stubEnv("SITE_URL", TEST);
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_live_abc");
    const e = await verify().catch((x) => x);
    expect(e).toBeInstanceOf(GatewayError);
    expect(e.beforeSend).toBe(true);
    expect(fetched).toEqual([]);
  });
  it("lets the right key through on each site", async () => {
    vi.stubEnv("SITE_URL", TEST);
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_abc");
    await verify().catch(() => {});
    vi.stubEnv("SITE_URL", LIVE);
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_live_abc");
    await verify().catch(() => {});
    expect(fetched).toHaveLength(2);
  });
});

describe("Stitch's client id at payment time", () => {
  it("refuses a test client on the live site before signing in", async () => {
    vi.stubEnv("SITE_URL", LIVE);
    vi.stubEnv("STITCH_CLIENT_ID", "test-abc");
    vi.stubEnv("STITCH_CLIENT_SECRET", "s");
    const e = await clientToken(["client_paymentrequest"]).catch((x) => x);
    expect(e).toBeInstanceOf(GatewayError);
    expect(e.beforeSend).toBe(true);
    expect(fetched).toEqual([]);
  });
  it("refuses a live client on the test site before signing in", async () => {
    vi.stubEnv("SITE_URL", TEST);
    vi.stubEnv("STITCH_CLIENT_ID", "abc");
    vi.stubEnv("STITCH_CLIENT_SECRET", "s");
    const e = await clientToken(["client_paymentrequest"]).catch((x) => x);
    expect(e).toBeInstanceOf(GatewayError);
    expect(fetched).toEqual([]);
  });
  it("lets the right client through on each site", async () => {
    vi.stubEnv("STITCH_CLIENT_SECRET", "s");
    vi.stubEnv("SITE_URL", TEST);
    vi.stubEnv("STITCH_CLIENT_ID", "test-abc");
    await clientToken(["a"]);
    vi.stubEnv("SITE_URL", LIVE);
    vi.stubEnv("STITCH_CLIENT_ID", "abc");
    await clientToken(["b"]);
    expect(fetched).toHaveLength(2);
  });
});

describe("the rule itself", () => {
  it("only knows what the key shows, and lets a site it can't place through (local development)", () => {
    expect(keyModeProblem("paystack", "sk_test_x", "unknown")).toBeNull();
    expect(keyModeProblem("stitch", "test-x", "unknown")).toBeNull();
    expect(keyModeProblem("paystack", "sk_test_x", "live")).not.toBeNull();
    expect(keyModeProblem("paystack", "sk_live_x", "test")).not.toBeNull();
    expect(keyModeProblem("stitch", "test-x", "live")).not.toBeNull();
    expect(keyModeProblem("stitch", "x", "test")).not.toBeNull();
  });
  it("the Settings page flags Stitch's client id the same way", () => {
    const env = { PAYMENT_GATEWAY: "stitch", STITCH_CLIENT_ID: "test-abc", STITCH_CLIENT_SECRET: "s", STITCH_WEBHOOK_SECRET: "whsec_x" };
    expect(gatewaySettings(env, "live").find((c) => c.name === "STITCH_CLIENT_ID")?.status).toBe("fix");
    expect(gatewaySettings({ ...env, STITCH_CLIENT_ID: "abc" }, "test").find((c) => c.name === "STITCH_CLIENT_ID")?.status).toBe("fix");
    expect(gatewaySettings(env, "test").find((c) => c.name === "STITCH_CLIENT_ID")?.status).toBe("ok");
  });
});
