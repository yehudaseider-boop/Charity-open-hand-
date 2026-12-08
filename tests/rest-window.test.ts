/**
 * The scheduled jobs' weekly pause until launch (06/12/2026, src/lib/ops/rest-window.ts): Friday 17:00 to Saturday
 * 20:00 Johannesburg time, switched off with JOBS_REST_WINDOW=off. Most important: a monthly gift due inside the pause
 * is collected on the first run after it, exactly once, and no month is skipped. Proved by running the real monthly job
 * (runMonthlyCharges) every hour and every day at 06:15 UTC, as vercel.json does, against a store that keeps its state
 * the way the database does (due when next_charge_at has come; claimed for ten minutes).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { dailyLookBackMs, inWeeklyRestWindow, jobsResting, pausedMsBetween, restWindowOn, REST_SKIP_LOG } = await import("@/lib/ops/rest-window");
const { collectingPeriod, runMonthlyCharges } = await import("@/lib/donations/monthly-job");
const { attemptDonationId, chargeTime, retryTime } = await import("@/lib/donations/schedule");
const { settingsCheck } = await import("@/lib/ops/settings-check");
import type { DueMonthly, MonthlyStore } from "@/lib/donations/monthly-job";

const HOUR = 3_600_000;
const at = (iso: string) => new Date(iso);

describe("the weekly pause window", () => {
  it("runs from Friday 17:00 up to Saturday 20:00, Johannesburg time (UTC+2)", () => {
    expect(inWeeklyRestWindow(at("2026-12-04T14:59:59Z"))).toBe(false); // Friday 16:59:59
    expect(inWeeklyRestWindow(at("2026-12-04T15:00:00Z"))).toBe(true); // Friday 17:00
    expect(inWeeklyRestWindow(at("2026-12-04T22:30:00Z"))).toBe(true); // Saturday 00:30 in Johannesburg, still Friday in UTC
    expect(inWeeklyRestWindow(at("2026-12-05T06:15:00Z"))).toBe(true); // Saturday 08:15
    expect(inWeeklyRestWindow(at("2026-12-05T17:59:59Z"))).toBe(true); // Saturday 19:59:59
    expect(inWeeklyRestWindow(at("2026-12-05T18:00:00Z"))).toBe(false); // Saturday 20:00
    expect(inWeeklyRestWindow(at("2026-12-05T22:30:00Z"))).toBe(false); // Sunday 00:30 in Johannesburg
    expect(inWeeklyRestWindow(at("2026-12-03T15:00:00Z"))).toBe(false); // Thursday 17:00
    expect(inWeeklyRestWindow(at("2026-12-06T15:00:00Z"))).toBe(false); // Sunday 17:00
  });

  it("is on until JOBS_REST_WINDOW is off", () => {
    const sat = at("2026-12-05T10:00:00Z");
    expect(restWindowOn({})).toBe(true);
    expect(jobsResting(sat, {})).toBe(true);
    expect(jobsResting(sat, { JOBS_REST_WINDOW: "on" })).toBe(true);
    expect(jobsResting(sat, { JOBS_REST_WINDOW: "no" })).toBe(true);
    expect(jobsResting(sat, { JOBS_REST_WINDOW: "off" })).toBe(false);
    expect(jobsResting(sat, { JOBS_REST_WINDOW: " OFF " })).toBe(false);
    expect(jobsResting(at("2026-12-06T10:00:00Z"), {})).toBe(false);
  });

  it("skips, of vercel.json's schedule, only Saturday's daily and nightly runs and the hourly runs from Friday 17:00 to Saturday 19:00", () => {
    const week = (first: string, everyMs: number) => {
      const out: string[] = [];
      for (let t = at(first).getTime(); t < at("2026-12-07T00:00:00Z").getTime(); t += everyMs) if (jobsResting(new Date(t), {})) out.push(new Date(t).toISOString());
      return out;
    };
    expect(week("2026-11-30T06:15:00Z", 24 * HOUR)).toEqual(["2026-12-05T06:15:00.000Z"]); // daily, 08:15 Johannesburg
    expect(week("2026-11-30T00:30:00Z", 24 * HOUR)).toEqual(["2026-12-05T00:30:00.000Z"]); // nightly, 02:30 Johannesburg
    expect(week("2026-11-30T00:45:00Z", 24 * HOUR)).toEqual(["2026-12-05T00:45:00.000Z"]); // nightly-cleanup, 02:45 Johannesburg
    const hourly = week("2026-11-30T00:00:00Z", HOUR);
    expect(hourly).toHaveLength(27);
    expect(hourly[0]).toBe("2026-12-04T15:00:00.000Z");
    expect(hourly.at(-1)).toBe("2026-12-05T17:00:00.000Z");
  });

  it("logs one plain line with no word about why", () => {
    expect(REST_SKIP_LOG).toMatch(/^skipped: weekly pause/);
    expect(REST_SKIP_LOG).not.toMatch(/shab|sabbath|yom|tov|holy|relig|jewish/i);
  });

  it("counts only the pause time inside a period", () => {
    expect(pausedMsBetween(at("2026-12-04T15:00:00Z"), at("2026-12-05T18:00:00Z"), {})).toBe(27 * HOUR); // the whole window
    expect(pausedMsBetween(at("2026-12-05T06:00:00Z"), at("2026-12-05T18:00:00Z"), {})).toBe(12 * HOUR); // from Saturday 08:00
    expect(pausedMsBetween(at("2026-12-01T00:00:00Z"), at("2026-12-04T16:00:00Z"), {})).toBe(1 * HOUR); // to Friday 18:00
    expect(pausedMsBetween(at("2026-11-30T00:00:00Z"), at("2026-12-03T00:00:00Z"), {})).toBe(0); // Monday to Thursday
    expect(pausedMsBetween(at("2026-12-01T00:00:00Z"), at("2026-12-15T00:00:00Z"), {})).toBe(54 * HOUR); // two weeks
    expect(pausedMsBetween(at("2026-12-01T00:00:00Z"), at("2026-12-15T00:00:00Z"), { JOBS_REST_WINDOW: "off" })).toBe(0);
    expect(pausedMsBetween(at("2026-12-05T18:00:00Z"), at("2026-12-05T06:00:00Z"), {})).toBe(0); // backwards
    // Before the known window (dates before 04/12/2026) too.
    expect(pausedMsBetween(at("2026-11-27T15:00:00Z"), at("2026-11-28T18:00:00Z"), {})).toBe(27 * HOUR);
  });

  it("Sunday's daily email looks back over the skipped Saturday too, other days one day", () => {
    expect(dailyLookBackMs(at("2026-12-06T06:15:00Z"), {})).toBe(48 * HOUR); // Sunday
    expect(dailyLookBackMs(at("2026-12-07T06:15:00Z"), {})).toBe(24 * HOUR); // Monday
    expect(dailyLookBackMs(at("2026-12-05T06:15:00Z"), {})).toBe(24 * HOUR); // Friday's run was before the pause
    expect(dailyLookBackMs(at("2026-12-06T06:15:00Z"), { JOBS_REST_WINDOW: "off" })).toBe(24 * HOUR);
  });

  it("shows on Admin, Settings as to do at launch, with no word about why", () => {
    const row = (env: Record<string, string>) => settingsCheck(env).find((c) => c.name === "JOBS_REST_WINDOW")!;
    expect(row({}).status).toBe("later");
    expect(row({}).says).toMatch(/Set JOBS_REST_WINDOW=off at launch/);
    expect(row({ JOBS_REST_WINDOW: "off" }).status).toBe("ok");
    expect(row({ JOBS_REST_WINDOW: "false" }).status).toBe("fix");
    for (const v of ["", "off", "false"]) expect(row({ JOBS_REST_WINDOW: v }).says).not.toMatch(/shab|sabbath|yom|tov|holy|relig|jewish/i);
  });
});

/** A monthly donation as the database keeps it. */
type Rec = { id: string; chargeDay: number; lastPaidPeriod: string | null; attemptPeriod: string | null; failedAttempts: number; nextChargeAt: Date; claimedAt: Date | null; status: "active" | "failed" };

/**
 * Run the real monthly job as the scheduler would from `from` to `to`: every hour on the hour, and the daily job at
 * 06:15 UTC (which also collects), each skipped while the pause is on. `declineFirstTry` turns down the first try of
 * these donation ids. Returns every charge sent and every month recorded as paid.
 */
async function simulate(
  recs: Rec[],
  from: string,
  to: string,
  declineFirstTry: Set<string> = new Set(),
  env: Record<string, string> = {},
  accepting: (now: Date) => boolean = () => true,
  /** Leave the job to its own default lateness (the production path, reading JOBS_REST_WINDOW from the environment). */
  productionDefault = false,
) {
  const attempts = new Map<string, { status: string; createdAt: Date; recurringId: string }>();
  const sent: { ref: string; id: string; at: string; declined: boolean }[] = [];
  const paid: { id: string; period: string; at: string }[] = [];
  const byId = new Map(recs.map((r) => [r.id, r]));
  let now = at(from);
  const store: MonthlyStore = {
    due: async (n) => ({
      rows: recs
        .filter((r) => r.status === "active" && r.nextChargeAt.getTime() <= n.getTime())
        .map(
          (r): DueMonthly => ({
            id: r.id, charityId: "charity-meals", charityName: "Meals Fund", amountCents: 10_000, contributionCents: 0, chargeDay: r.chargeDay, authorizationCode: "AUTH",
            email: "d@example.co.za", cardLast4: "4081", lastPaidPeriod: r.lastPaidPeriod, attemptPeriod: r.attemptPeriod, failedAttempts: r.failedAttempts, nextChargeAt: r.nextChargeAt,
          }),
        ),
      unreadable: [],
    }),
    claim: async (id, n) => {
      const r = byId.get(id)!;
      if (r.claimedAt && n.getTime() - r.claimedAt.getTime() < 10 * 60_000) return false;
      r.claimedAt = n;
      return true;
    },
    attemptStatus: async (ref) => attempts.get(ref) ?? null,
    stillActive: async (id) => byId.get(id)!.status === "active",
    createAttempt: async (r, ref) => void attempts.set(ref, { status: "pending", createdAt: now, recurringId: r.id }),
    reschedule: async (id, next) => void (byId.get(id)!.nextChargeAt = next),
    recordPaid: async (id, period, next) => {
      Object.assign(byId.get(id)!, { lastPaidPeriod: period, attemptPeriod: null, failedAttempts: 0, nextChargeAt: next });
      paid.push({ id, period, at: now.toISOString() });
    },
    recordFailure: async (id, period, failedAttempts, retryAt) =>
      void Object.assign(byId.get(id)!, retryAt ? { attemptPeriod: period, failedAttempts, nextChargeAt: retryAt } : { attemptPeriod: period, failedAttempts, status: "failed" }),
    failAttempt: async (ref) => void (attempts.get(ref)!.status = "failed"),
  };
  const run = () =>
    runMonthlyCharges({
      store,
      now,
      // Lateness as the job counts it with this setting (the tests themselves run with the pause off: vitest.config.mts).
      ...(productionDefault ? {} : { lateness: (due: Date, n: Date) => n.getTime() - due.getTime() - pausedMsBetween(due, n, env) }),
      charge: async ({ reference, r }) => {
        const declined = declineFirstTry.has(r.id) && !sent.some((s) => s.id === r.id);
        sent.push({ ref: reference, id: r.id, at: now.toISOString(), declined });
        if (declined) throw new Error("declined");
      },
      confirm: async (ref) => {
        const a = attempts.get(ref)!;
        if (a.status === "failed") return "failed";
        a.status = "paid";
        return "paid";
      },
      isNotFound: () => false,
      isDeclined: (e) => e instanceof Error && e.message === "declined",
      charityState: async () => ({ accepting: accepting(now) }),
      notifyFailed: async () => {},
    });
  for (let t = at(from).getTime(); t <= at(to).getTime(); t += 15 * 60_000) {
    now = new Date(t);
    const d = new Date(t);
    const hourly = d.getUTCMinutes() === 0;
    const daily = d.getUTCHours() === 6 && d.getUTCMinutes() === 15;
    if (!hourly && !daily) continue;
    if (jobsResting(now, env)) continue;
    const s = await run();
    expect(s.errors).toEqual([]);
  }
  return { sent, paid, recs };
}

const rec = (o: Partial<Rec> & Pick<Rec, "id" | "chargeDay" | "nextChargeAt">): Rec => ({ lastPaidPeriod: null, attemptPeriod: null, failedAttempts: 0, claimedAt: null, status: "active", ...o });

describe("monthly gifts due during the weekly pause", () => {
  it("a gift due on Saturday 08:00 is charged once at the first run after 20:00 Saturday, and next month as usual", async () => {
    const { sent, paid } = await simulate(
      [rec({ id: "sat", chargeDay: 5, lastPaidPeriod: "2026-11", nextChargeAt: chargeTime("2026-12", 5) })],
      "2026-12-01T00:00:00Z",
      "2027-02-10T00:00:00Z",
    );
    expect(sent).toEqual([
      { ref: attemptDonationId("sat", "2026-12", 0), id: "sat", at: "2026-12-05T18:00:00.000Z", declined: false }, // Saturday 20:00
      { ref: attemptDonationId("sat", "2027-01", 0), id: "sat", at: "2027-01-05T06:00:00.000Z", declined: false }, // Tuesday 08:00
      { ref: attemptDonationId("sat", "2027-02", 0), id: "sat", at: "2027-02-05T06:00:00.000Z", declined: false }, // Friday 08:00, before the pause
    ]);
    expect(paid.map((p) => p.period)).toEqual(["2026-12", "2027-01", "2027-02"]);
  });

  it("a retry of a declined try that falls on Saturday is tried once after 20:00 and collects the same month", async () => {
    // First try Friday 04/12 08:00, declined: the retry is due 24 hours later, Saturday 08:00, inside the pause.
    expect(retryTime(chargeTime("2026-12", 4), 1)!.toISOString()).toBe("2026-12-05T06:00:00.000Z");
    const { sent, paid } = await simulate(
      [rec({ id: "retry", chargeDay: 4, lastPaidPeriod: "2026-11", nextChargeAt: chargeTime("2026-12", 4) })],
      "2026-12-01T00:00:00Z",
      "2027-01-03T00:00:00Z",
      new Set(["retry"]),
    );
    expect(sent).toEqual([
      { ref: attemptDonationId("retry", "2026-12", 0), id: "retry", at: "2026-12-04T06:00:00.000Z", declined: true },
      { ref: attemptDonationId("retry", "2026-12", 1), id: "retry", at: "2026-12-05T18:00:00.000Z", declined: false },
    ]);
    expect(paid).toEqual([{ id: "retry", period: "2026-12", at: "2026-12-05T18:00:00.000Z" }]);
  });

  it("the last day of a month on a Saturday (31/07/2027) collects July, once, and August on its own day", async () => {
    const { sent, paid } = await simulate(
      [rec({ id: "end", chargeDay: 31, lastPaidPeriod: "2027-06", nextChargeAt: chargeTime("2027-07", 31) })],
      "2027-07-29T00:00:00Z",
      "2027-09-02T00:00:00Z",
    );
    expect(sent.map((s) => s.at)).toEqual(["2027-07-31T18:00:00.000Z", "2027-08-31T06:00:00.000Z"]);
    expect(paid.map((p) => p.period)).toEqual(["2027-07", "2027-08"]);
  });

  it("the 1st on a Saturday (01/05/2027) collects May, once", async () => {
    const { sent, paid } = await simulate(
      [rec({ id: "first", chargeDay: 1, lastPaidPeriod: "2027-04", nextChargeAt: chargeTime("2027-05", 1) })],
      "2027-04-29T00:00:00Z",
      "2027-06-02T00:00:00Z",
    );
    expect(sent.map((s) => s.at)).toEqual(["2027-05-01T18:00:00.000Z", "2027-06-01T06:00:00.000Z"]);
    expect(paid.map((p) => p.period)).toEqual(["2027-05", "2027-06"]);
  });

  it("a gift held by something else until Friday 16:00 across a month end is still collected for its own month at 20:00 Saturday", async () => {
    // Due Wednesday 30/06/2027 08:00; the charity isn't taking donations until just after Friday 16:00, then the pause
    // starts at 17:00. Saturday 20:00 is 3 days and 12 hours late: past the usual 3 days, inside them plus the pause.
    const held = (now: Date) => now.getTime() >= at("2027-07-02T14:30:00Z").getTime();
    const run = (env: Record<string, string>) =>
      simulate([rec({ id: "held", chargeDay: 30, lastPaidPeriod: "2027-05", nextChargeAt: chargeTime("2027-06", 30) })], "2027-06-29T00:00:00Z", "2027-08-02T00:00:00Z", new Set(), env, held);
    const { sent, paid } = await run({});
    expect(sent.map((s) => s.at)).toEqual(["2027-07-03T18:00:00.000Z", "2027-07-30T06:00:00.000Z"]);
    expect(paid.map((p) => p.period)).toEqual(["2027-06", "2027-07"]);
    // The whole window fell inside the late period: 27 hours of it are not counted.
    expect(pausedMsBetween(chargeTime("2027-06", 30), at("2027-07-03T18:00:00Z"), {})).toBe(27 * HOUR);
  });

  it("a delay with no pause in it is judged as before: due Monday 31/05/2027, held until Thursday 09:00, May is not charged late", async () => {
    // 3 days and 1 hour late with no window in between: past the 3 days, so May is skipped and June is collected on its
    // own charge day, 30/06 (the 20/11/2026 rule), as without the pause.
    expect(pausedMsBetween(chargeTime("2027-05", 31), at("2027-06-03T07:00:00Z"), {})).toBe(0);
    const { sent, paid } = await simulate(
      [rec({ id: "weekday", chargeDay: 31, lastPaidPeriod: "2027-04", nextChargeAt: chargeTime("2027-05", 31) })],
      "2027-05-30T00:00:00Z",
      "2027-07-02T00:00:00Z",
      new Set(),
      {},
      (now) => now.getTime() >= at("2027-06-03T07:00:00Z").getTime(),
    );
    expect(sent.map((s) => s.at)).toEqual(["2027-06-30T06:00:00.000Z"]);
    expect(paid.map((p) => p.period)).toEqual(["2027-06"]);
  });

  describe("the production default (JOBS_REST_WINDOW not set, no lateness given)", () => {
    afterEach(() => vi.unstubAllEnvs());
    const due30June = { attemptPeriod: null, lastPaidPeriod: "2027-05", failedAttempts: 0, nextChargeAt: chargeTime("2027-06", 30), chargeDay: 30 };

    it("collectingPeriod leaves the pause out of the lateness, and counts it in full once the switch is off", () => {
      vi.stubEnv("JOBS_REST_WINDOW", "");
      expect(collectingPeriod(due30June, at("2027-07-03T18:00:00Z"))).toBe("2027-06");
      vi.stubEnv("JOBS_REST_WINDOW", "off");
      expect(collectingPeriod(due30June, at("2027-07-03T18:00:00Z"))).toBe("2027-07");
    });

    it("runMonthlyCharges collects June for the 30/06/2027 gift held until Friday 16:00", async () => {
      vi.stubEnv("JOBS_REST_WINDOW", "");
      const { paid } = await simulate(
        [rec({ id: "default", chargeDay: 30, lastPaidPeriod: "2027-05", nextChargeAt: chargeTime("2027-06", 30) })],
        "2027-06-29T00:00:00Z",
        "2027-07-05T00:00:00Z",
        new Set(),
        {},
        (now) => now.getTime() >= at("2027-07-02T14:30:00Z").getTime(),
        true,
      );
      expect(paid).toEqual([{ id: "default", period: "2027-06", at: "2027-07-03T18:00:00.000Z" }]);
    });
  });

  it("with the pause off (after launch) Saturday's gift is charged at 08:00 Saturday", async () => {
    const { sent } = await simulate(
      [rec({ id: "live", chargeDay: 5, lastPaidPeriod: "2026-11", nextChargeAt: chargeTime("2026-12", 5) })],
      "2026-12-01T00:00:00Z",
      "2026-12-10T00:00:00Z",
      new Set(),
      { JOBS_REST_WINDOW: "off" },
    );
    expect(sent.map((x) => x.at)).toEqual(["2026-12-05T06:00:00.000Z"]);
  });
});
