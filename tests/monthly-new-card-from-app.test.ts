/**
 * "Update my card" opened from the phone app (Yehuda, 04/12/2026: "Yes only to cover processing fees. And on the
 * website we'll offer a tip."): the payment the app starts carries no contribution to Givezy, only the gift and the
 * card charge cover. The monthly donation's own contribution is unchanged, and the page says what later months
 * collect. Opened from the email or the website, the payment is as the monthly donation was set up. The database,
 * the charity, the payment provider and the card charge are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");

const RID = "6f52c335-dd9e-4ee2-8843-7eee93fceb76";
const FIRST = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-11-20T08:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const monthly = {
  id: RID,
  status: "active",
  amount_cents: 20_000,
  contribution_cents: 1_000,
  covers_card_charge: true,
  card_last4: "4081",
  charge_day: 15,
  last_paid_period: "2026-10",
  attempt_period: "2026-11",
  failed_attempts: 1,
  last_attempt_at: daysAgo(4),
  ended_reason: null,
  first_donation_id: FIRST,
  gateway: "test",
  charities: { slug: "a-charity", name_en: "A Charity" },
};

// A made-up card charge for the test: 3% of what it is worked out on (the gift, plus any contribution). Never a real rate.
vi.mock("@/lib/donations/card-charge", () => ({
  monthlyCardCharge: (amount: number, contribution: number, covers: boolean) => (covers ? Math.round((amount + contribution) * 0.03) : 0),
}));

let gifts: Record<string, unknown>[];
let checkouts: { totalCents: number; lines: { charityCents: number; contributionCents: number }; returnUrl: string }[];
let stored: { amountCents: number; contributionCents: number; cardChargeCents: number; totalCents: number }[];
let monthlyUpdates: Record<string, unknown>[];
/** A new-card page opened a few minutes ago and not paid yet, with what its gift charges. */
let held: { donation_id: string; checkout_url: string; created_at: string; donations: { status: string; total_charged_cents: number; contribution_cents: number } } | null;
let closedGifts: { patch: Record<string, unknown>; id: unknown }[];
/** The payment provider fails to open the new page. */
let checkoutFails = false;

vi.mock("@/lib/gateway", () => ({
  getGateway: () => ({
    name: "test",
    createCheckout: async (c: (typeof checkouts)[number]) => {
      if (checkoutFails) throw new Error("the payment provider didn't answer");
      checkouts.push(c);
      return { redirectUrl: "https://pay.test/page" };
    },
  }),
}));
vi.mock("@/lib/donations/charity", () => ({ loadDonatableCharity: async () => ({ acceptingPayments: true, splitAccountRef: null }) }));
vi.mock("@/lib/donations/monthly-store", () => ({
  createMonthlyGift: async (_r: string, _id: string, money: (typeof stored)[number]) => {
    stored.push(money);
  },
}));
/** What the payment provider says about the held page's gift when asked. */
let heldOutcome: "pending" | "paid" | "failed" | "review" | "reversed" | "not_found";
const asked: string[] = [];
vi.mock("@/lib/donations/confirm", () => ({
  confirmPayment: async (reference: string) => (asked.push(reference), heldOutcome),
}));
vi.mock("@/lib/donations/confirmation-access", () => ({ issueConfirmationToken: async () => "token" }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const tests: ((r: Record<string, unknown>) => boolean)[] = [];
      const rows = (): Record<string, unknown>[] =>
        table === "donations" ? gifts : table === "recurring_donations" ? [monthly] : table === "donation_checkout_details" ? [{ donation_id: FIRST, email: "sarah@example.co.za" }] : [];
      const found = () => rows().filter((r) => tests.every((t) => t(r)));
      let askedForPage = false;
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === undefined || r[c] === v), q),
        neq: () => q,
        is: () => q,
        // Only openPage asks for a kept address (`checkout_url` not null).
        not: () => ((askedForPage = true), q),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
        gte: () => q,
        order: () => q,
        insert: async () => ({ error: null }),
        update: (patch: Record<string, unknown>) => {
          if (table === "recurring_donations") monthlyUpdates.push(patch);
          if (table === "donations") {
            const done = { patch, id: undefined as unknown };
            closedGifts.push(done);
            const eq = q.eq;
            q.eq = (c: string, v: unknown) => {
              if (c === "id") {
                done.id = v;
                if (held && held.donation_id === v && patch.status) held.donations.status = String(patch.status);
              }
              return eq(c, v);
            };
          }
          return q;
        },
        // openPage: the held page, while its gift is still unpaid.
        limit: async () => ({ data: table === "monthly_card_updates" ? (askedForPage && held && held.donations.status === "pending" ? [held] : []) : found(), error: null }),
        // The card update this payment just recorded (read back to see whether another page was opened first).
        maybeSingle: async () => ({ data: table === "monthly_card_updates" ? { created_at: NOW.toISOString() } : (found()[0] ?? null), error: null }),
        // anotherPageOpenBefore: the held page counts as another open page while its gift is pending.
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: table === "monthly_card_updates" ? (held && held.donations.status === "pending" ? [{ donation_id: held.donation_id, created_at: held.created_at }] : []) : found(), error: null }),
      };
      return q;
    },
  }),
}));

const { loadNewCardOffer, startNewCardPayment } = await import("@/lib/donations/new-card");

beforeEach(() => {
  gifts = [{ id: FIRST, recurring_id: RID, status: "paid", created_at: daysAgo(60) }];
  checkouts = [];
  stored = [];
  monthlyUpdates = [];
  held = null;
  closedGifts = [];
  heldOutcome = "pending";
  checkoutFails = false;
  asked.length = 0;
});

describe("Update my card from the phone app", () => {
  it("pays the gift and the card charge cover only: no contribution to Givezy", async () => {
    const offer = await loadNewCardOffer(RID, NOW, { fromApp: true });
    // 3% of R200 is R6; the R10 contribution is left out of this payment, and out of the card charge it adds.
    expect(offer).toMatchObject({ ok: true, amountCents: 20_000, contributionCents: 0, cardChargeCents: 600, totalCents: 20_600 });
  });

  it("still says what later months collect, as the monthly donation is set up (its own contribution unchanged)", async () => {
    const offer = await loadNewCardOffer(RID, NOW, { fromApp: true });
    // R200 + R10 + 3% of R210 (R6.30).
    expect(offer).toMatchObject({ ok: true, monthlyTotalCents: 21_630 });
  });

  it("starts a payment of that total, with nothing for Givezy's account, and changes nothing on the monthly donation", async () => {
    const r = await startNewCardPayment(RID, NOW, { fromApp: true });
    expect(r).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
    expect(stored).toEqual([{ amountCents: 20_000, contributionCents: 0, cardChargeCents: 600, totalCents: 20_600 }]);
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]).toMatchObject({ totalCents: 20_600, lines: { charityCents: 20_600, contributionCents: 0 } });
    expect(checkouts[0].returnUrl).toMatch(/&from=app$/);
    // Starting the payment never rewrites the monthly donation (its amount or contribution).
    expect(monthlyUpdates).toEqual([]);
  });
});

describe("Update my card from the email or the website", () => {
  it("pays as the monthly donation was set up, contribution included", async () => {
    const offer = await loadNewCardOffer(RID, NOW);
    expect(offer).toMatchObject({ ok: true, contributionCents: 1_000, cardChargeCents: 630, totalCents: 21_630, monthlyTotalCents: 21_630 });
    const r = await startNewCardPayment(RID, NOW);
    expect(r).toMatchObject({ ok: true });
    expect(checkouts[0]).toMatchObject({ totalCents: 21_630, lines: { charityCents: 20_630, contributionCents: 1_000 } });
    expect(checkouts[0].returnUrl).not.toMatch(/from=app/);
  });
});

describe("a page already open for a different amount (review 04/12/2026)", () => {
  const page = (total: number, contribution: number) => ({ donation_id: "held-gift", checkout_url: "https://pay.test/earlier", created_at: new Date(NOW.getTime() - 60_000).toISOString(), donations: { status: "pending", total_charged_cents: total, contribution_cents: contribution } });

  it("website first, then the app: the app never lands on the page that pays Givezy", async () => {
    held = page(21_630, 1_000);
    const r = await startNewCardPayment(RID, NOW, { fromApp: true });
    expect(r).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]).toMatchObject({ totalCents: 20_600, lines: { charityCents: 20_600, contributionCents: 0 } });
    expect(checkouts[0].returnUrl).toMatch(/&from=app$/);
    // The earlier page's gift is closed as an unpaid checkout: nothing was charged on it.
    expect(closedGifts).toEqual([{ id: "held-gift", patch: { status: "failed", failed_at: expect.any(String) } }]);
  });

  it("the app first, then the website: the website pays what its page showed, contribution included", async () => {
    held = page(20_600, 0);
    const r = await startNewCardPayment(RID, NOW);
    expect(r).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
    expect(checkouts[0]).toMatchObject({ totalCents: 21_630, lines: { charityCents: 20_630, contributionCents: 1_000 } });
    expect(checkouts[0].returnUrl).not.toMatch(/from=app/);
    expect(closedGifts.map((c) => c.id)).toEqual(["held-gift"]);
  });

  it("the same amounts still go back to the same page: one page, one payment", async () => {
    held = page(20_600, 0);
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: true, redirectUrl: "https://pay.test/earlier" });
    held = page(21_630, 1_000);
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: true, redirectUrl: "https://pay.test/earlier" });
    expect(checkouts).toHaveLength(0);
    expect(closedGifts).toEqual([]);
  });

  it("the same total with a different split is not reused (a card charge change inside the half hour)", async () => {
    held = page(20_600, 1_000);
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
    expect(closedGifts).toEqual([{ id: "held-gift", patch: { status: "failed", failed_at: expect.any(String) } }]);
  });

  it("the earlier page was paid in the meantime: no second page, and nothing is closed", async () => {
    held = page(21_630, 1_000);
    heldOutcome = "paid";
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: false, reason: "not_needed" });
    expect(asked).toEqual(["held-gift"]);
    expect(checkouts).toHaveLength(0);
    expect(stored).toHaveLength(0);
    expect(closedGifts).toEqual([]);
  });

  for (const was of ["review", "reversed"] as const) {
    it(`the earlier page is ${was === "review" ? "held for a person" : "paid and reversed"}: no second page, nothing closed (review 04/12/2026)`, async () => {
      held = page(21_630, 1_000);
      heldOutcome = was;
      expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: false, reason: "held" });
      expect(checkouts).toHaveLength(0);
      expect(stored).toHaveLength(0);
      expect(closedGifts).toEqual([]);
    });
  }

  for (const was of ["failed", "not_found"] as const) {
    it(`the earlier page answered ${was}: a new page is opened`, async () => {
      held = page(21_630, 1_000);
      heldOutcome = was;
      expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
    });
  }

  it("the page being replaced is not 'another page opened first' (review 04/12/2026: a fast second open answered busy)", async () => {
    // The held page was opened a minute ago and is still pending while the new one is recorded.
    held = page(21_630, 1_000);
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
  });

  it("the new page failing to open leaves the earlier gift pending, so the monthly job still leaves the old card alone", async () => {
    held = page(21_630, 1_000);
    checkoutFails = true;
    await expect(startNewCardPayment(RID, NOW, { fromApp: true })).rejects.toThrow();
    expect(held.donations.status).toBe("pending");
    // Only this call's own new gift is closed.
    expect(closedGifts.map((c) => c.id)).not.toContain("held-gift");
  });

  it("the provider is asked about the earlier page before it is closed", async () => {
    held = page(21_630, 1_000);
    await startNewCardPayment(RID, NOW, { fromApp: true });
    expect(asked).toEqual(["held-gift"]);
  });
});
