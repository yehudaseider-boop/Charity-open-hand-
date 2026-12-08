/**
 * The monthly job leaves the old card alone while a new-card page can still be paid, also after a card was declined on
 * that page (review 07/12/2026). Before, a declined page (its gift marked failed) freed the old card at once: the job
 * could collect the month with it, and the donor could then pay on the page still open, so the month was collected
 * twice. The hold uses the same rule as the check that stops a second page (pagePayableUntil). The database and the
 * payment provider are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");

const RID = "6f52c335-dd9e-4ee2-8843-7eee93fceb76";
const NOW = new Date("2026-11-20T08:00:00Z");

type Update = { created_at: string; checkout_url: string | null; donations: { status: string } };
let updates: Update[];
/** How long the provider's pages can be paid (Stitch's two hours), or undefined: a gateway that sets no expiry. */
let pageMinutes: number | undefined;

vi.mock("@/lib/gateway", () => ({ getGateway: () => ({ name: "test", paymentPageMinutes: pageMinutes }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      let statuses: string[] = [];
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        in: (_c: string, v: string[]) => ((statuses = v), q),
        then: (resolve: (v: unknown) => void) => resolve({ data: updates.filter((u) => statuses.includes(u.donations.status)), error: null }),
      };
      return q;
    },
  }),
}));

const { newCardPendingFor } = await import("@/lib/donations/new-card");
const { runMonthlyCharges } = await import("@/lib/donations/monthly-job");
import type { DueMonthly, MonthlyDeps } from "@/lib/donations/monthly-job";

const minutesAgo = (m: number, from = NOW) => new Date(from.getTime() - m * 60_000).toISOString();
const page = (opened: string, status: string, url: string | null = "https://pay.test/page"): Update => ({ created_at: opened, checkout_url: url, donations: { status } });

/** The monthly job at `now`, with the real hold: which references it charged. */
async function runJob(now: Date): Promise<string[]> {
  const r: DueMonthly = {
    id: RID, charityId: "charity-meals", charityName: "Meals Fund", amountCents: 18_000, contributionCents: 0, chargeDay: 15, authorizationCode: "AUTH_x",
    email: "d@example.co.za", cardLast4: "4081", lastPaidPeriod: "2026-10", attemptPeriod: "2026-11", failedAttempts: 1, nextChargeAt: new Date(now.getTime() - 3_600_000),
  };
  const charged: string[] = [];
  const deps: MonthlyDeps = {
    now,
    store: {
      due: async () => ({ rows: [r], unreadable: [] }),
      claim: async () => true,
      attemptStatus: async () => null,
      stillActive: async () => true,
      createAttempt: async () => {},
      reschedule: async () => {},
      recordPaid: async () => {},
      recordFailure: async () => {},
      failAttempt: async () => {},
      newCardPending: (id, at) => newCardPendingFor(id, at),
    },
    charge: async ({ reference }) => void charged.push(reference),
    confirm: async () => "paid",
    charityState: async () => ({ accepting: true }),
    isNotFound: () => false,
    isDeclined: () => false,
    notifyFailed: async () => {},
  };
  await runMonthlyCharges(deps);
  return charged;
}

beforeEach(() => {
  updates = [];
  pageMinutes = undefined;
});

describe("the old card and a new-card page with a declined card on it", () => {
  it("a gateway with no page expiry: the old card is not charged while the declined page still counts as payable, and is once it has expired", async () => {
    updates = [page(minutesAgo(40), "failed")];
    expect(await newCardPendingFor(RID, NOW)).toBe(true);
    expect(await runJob(NOW)).toEqual([]);
    // 47 hours on: still payable, still held.
    const later = new Date(NOW.getTime() + 47 * 3_600_000);
    expect(await runJob(later)).toEqual([]);
    // Past 48 hours: the page can't be paid any more, so the old card is tried once.
    const expired = new Date(NOW.getTime() + 48 * 3_600_000);
    expect(await newCardPendingFor(RID, expired)).toBe(false);
    expect(await runJob(expired)).toHaveLength(1);
  });

  it("a page handed out in its last minutes can't be paid after the old card was charged (review 07/12/2026)", async () => {
    // Declined Monday 10:00. The donor is sent back to it only until 20 minutes before the hold ends (Wednesday 09:40);
    // the hold lasts until Wednesday 10:00, so a donor sent there at 09:39 has 21 minutes to pay while the old card waits.
    const { pageReusableUntil, pagePayableUntil } = await import("@/lib/donations/new-card");
    const opened = new Date("2026-11-16T08:00:00Z");
    updates = [page(opened.toISOString(), "failed")];
    expect(pageReusableUntil(opened, undefined)).toEqual(new Date("2026-11-18T07:40:00Z"));
    expect(pagePayableUntil(opened, undefined)).toEqual(new Date("2026-11-18T08:00:00Z"));
    expect(await runJob(new Date("2026-11-18T07:55:00Z"))).toEqual([]);
    expect(await runJob(new Date("2026-11-18T07:59:59Z"))).toEqual([]);
    expect(await runJob(new Date("2026-11-18T08:00:00Z"))).toHaveLength(1);
    // Stitch: handed out until 1:45 after opening, held until 2:05.
    expect(pageReusableUntil(opened, 120)).toEqual(new Date("2026-11-16T09:45:00Z"));
    expect(pagePayableUntil(opened, 120)).toEqual(new Date("2026-11-16T10:05:00Z"));
  });

  it("pending and failed holds end at the same moment, rounded up to the minute like the time the donor is shown", async () => {
    const opened = new Date("2026-11-18T07:59:30Z");
    for (const status of ["pending", "failed"]) {
      updates = [page(opened.toISOString(), status)];
      // 48 hours on is 07:59:30; the hold runs to 08:00, the time the donor is told.
      expect(await newCardPendingFor(RID, new Date("2026-11-20T07:59:45Z"))).toBe(true);
      expect(await newCardPendingFor(RID, new Date("2026-11-20T08:00:00Z"))).toBe(false);
    }
  });

  it("a gateway whose pages last two hours: held for those two hours and the margin, then charged", async () => {
    pageMinutes = 120;
    updates = [page(minutesAgo(60), "failed")];
    expect(await runJob(NOW)).toEqual([]);
    // Opened 07:00; payable until 09:05 (two hours plus five minutes' margin).
    expect(await newCardPendingFor(RID, new Date("2026-11-20T09:04:00Z"))).toBe(true);
    expect(await newCardPendingFor(RID, new Date("2026-11-20T09:05:00Z"))).toBe(false);
    expect(await runJob(new Date("2026-11-20T09:05:00Z"))).toHaveLength(1);
  });

  it("a failed page the donor was never given (the provider didn't open it, or it gave way to another tab) holds nothing", async () => {
    updates = [page(minutesAgo(5), "failed", null)];
    expect(await newCardPendingFor(RID, NOW)).toBe(false);
    expect(await runJob(NOW)).toHaveLength(1);
  });

  it("as before: a pending page holds for 48 hours, a paid one whose card isn't kept yet holds at any age", async () => {
    updates = [page(minutesAgo(47 * 60), "pending")];
    expect(await newCardPendingFor(RID, NOW)).toBe(true);
    updates = [page(minutesAgo(49 * 60), "pending")];
    expect(await newCardPendingFor(RID, NOW)).toBe(false);
    updates = [page(minutesAgo(90 * 24 * 60), "paid")];
    expect(await newCardPendingFor(RID, NOW)).toBe(true);
    updates = [];
    expect(await newCardPendingFor(RID, NOW)).toBe(false);
  });
});
