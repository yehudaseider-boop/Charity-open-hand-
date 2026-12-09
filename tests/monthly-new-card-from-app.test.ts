/**
 * "Update my card" opened from the phone app (Yehuda, 04/12/2026: "Yes only to cover processing fees. And on the
 * website we'll offer a tip."): the payment the app starts carries no contribution to Givezy, only the gift and the
 * card charge cover. The monthly donation's own contribution is unchanged, and the page says what later months
 * collect. Opened from the email or the website, the payment is as the monthly donation was set up. The database,
 * the charity, the payment provider and the card charge are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  charities: { id: "charity-a", slug: "a-charity", name_en: "A Charity" },
};

// A made-up card charge for the test: 3% of what it is worked out on (the gift, plus any contribution). Never a real rate.
// `rates.giftOnly`: the charge is worked out on the gift alone (each side pays its own share, `coverGiftOnly`).
// `rates.none`: no rates known today (none set, or another gateway's).
const rates = vi.hoisted(() => ({ giftOnly: false, none: false }));
vi.mock("@/lib/donations/card-charge", () => ({
  cardChargeRates: () => (rates.none ? null : { percentPpm: 30_000, fixedCents: 0, vatOnTopPpm: 0, ...(rates.giftOnly ? { coverGiftOnly: true } : {}) }),
  monthlyCardCharge: (amount: number, contribution: number, covers: boolean) => (covers ? Math.round((rates.giftOnly ? amount : amount + contribution) * 0.03) : 0),
}));

let gifts: Record<string, unknown>[];
let checkouts: { totalCents: number; lines: { charityCents: number; contributionCents: number }; returnUrl: string }[];
let stored: { amountCents: number; contributionCents: number; cardChargeCents: number; totalCents: number }[];
let monthlyUpdates: Record<string, unknown>[];
/** A new-card page opened earlier and not paid yet, with what its gift charges. */
let held: { donation_id: string; checkout_url: string | null; created_at: string; donations: { status: string; total_charged_cents: number; contribution_cents: number } } | null;
let closedGifts: { patch: Record<string, unknown>; id: unknown }[];
/** The payment provider fails to open the new page. */
let checkoutFails = false;
/** How long the provider's pages can be paid (Stitch's two hours), or undefined: a gateway that sets no expiry. */
let pageMinutes: number | undefined;
/** Keeping the new page's address fails. */
let keepFails = false;

vi.mock("@/lib/gateway", () => ({
  getGateway: () => ({
    name: "test",
    paymentPageMinutes: pageMinutes,
    createCheckout: async (c: (typeof checkouts)[number]) => {
      if (checkoutFails) throw new Error("the payment provider didn't answer");
      checkouts.push(c);
      return { redirectUrl: "https://pay.test/page" };
    },
  }),
}));
const charityLookups: string[] = [];
vi.mock("@/lib/donations/charity", () => ({
  loadDonatableCharity: async () => {
    throw new Error("a monthly donation's charity is never looked up by its web address");
  },
  loadDonatableCharityById: async (id: string) => {
    charityLookups.push(id);
    return id === "charity-a" ? { acceptingPayments: true, splitAccountRef: null } : null;
  },
}));
vi.mock("@/lib/donations/monthly-store", () => ({
  createMonthlyGift: async (_r: string, _id: string, money: (typeof stored)[number]) => {
    stored.push(money);
    return { cutCents: 0 };
  },
}));
/** What the payment provider says about the held page's gift when asked. */
let heldOutcome: "pending" | "paid" | "failed" | "review" | "reversed" | "not_found" | "throws";
const asked: string[] = [];
vi.mock("@/lib/donations/confirm", () => ({
  confirmPayment: async (reference: string) => {
    asked.push(reference);
    if (heldOutcome === "throws") throw new Error("the payment provider has no try on this page yet");
    return heldOutcome;
  },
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
          if (table === "monthly_card_updates") return { eq: async () => ({ error: keepFails ? { message: "the database is down" } : null }) };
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
        // payablePages: the held page, while its gift is not paid (pending, or marked failed on our side only).
        limit: async () => ({ data: table === "monthly_card_updates" ? (askedForPage && held && ["pending", "failed"].includes(held.donations.status) ? [held] : []) : found(), error: null }),
        // The card update this payment just recorded (read back to see whether another page was opened first).
        maybeSingle: async () => ({ data: table === "monthly_card_updates" ? { created_at: NOW.toISOString() } : (found()[0] ?? null), error: null }),
        // anotherPageOpenBefore: the held page counts as another open page while its gift is pending and it was opened in
        // the last two minutes (the query's own time limit).
        then: (resolve: (v: unknown) => void) =>
          resolve({
            data:
              table === "monthly_card_updates"
                ? held && held.donations.status === "pending" && new Date(held.created_at).getTime() >= NOW.getTime() - 2 * 60_000
                  ? [{ donation_id: held.donation_id, created_at: held.created_at }]
                  : []
                : found(),
            error: null,
          }),
      };
      return q;
    },
  }),
}));

const { loadNewCardOffer, offerMessage, openNewCardPage, startNewCardPayment } = await import("@/lib/donations/new-card");

beforeEach(() => {
  gifts = [{ id: FIRST, recurring_id: RID, status: "paid", created_at: daysAgo(60) }];
  checkouts = [];
  stored = [];
  monthlyUpdates = [];
  held = null;
  closedGifts = [];
  heldOutcome = "pending";
  checkoutFails = false;
  keepFails = false;
  pageMinutes = 120;
  asked.length = 0;
  charityLookups.length = 0;
  monthly.charities = { id: "charity-a", slug: "a-charity", name_en: "A Charity" };
});

describe("the charity is found by its id, never its web address (08/12/2026)", () => {
  it("looks up the monthly donation's own charity by id before offering or opening a payment page", async () => {
    expect(await startNewCardPayment(RID, NOW)).toMatchObject({ ok: true });
    expect(charityLookups.length).toBeGreaterThan(0);
    expect(new Set(charityLookups)).toEqual(new Set(["charity-a"]));
  });

  it("a web address now used by another charity changes nothing: no page opens for a charity that is not the donor's", async () => {
    // The same web address, but the monthly donation belongs to a different (closed) charity.
    monthly.charities = { id: "charity-b", slug: "a-charity", name_en: "A Charity" };
    expect(await loadNewCardOffer(RID, NOW)).toEqual({ ok: false, reason: "charity_closed" });
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: false, reason: "charity_closed" });
    expect(checkouts).toEqual([]);
  });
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

describe("Update my card after the card-charge rates changed (07/12/2026)", () => {
  // Agreed when the rates were higher: R7 on R200 + R10. Today's made-up rate (3%) gives R6.30.
  beforeEach(() => void Object.assign(monthly, { card_charge_cents: 700 }));
  afterEach(() => void delete (monthly as Record<string, unknown>).card_charge_cents);

  it("charges the saved card charge, not today's, and says later months collect the agreed amount", async () => {
    const offer = await loadNewCardOffer(RID, NOW);
    expect(offer).toMatchObject({ ok: true, contributionCents: 1_000, cardChargeCents: 700, totalCents: 21_700, monthlyTotalCents: 21_700 });
    expect(await startNewCardPayment(RID, NOW)).toMatchObject({ ok: true });
    expect(stored).toEqual([{ amountCents: 20_000, contributionCents: 1_000, cardChargeCents: 700, totalCents: 21_700 }]);
    expect(checkouts[0]).toMatchObject({ totalCents: 21_700, lines: { charityCents: 20_700, contributionCents: 1_000 } });
    expect(monthlyUpdates).toEqual([]);
  });

  it("from the app (no contribution on this payment): this payment's charge is worked out on what it holds; later months stay as agreed", async () => {
    const offer = await loadNewCardOffer(RID, NOW, { fromApp: true });
    expect(offer).toMatchObject({ ok: true, contributionCents: 0, cardChargeCents: 600, totalCents: 20_600, monthlyTotalCents: 21_700 });
  });

  it("from the app, when the charge is on the gift alone: leaving out the contribution doesn't change it, so the agreed charge is paid", async () => {
    rates.giftOnly = true;
    try {
      const offer = await loadNewCardOffer(RID, NOW, { fromApp: true });
      // Agreed R7; today's rate on the gift alone would give R6, but this payment is the one they agreed to.
      expect(offer).toMatchObject({ ok: true, contributionCents: 0, cardChargeCents: 700, totalCents: 20_700, monthlyTotalCents: 21_700 });
      expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toMatchObject({ ok: true });
      expect(stored).toEqual([{ amountCents: 20_000, contributionCents: 0, cardChargeCents: 700, totalCents: 20_700 }]);
    } finally {
      rates.giftOnly = false;
    }
  });

  it("from the app with no rates known today: the agreed charge, never none (review 07/12/2026)", async () => {
    rates.none = true;
    try {
      const offer = await loadNewCardOffer(RID, NOW, { fromApp: true });
      expect(offer).toMatchObject({ ok: true, contributionCents: 0, cardChargeCents: 700, totalCents: 20_700, monthlyTotalCents: 21_700 });
    } finally {
      rates.none = false;
    }
  });

  it("from the app when today's rates are higher than agreed: never more than the agreed charge", async () => {
    // Agreed R5 when the rates were lower; today's made-up 3% on the gift alone is R6.
    Object.assign(monthly, { card_charge_cents: 500 });
    const offer = await loadNewCardOffer(RID, NOW, { fromApp: true });
    expect(offer).toMatchObject({ ok: true, contributionCents: 0, cardChargeCents: 500, totalCents: 20_500, monthlyTotalCents: 21_500 });
  });
});

describe("a page already open: one payable page at a time (code review 07/12/2026)", () => {
  const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
  const page = (total: number, contribution: number, opened = minutesAgo(1), status = "pending") => ({
    donation_id: "held-gift",
    checkout_url: "https://pay.test/earlier",
    created_at: opened,
    donations: { status, total_charged_cents: total, contribution_cents: contribution },
  });
  const nothingOpened = () => {
    expect(checkouts).toHaveLength(0);
    expect(stored).toHaveLength(0);
    // The earlier page is never closed on our side only: it stays as it is at the provider and here.
    expect(closedGifts).toEqual([]);
  };

  it("website first, then the app: no second page while the first can still be paid, and until when", async () => {
    held = page(21_630, 1_000);
    const r = await startNewCardPayment(RID, NOW, { fromApp: true });
    // Opened 07:59 UTC; two hours plus five minutes' margin: 10:04 UTC (12:04 in Johannesburg).
    expect(r).toEqual({ ok: false, reason: "page_open", until: new Date("2026-11-20T10:04:00Z") });
    nothingOpened();
    expect(held.donations.status).toBe("pending");
    // The provider was asked first (it may have been paid a moment ago).
    expect(asked).toEqual(["held-gift"]);
  });

  it("the app first, then the website: the same", async () => {
    held = page(20_600, 0);
    expect(await startNewCardPayment(RID, NOW)).toMatchObject({ ok: false, reason: "page_open" });
    nothingOpened();
  });

  it("the same total with a different split is not reused, and no second page either", async () => {
    held = page(20_600, 1_000);
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toMatchObject({ ok: false, reason: "page_open" });
    nothingOpened();
  });

  it("the same amounts still go back to the same page: one page, one payment", async () => {
    held = page(20_600, 0);
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: true, redirectUrl: "https://pay.test/earlier" });
    held = page(21_630, 1_000);
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: true, redirectUrl: "https://pay.test/earlier" });
    // An hour and a half in, a two-hour page still has time to pay on it.
    held = page(21_630, 1_000, minutesAgo(100));
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: true, redirectUrl: "https://pay.test/earlier" });
    expect(asked).toEqual([]);
    nothingOpened();
  });

  it("the same amounts on a page about to expire: not reused, and no second page until it has", async () => {
    held = page(21_630, 1_000, minutesAgo(110));
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: false, reason: "page_open", until: new Date("2026-11-20T08:15:00Z") });
    nothingOpened();
  });

  it("a page we marked failed (a declined card on it) can still be paid with another card: it blocks too, or is reused", async () => {
    held = page(21_630, 1_000, minutesAgo(5), "failed");
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toMatchObject({ ok: false, reason: "page_open" });
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: true, redirectUrl: "https://pay.test/earlier" });
    nothingOpened();
  });

  it("the earlier page was paid in the meantime: no second page", async () => {
    held = page(21_630, 1_000);
    heldOutcome = "paid";
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: false, reason: "not_needed" });
    expect(asked).toEqual(["held-gift"]);
    nothingOpened();
  });

  for (const was of ["review", "reversed"] as const) {
    it(`the earlier page is ${was === "review" ? "held for a person" : "paid and reversed"}: no second page (review 04/12/2026)`, async () => {
      held = page(21_630, 1_000);
      heldOutcome = was;
      expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: false, reason: "held" });
      nothingOpened();
    });
  }

  for (const was of ["failed", "not_found", "throws"] as const) {
    it(`the provider answers ${was === "throws" ? "nothing usable" : was} about the earlier page: it can still be paid, so no second page`, async () => {
      held = page(21_630, 1_000);
      heldOutcome = was;
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toMatchObject({ ok: false, reason: "page_open" });
      nothingOpened();
    });
  }

  it("once the earlier page has expired, a new page is opened", async () => {
    held = page(21_630, 1_000, minutesAgo(126));
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
    expect(checkouts).toHaveLength(1);
    expect(asked).toEqual([]);
  });

  it("a gateway whose pages have no expiry: the page is taken as payable for the same 48 hours the monthly job holds it", async () => {
    pageMinutes = undefined;
    held = page(21_630, 1_000, minutesAgo(180));
    // A different amount (from the app, no contribution): no second page, and until when.
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: false, reason: "page_open", until: new Date("2026-11-22T05:00:00Z") });
    nothingOpened();
    held = page(21_630, 1_000, minutesAgo(49 * 60));
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
  });

  it("a gateway whose pages have no expiry: the same amounts go back to that page for as long as it counts as payable, not only half an hour (review 07/12/2026)", async () => {
    pageMinutes = undefined;
    // The card was declined on the page (or the tab closed) and the donor comes back 40 minutes later: back to it.
    for (const opened of [20, 40, 180, 47 * 60]) {
      for (const status of ["pending", "failed"]) {
        held = page(21_630, 1_000, minutesAgo(opened), status);
        expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: true, redirectUrl: "https://pay.test/earlier" });
      }
    }
    nothingOpened();
    expect(asked).toEqual([]);
    // In its last 20 minutes it is no longer handed out (the monthly job holds the old card until 48 hours, so a donor
    // sent there always has time to pay before the hold ends), and no second page either until it has expired.
    held = page(21_630, 1_000, minutesAgo(47 * 60 + 45), "failed");
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: false, reason: "page_open", until: new Date("2026-11-20T08:15:00Z") });
    expect(checkouts).toHaveLength(0);
    // Once it no longer counts as payable (48 hours), a new page.
    held = page(21_630, 1_000, minutesAgo(48 * 60 + 2), "failed");
    expect(await startNewCardPayment(RID, NOW)).toEqual({ ok: true, redirectUrl: "https://pay.test/page" });
  });

  it("finds the page already open again, so the donor can finish on it: its address, what it charges and until when", async () => {
    pageMinutes = undefined;
    held = page(21_630, 1_000, minutesAgo(40), "failed");
    expect(await openNewCardPage(RID, NOW)).toEqual({ url: "https://pay.test/earlier", totalCents: 21_630, contributionCents: 1_000, until: new Date("2026-11-22T07:20:00Z") });
    pageMinutes = 120;
    expect(await openNewCardPage(RID, NOW)).toEqual({ url: "https://pay.test/earlier", totalCents: 21_630, contributionCents: 1_000, until: new Date("2026-11-20T09:25:00Z") });
    // In its last 20 minutes (and the five-minute margin after Stitch's two hours) its address is no longer offered.
    held = page(21_630, 1_000, minutesAgo(110));
    expect(await openNewCardPage(RID, NOW)).toEqual({ url: null, totalCents: 21_630, contributionCents: 1_000, until: new Date("2026-11-20T08:15:00Z") });
    held = page(21_630, 1_000, minutesAgo(122));
    expect(await openNewCardPage(RID, NOW)).toMatchObject({ url: null });
    pageMinutes = undefined;
    held = page(21_630, 1_000, minutesAgo(47 * 60 + 45));
    expect(await openNewCardPage(RID, NOW)).toMatchObject({ url: null, until: new Date("2026-11-20T08:15:00Z") });
    pageMinutes = 120;
    held = page(21_630, 1_000, minutesAgo(130));
    expect(await openNewCardPage(RID, NOW)).toBeNull();
    held = null;
    expect(await openNewCardPage(RID, NOW)).toBeNull();
  });

  it("a page opened at this very moment whose address isn't kept yet (a second tab): the later one gives way", async () => {
    held = { ...page(21_630, 1_000, new Date(NOW.getTime() - 30_000).toISOString()), checkout_url: null };
    expect(await startNewCardPayment(RID, NOW, { fromApp: true })).toEqual({ ok: false, reason: "busy" });
    expect(checkouts).toHaveLength(0);
  });

  it("a new page whose address can't be kept is never handed out: its gift is closed (nothing charged)", async () => {
    keepFails = true;
    await expect(startNewCardPayment(RID, NOW, { fromApp: true })).rejects.toThrow(/keep the payment page/);
    expect(stored).toHaveLength(1);
    expect(closedGifts).toEqual([{ id: expect.any(String), patch: { status: "failed", failed_at: expect.any(String) } }]);
  });

  it("tells the donor plainly: what happened, nothing more charged, what to do now, at what time in Johannesburg, and how to reach a person", async () => {
    const msg = offerMessage("page_open", new Date("2026-11-20T10:04:00Z"), NOW);
    expect(msg).toMatch(/already have a payment page open/);
    expect(msg).toMatch(/Nothing more was charged/);
    expect(msg).toMatch(/Finish paying on the page you opened, or try again after 12:04\. If you can't find it, contact us and a person will help\.$/);
    expect(offerMessage("page_open", new Date("2026-11-22T05:00:00Z"), NOW)).toMatch(/try again after 07:00 on 22\/11\/2026\./);
    expect(offerMessage("page_open", new Date("2026-11-20T07:00:00Z"), NOW)).toMatch(/try again now\./);
    expect(offerMessage("page_open", null, NOW)).toMatch(/try again later\./);
    expect(msg).not.toMatch(/!/);
  });

  it("with the page found again: says what it charges and points to the button that opens it (review 07/12/2026)", async () => {
    const msg = offerMessage("page_open", new Date("2026-11-22T05:00:00Z"), NOW, { totalCents: 21_630 });
    expect(msg).toBe(
      "You already have a payment page open for this monthly donation, for R216.30, from the website or the app, and it can still be paid. To make sure this month is never paid twice, we can't open a second one until it closes. Nothing more was charged. Finish paying on that page with the button below, or try again after 07:00 on 22/11/2026. If it won't open, contact us and a person will help.",
    );
    // An amount that can't be read is left out rather than shown wrong.
    expect(offerMessage("page_open", null, NOW, { totalCents: Number.NaN })).toMatch(/^You already have a payment page open for this monthly donation from the website or the app,/);
    expect(msg).not.toMatch(/!/);
  });
});
