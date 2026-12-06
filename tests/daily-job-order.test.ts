/**
 * The daily job (review of 12/11/2026): the safety-net checks and the team's email always run before the payment
 * provider's payouts, which have their own time budget and their own short email when they ran out or failed. And
 * the monthly runs' "counted without a decline" tries are added up across runs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const steps: string[] = [];
let payoutsResult: unknown;
let payoutsOpts: { deadline?: number } | undefined;
vi.mock("@/lib/donations/monthly-store", () => ({ runMonthlyGiving: async () => (steps.push("monthly"), { considered: 0, paid: 0, failed: 0, stopped: 0, waiting: [], alreadyPaid: 0, review: [], errors: [] }) }));
vi.mock("@/lib/donations/payouts", () => ({
  syncPayouts: async (_now: Date, opts?: { deadline?: number }) => {
    steps.push("payouts");
    payoutsOpts = opts;
    if (payoutsResult instanceof Error) throw payoutsResult;
    return payoutsResult;
  },
}));
vi.mock("@/lib/charity/journey-store", () => ({ runJourneys: async () => (steps.push("journeys"), { sent: 0 }) }));
let carryOnDeadline: number | undefined;
let carryOnResult: unknown = { unfinished: 0, continued: 0, sent: 0, finished: 0, notAllowed: 0, leftForPerson: 0, waitingForPerson: 0, notReached: 0, errors: 0 };
vi.mock("@/lib/charity/carry-on-sends", () => ({
  runCarryOnSends: async (deadline: number) => {
    steps.push("sends carried on");
    carryOnDeadline = deadline;
    if (carryOnResult instanceof Error) throw carryOnResult;
    return carryOnResult;
  },
}));
/** What the fingerprint converter gives (an Error: it throws), and the deadlines it was given. */
let convertResult: unknown = { converted: 0, left: { thank_you_opt_outs: 0 }, cutOff: false };
const convertCalls: number[] = [];
vi.mock("@/lib/email-fingerprint-convert", () => ({
  convertEmailFingerprints: async (deadline: number) => {
    steps.push("fingerprints");
    convertCalls.push(deadline);
    if (convertResult instanceof Error) throw convertResult;
    return convertResult;
  },
}));
vi.mock("@/lib/ops/alert", () => ({
  cronAllowed: () => true,
  alertGivezy: async (subject: string) => (steps.push(`alert: ${subject}`), "sent"),
}));
vi.mock("@/lib/ops/daily", async (orig) => {
  const real = await orig<typeof import("@/lib/ops/daily")>();
  return {
    ...real,
    runImportantEmailRetries: async () => (steps.push("email retries"), { incomplete: false, confirmations: { resent: 0, failedAgain: 0 } }),
    runDailyChecks: async (_now: Date, _deadline: number, opts?: { retries?: unknown }) => (
      steps.push(opts?.retries ? "checks (retries done)" : "checks"),
      { incomplete: false, cardUpdatesFinished: 0, pending: { checked: 0, paid: 0, failed: 0, still: 0, errors: 0 }, stuckPending: 1, confirmations: { resent: 0, failedAgain: 0 }, unhandledEvents: 0, held: {} }
    ),
  };
});

const { GET } = await import("@/app/api/jobs/daily/route");
const { collectMonthlyWithin, dailyDigest, fingerprintsAlertLines, payoutsAlertLines } = await import("@/lib/ops/daily");
const call = () => GET(new Request("https://x.test/api/jobs/daily") as never);

beforeEach(() => {
  steps.length = 0;
  convertCalls.length = 0;
  convertResult = { converted: 0, left: { thank_you_opt_outs: 0 }, cutOff: false };
  vi.unstubAllEnvs();
  payoutsResult = { charities: 2, payouts: 3, lines: 9, unmatched: 0, failed: [] };
  payoutsOpts = undefined;
});

describe("the daily job's order", () => {
  it("checks and emails the team before reading payouts, and gives the payouts a deadline", async () => {
    const before = Date.now();
    await call();
    // The important emails first, so a long collection day never leaves them for tomorrow; the checks don't run them again.
    // The day's email before charities' unfinished emails carry on (review 21/11/2026): a slow email service can't hold it up.
    expect(steps.slice(0, 6)).toEqual(["email retries", "monthly", "checks (retries done)", "alert: 1 thing needs a person today", "sends carried on", "payouts"]);
    // Charities' unfinished emails get at most 12 seconds, and never past 44, so the rest of the job keeps its time.
    expect(carryOnDeadline! - before).toBeLessThanOrEqual(12_000 + 1_000);
    expect(payoutsOpts?.deadline).toBeGreaterThan(before);
    expect(payoutsOpts!.deadline! - before).toBeLessThanOrEqual(48_000 + 1_000);
    expect(steps.some((s) => s.startsWith("alert: the deposit report"))).toBe(false);
  });

  it("payouts that ran out of time or failed get their own short email after the main one", async () => {
    payoutsResult = { charities: 1, payouts: 1, lines: 2, unmatched: 0, failed: [], outOfTime: true, notReached: 4 };
    await call();
    expect(steps.at(-1)).toBe("alert: the deposit report wasn't fully updated today");
    steps.length = 0;
    payoutsResult = new Error("provider down");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call();
    expect(res.status).toBe(200);
    expect(steps.indexOf("alert: 1 thing needs a person today")).toBeLessThan(steps.indexOf("payouts"));
    expect(steps.at(-1)).toBe("alert: the deposit report wasn't fully updated today");
  });
});

describe("charities' unfinished emails in the daily job (21/11/2026)", () => {
  it("a send left for a person, or the step failing, gets its own short email straight after; nothing else stops", async () => {
    carryOnResult = { unfinished: 2, continued: 1, sent: 0, finished: 0, notAllowed: 0, leftForPerson: 1, waitingForPerson: 0, notReached: 0, errors: 0 };
    const res = await call();
    // The day's email has gone already, unchanged; the carried-on sends' email follows them, before the payouts.
    expect(steps.slice(3, 7)).toEqual(["alert: 1 thing needs a person today", "sends carried on", "alert: charities' emails to donors need a person", "payouts"]);
    expect(((await res.json()) as { sends: { leftForPerson: number } }).sends.leftForPerson).toBe(1);
    steps.length = 0;
    carryOnResult = new Error("database down");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call()).status).toBe(200);
    expect(steps).toContain("payouts");
    expect(steps).toContain("alert: 1 thing needs a person today");
    expect(steps).toContain("alert: charities' emails to donors need a person");
    carryOnResult = { unfinished: 0, continued: 0, sent: 0, finished: 0, notAllowed: 0, leftForPerson: 0, waitingForPerson: 0, notReached: 0, errors: 0 };
  });

  it("the lines are plain and say nobody was emailed twice", () => {
    const quiet = { incomplete: false, cardUpdatesFinished: 0, pending: { checked: 0, paid: 0, failed: 0, still: 0, errors: 0 }, stuckPending: 0, confirmations: { resent: 0, failedAgain: 0 }, unhandledEvents: 0, held: {} };
    const fine = { monthlyErrors: 0, monthlyReview: 0, monthlyStopped: 0, payoutsFailed: false, monthlyFailed: false };
    expect(dailyDigest(quiet, { ...fine, sendsLeftForPerson: 1 })).toEqual([
      "1 email from a charity to its donors (a thank-you or a news email) stopped carrying on by itself: the email service refused it 3 days in a row. Nobody was emailed twice. Each is in the audit log as charity.send_left_for_person; once email works, press Send the rest on the charity's page or ask the charity to.",
    ]);
    expect(dailyDigest(quiet, { ...fine, sendsFailed: true })[0]).toMatch(/could not carry on today .* Nobody was emailed twice/);
    expect(dailyDigest(quiet, fine)).toEqual([]);
  });
});

describe("the deposit report's own email", () => {
  it("says nothing when it ran in full", () => {
    expect(payoutsAlertLines({ charities: 3, payouts: 1, lines: 1, unmatched: 0, failed: [] })).toEqual([]);
  });
  it("says it ran out of time, how many charities were not reached, and that it carries on at the next daily run", () => {
    expect(payoutsAlertLines({ charities: 3, payouts: 1, lines: 1, unmatched: 0, failed: [], outOfTime: true, notReached: 2 })).toEqual([
      "The deposit report ran out of time today with 2 charities not reached. What was read in full is kept; the rest is read at the next daily run.",
    ]);
  });
  it("names failures and a run with no time left at all", () => {
    expect(payoutsAlertLines({ charities: 3, payouts: 1, lines: 1, unmatched: 0, failed: [{ charityId: "c", message: "x" }] })[0]).toMatch(/could not be read for 1 charity/);
    expect(payoutsAlertLines(null)[0]).toMatch(/could not be updated today/);
    expect(payoutsAlertLines(null, { started: false })[0]).toMatch(/had no time left/);
  });
});

describe("monthly runs added up", () => {
  it("keeps every run's tries that were counted without a decline", async () => {
    let n = 0;
    const total = await collectMonthlyWithin(async () => {
      n += 1;
      return n === 1
        ? { considered: 1, paid: 0, failed: 1, stopped: 0, waiting: [], alreadyPaid: 0, review: [], unconfirmed: [{ id: "r1", donationId: "d1", why: "closed_unpaid" as const }], errors: [] }
        : { considered: 0, paid: 0, failed: 0, stopped: 0, waiting: [], alreadyPaid: 0, review: [], errors: [] };
    }, 30_000);
    expect(total.unconfirmed).toEqual([{ id: "r1", donationId: "d1", why: "closed_unpaid" }]);
  });
});

describe("monthly donations held for the payment provider, in the daily email", () => {
  const quiet = { incomplete: false, cardUpdatesFinished: 0, pending: { checked: 0, paid: 0, failed: 0, still: 0, errors: 0 }, stuckPending: 0, confirmations: { resent: 0, failedAgain: 0 }, unhandledEvents: 0, held: {} };
  const fine = { monthlyErrors: 0, monthlyReview: 0, monthlyStopped: 0, payoutsFailed: false, monthlyFailed: false };

  it("names the amount and the charity, and says nothing more is charged, once a line each, every day", () => {
    const lines = dailyDigest({ ...quiet, held: { "monthly.waiting_on_provider": 1 } }, { ...fine, monthlyWaitingOnProvider: [{ totalCents: 20_000, charityName: "Meals Fund" }] });
    expect(lines).toEqual(["Monthly collection: still waiting for the payment provider about R200 for Meals Fund. Nothing more will be charged until it's settled."]);
  });

  it("a month paid twice is a line for a person", () => {
    expect(dailyDigest({ ...quiet, held: { "monthly.paid_twice": 1 } }, fine)).toEqual(["A monthly donation was paid twice for one month: refund one of the two payments: 1"]);
  });
});

describe("the payment provider's wait inside the daily job", () => {
  it("is shortened for the whole job, so one slow call can't push it past its minute", async () => {
    const { DAILY_GATEWAY_TIMEOUT_MS } = await import("@/app/api/jobs/daily/route");
    const { gatewayTimeoutOverride, withGatewayTimeout } = await import("@/lib/gateway/timeout");
    expect(DAILY_GATEWAY_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    expect(gatewayTimeoutOverride()).toBeUndefined();
    await withGatewayTimeout(8_000, async () => {
      await Promise.resolve();
      expect(gatewayTimeoutOverride()).toBe(8_000);
    });
    expect(gatewayTimeoutOverride()).toBeUndefined();
  });
});

describe("keying email fingerprints in the daily job (review 24/11/2026)", () => {
  type Reply = { fingerprints: unknown };
  it("is off unless FINGERPRINT_CONVERT is exactly \"yes\": nothing converted, no email about it", async () => {
    for (const v of [undefined, "", "YES", "true", "yes "]) {
      if (v === undefined) vi.unstubAllEnvs();
      else vi.stubEnv("FINGERPRINT_CONVERT", v);
      steps.length = 0;
      const res = await call();
      expect(steps).not.toContain("fingerprints");
      expect(steps.some((x) => x.startsWith("alert: email fingerprints"))).toBe(false);
      expect(((await res.json()) as Reply).fingerprints).toEqual({ off: true });
    }
  });

  it("switched on, it runs in its small time budget, after the day's email, and says nothing when all is done", async () => {
    vi.stubEnv("FINGERPRINT_CONVERT", "yes");
    const before = Date.now();
    const res = await call();
    expect(steps.indexOf("fingerprints")).toBeGreaterThan(steps.indexOf("alert: 1 thing needs a person today"));
    expect(convertCalls[0] - before).toBeLessThanOrEqual(3_000 + 1_000);
    expect(steps.some((x) => x.startsWith("alert: email fingerprints"))).toBe(false);
    expect(((await res.json()) as Reply).fingerprints).toEqual({ converted: 0, left: 0, cutOff: false });
  });

  it("switched on, a failure, a cut-off run or rows still left each get a short email; the job carries on", async () => {
    vi.stubEnv("FINGERPRINT_CONVERT", "yes");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (const result of [new Error("database down"), { converted: 50, left: null, cutOff: true }, { converted: 3, left: { thank_you_opt_outs: 2 }, cutOff: false }]) {
      convertResult = result;
      steps.length = 0;
      const res = await call();
      expect(res.status).toBe(200);
      expect(steps).toContain("alert: email fingerprints aren't all keyed yet");
      expect(steps).toContain("payouts");
    }
  });

  it("the lines are plain and say opt-outs are still honoured", () => {
    expect(fingerprintsAlertLines({ converted: 0, left: 0, cutOff: false })).toEqual([]);
    expect(fingerprintsAlertLines(null)[0]).toMatch(/failed today .* still honoured/);
    expect(fingerprintsAlertLines(undefined)[0]).toMatch(/no time to start/);
    expect(fingerprintsAlertLines({ converted: 50, left: null, cutOff: true })[0]).toMatch(/ran out of time today \(50 keyed\)/);
    expect(fingerprintsAlertLines({ converted: 0, left: 1, cutOff: false })[0]).toMatch(/^1 email fingerprint is still at the plain hash/);
    expect(fingerprintsAlertLines({ converted: 0, left: 7, cutOff: false })[0]).toMatch(/^7 email fingerprints are still/);
    for (const l of [null, undefined, { converted: 1, left: null, cutOff: true }, { converted: 0, left: 2, cutOff: false }].flatMap((r) => fingerprintsAlertLines(r))) expect(l).not.toMatch(/!|—/);
  });
});
