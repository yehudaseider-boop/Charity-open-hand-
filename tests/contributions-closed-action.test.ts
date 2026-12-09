/**
 * Contributions to Givezy are off for now (Yehuda, 09/12/2026: "We not taking contributions anymore"). The website's
 * give action refuses a gift that still carries one (an old open page or a changed form) before checkout starts,
 * says nothing was charged, and still takes the same gift without it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { platformConfig } from "@/config/platform";

vi.mock("server-only", () => ({}));
const started: number[] = [];
vi.mock("@/lib/donations/checkout", () => ({
  startDonation: async (args: { contributionCents: number }) => {
    started.push(args.contributionCents);
    return { ok: true, redirectUrl: "https://pay.test/x", reference: "r", token: "t" };
  },
}));
vi.mock("@/lib/donations/charity", () => ({ loadDonatableCharity: async () => ({ id: "c1", receiptsAvailable: true, acceptingPayments: true }) }));
vi.mock("@/lib/auth", () => ({ getViewer: async () => null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { url }); } }));

const { submitDonation } = await import("@/app/c/[slug]/donate/actions");

function form() {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ donor_type: "individual", first_name: "Dana", last_name: "Dube", email: "dana@example.com", agreement: "on", age_confirmed: "on", popia_consent: "on" })) fd.set(k, v);
  return fd;
}
afterEach(() => {
  started.length = 0;
});

describe("the give action while contributions are off", () => {
  it("the shipped setting is off", () => {
    expect(platformConfig.contributionsOpen).toBe(false);
  });

  it("refuses a contribution before checkout starts, and says nothing was charged", async () => {
    const r = await submitDonation("meals", 25_000, 1_000, false, 26_000, false, undefined, { ok: false }, form());
    expect(r).toMatchObject({ ok: false, failedToStart: true, message: expect.stringMatching(/isn't taking contributions at the moment, so nothing was charged/) });
    expect(started).toHaveLength(0);
  });

  it("the same gift without a contribution goes through", async () => {
    await expect(submitDonation("meals", 25_000, 0, false, 25_000, false, undefined, { ok: false }, form())).resolves.toEqual({ ok: true, redirectUrl: "https://pay.test/x" });
    expect(started).toEqual([0]);
  });
});
