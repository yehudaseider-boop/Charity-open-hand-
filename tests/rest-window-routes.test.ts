/**
 * The three scheduled job routes during the weekly pause (06/12/2026, src/lib/ops/rest-window.ts), with the clock frozen
 * on a Saturday: with the scheduler's key each answers 200 with `skipped` and calls nothing (no collection, no alert, no
 * check-in, no sweep, no build); without the key it still refuses. On Sunday the daily job runs and its "since the last
 * run" counts look back 48 hours, over the skipped Saturday.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const calls: string[] = [];
let lookBack: number | undefined;
const emptySummary = { considered: 0, paid: 0, failed: 0, stopped: 0, waiting: [], alreadyPaid: 0, review: [], errors: [] };
vi.mock("@/lib/donations/monthly-store", () => ({ runMonthlyGiving: async () => (calls.push("monthly"), emptySummary) }));
vi.mock("@/lib/donations/payouts", () => ({ syncPayouts: async () => (calls.push("payouts"), { charities: 0, payouts: 0, lines: 0, unmatched: 0, failed: [] }) }));
vi.mock("@/lib/charity/journey-store", () => ({ runJourneys: async () => (calls.push("journeys"), { sent: 0 }) }));
vi.mock("@/lib/charity/carry-on-sends", () => ({
  runCarryOnSends: async () => (calls.push("sends"), { unfinished: 0, continued: 0, sent: 0, finished: 0, notAllowed: 0, leftForPerson: 0, waitingForPerson: 0, notReached: 0, errors: 0 }),
}));
vi.mock("@/lib/email-fingerprint-convert", () => ({ convertEmailFingerprints: async () => (calls.push("fingerprints"), { converted: 0, left: {}, cutOff: false }) }));
vi.mock("@/lib/ops/heartbeat", () => ({ pingHeartbeat: async () => (calls.push("heartbeat"), "sent") }));
vi.mock("@/lib/charity/left-over-donors", () => ({ sweepLeftOverDonors: async () => (calls.push("sweep"), { removed: 0, finished: true }) }));
vi.mock("@/lib/charity/empty-proof-sweep", () => ({ sweepEmptyProofs: async () => (calls.push("proof sweep"), { charities: 0, proofsRemoved: 0, failed: 0, finished: true }), proofSweepProblem: () => null }));
vi.mock("@/lib/charity/journey-picture-sweep", () => ({ sweepJourneyPictures: async () => (calls.push("picture sweep"), { charities: 0, picturesRemoved: 0, keptMaybeSent: 0, failed: 0, finished: true }), pictureSweepProblem: () => null }));
vi.mock("@/lib/charity/invite-sweep", () => ({ sweepExpiredInvites: async () => (calls.push("invite sweep"), { removed: 0, finished: true }), inviteSweepProblem: () => null }));
vi.mock("@/lib/ops/vercel-housekeeping", () => ({
  runVercelHousekeeping: async () => (calls.push("build and clean-up"), { nightlyBuild: "asked", cleanup: { deleted: 0, failedDeletes: 0, left: 0 } }),
  housekeepingProblems: () => [],
}));
// The real key check; only the alert is caught.
vi.mock("@/lib/ops/alert", async (orig) => ({
  ...(await orig<typeof import("@/lib/ops/alert")>()),
  alertGivezy: async (subject: string) => (calls.push(`alert: ${subject}`), "sent"),
}));
vi.mock("@/lib/ops/daily", async (orig) => {
  const real = await orig<typeof import("@/lib/ops/daily")>();
  return {
    ...real,
    runImportantEmailRetries: async () => (calls.push("email retries"), { incomplete: false, confirmations: { resent: 0, failedAgain: 0 } }),
    runDailyChecks: async (_now: Date, _deadline: number, opts?: { lookBackMs?: number }) => (
      calls.push("checks"),
      (lookBack = opts?.lookBackMs),
      { incomplete: false, cardUpdatesFinished: 0, pending: { checked: 0, paid: 0, failed: 0, still: 0, errors: 0 }, stuckPending: 0, confirmations: { resent: 0, failedAgain: 0 }, unhandledEvents: 0, held: {} }
    ),
  };
});

const SECRET = "k".repeat(40);
const routes = {
  daily: (await import("@/app/api/jobs/daily/route")).GET,
  monthly: (await import("@/app/api/jobs/monthly-giving/route")).GET,
  nightly: (await import("@/app/api/jobs/nightly/route")).GET,
  "nightly-cleanup": (await import("@/app/api/jobs/nightly-cleanup/route")).GET,
};
const call = (job: keyof typeof routes, key: string | null = SECRET) =>
  routes[job](new Request(`https://x.test/api/jobs/${job}`, key ? { headers: { authorization: `Bearer ${key}` } } : {}) as never);

beforeEach(() => {
  calls.length = 0;
  lookBack = undefined;
  vi.stubEnv("CRON_SECRET", SECRET);
  // The pause as it is until launch (the tests otherwise run with it off: vitest.config.mts).
  vi.stubEnv("JOBS_REST_WINDOW", "");
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the job routes on a Saturday inside the weekly pause", () => {
  it.each(["daily", "monthly", "nightly", "nightly-cleanup"] as const)("%s answers 200, skipped, and calls nothing", async (job) => {
    // Saturday 05/12/2026: 02:30, 08:15 and 12:00 Johannesburg time.
    for (const at of ["2026-12-05T00:30:00Z", "2026-12-05T06:15:00Z", "2026-12-05T10:00:00Z"]) {
      vi.setSystemTime(new Date(at));
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const res = await call(job);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ skipped: "weekly pause" });
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0][0])).toMatch(/skipped: weekly pause/);
      log.mockRestore();
    }
    expect(calls).toEqual([]);
  });

  it.each(["daily", "monthly", "nightly", "nightly-cleanup"] as const)("%s still refuses a call without the key", async (job) => {
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    expect((await call(job, null)).status).toBe(401);
    expect((await call(job, "wrong".repeat(8))).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("with JOBS_REST_WINDOW=off the jobs run on Saturday as on any day", async () => {
    vi.stubEnv("JOBS_REST_WINDOW", "off");
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    expect((await call("monthly")).status).toBe(200);
    expect(calls).toEqual(["monthly"]);
  });
});

describe("the daily job on Sunday", () => {
  it("runs, and its counts since the last run look back 48 hours, over the skipped Saturday", async () => {
    vi.setSystemTime(new Date("2026-12-06T06:15:00Z"));
    expect((await call("daily")).status).toBe(200);
    expect(calls).toContain("monthly");
    expect(calls).toContain("heartbeat");
    expect(lookBack).toBe(48 * 3_600_000);
  });

  it("on Monday they look back the usual day", async () => {
    vi.setSystemTime(new Date("2026-12-07T06:15:00Z"));
    await call("daily");
    expect(lookBack).toBe(24 * 3_600_000);
  });
});
