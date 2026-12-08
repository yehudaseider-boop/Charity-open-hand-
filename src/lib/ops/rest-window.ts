/**
 * The scheduled jobs' weekly rest window (Yehuda, 06/12/2026: the site's automatic jobs keep running, except over the
 * weekly rest, until launch). From Friday 17:00 to Saturday 20:00 Johannesburg time, the same window as the working
 * rule in CLAUDE.md, the jobs in vercel.json (daily, monthly-giving, nightly, nightly-cleanup) return straight away and do nothing. What
 * was due waits for the first run after 20:00 on Saturday: every job picks up what is due by comparing with the time
 * it runs, never by "today" alone (tests/rest-window.test.ts proves it for monthly gifts).
 *
 * Only the weekly window: there is no yom tov between 06/12/2026 and the February 2027 launch, so no calendar of other
 * days is needed. The rule ends at launch: set JOBS_REST_WINDOW=off then (docs/go-live-checklist.md). This is a working
 * rule, not a product feature: nothing a donor, charity or Admin page sees mentions it beyond "weekly pause".
 *
 * Pure: give it the time (and the environment).
 */

type Env = Record<string, string | undefined>;

/** South Africa is UTC+2 all year (no daylight saving), so Johannesburg's clock is UTC plus two hours. */
const JHB_OFFSET_MS = 2 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
/** Friday (5) from 17:00, to Saturday (6) before 20:00, Johannesburg time. */
const START = { weekday: 5, minute: 17 * 60 };
const END = { weekday: 6, minute: 20 * 60 };

/** Is this moment inside the weekly window (Friday 17:00 up to, not including, Saturday 20:00 in Johannesburg)? */
export function inWeeklyRestWindow(at: Date): boolean {
  const local = new Date(at.getTime() + JHB_OFFSET_MS);
  const day = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (day === START.weekday) return minute >= START.minute;
  if (day === END.weekday) return minute < END.minute;
  return false;
}

/** The switch: on unless JOBS_REST_WINDOW is "off" (any other value, or none, keeps it on until launch). */
export function restWindowOn(env: Env = process.env): boolean {
  return (env.JOBS_REST_WINDOW ?? "").trim().toLowerCase() !== "off";
}

/** Should a scheduled job do nothing at this moment? */
export function jobsResting(at: Date, env: Env = process.env): boolean {
  return restWindowOn(env) && inWeeklyRestWindow(at);
}

/** How long the window lasts: Friday 17:00 to Saturday 20:00, 27 hours. */
export const REST_WINDOW_MS = 27 * 3_600_000;
const WEEK_MS = 7 * DAY_MS;
/** A known window start: Friday 04/12/2026 17:00 Johannesburg (15:00 UTC). Every window starts a whole number of weeks from it. */
const A_WINDOW_START = Date.UTC(2026, 11, 4, 15, 0, 0);

/**
 * How much of the time from `from` to `to` fell inside a weekly window (0 with the switch off, or when `to` is not after
 * `from`). The monthly job counts how late a collection is without this time (monthly-job.ts, review 06/12/2026): a
 * collection held back by something else (the charity not taking donations, a new card being put in, giving paused, an
 * outage) whose few days run out inside the window is still collected for its own month on the first run after it,
 * and a delay with no window in it is judged exactly as before.
 */
export function pausedMsBetween(from: Date, to: Date, env: Env = process.env): number {
  if (!restWindowOn(env)) return 0;
  const a = from.getTime();
  const b = to.getTime();
  if (!(b > a)) return 0;
  // The last window that started at or before `from`, then every week up to `to`.
  let start = A_WINDOW_START + Math.floor((a - A_WINDOW_START) / WEEK_MS) * WEEK_MS;
  let total = 0;
  for (; start < b; start += WEEK_MS) total += Math.max(0, Math.min(start + REST_WINDOW_MS, b) - Math.max(start, a));
  return total;
}

/** The one plain log line a job writes when it does nothing for the window. */
export const REST_SKIP_LOG = "skipped: weekly pause (Friday 17:00 to Saturday 20:00 Johannesburg). Anything due runs on the first run after it.";

/**
 * How far back the once-a-day job's "since the last run" counts look (held items, charity requests, profile changes made
 * outside the website): a day, plus a day for each daily run before it that the window skipped, so nothing that
 * happened while Saturday's run was skipped is left out of Sunday's email.
 */
export function dailyLookBackMs(now: Date, env: Env = process.env): number {
  let back = DAY_MS;
  // At most a week back: the window is never longer than a day, so this stops after one step in practice.
  while (back < 7 * DAY_MS && jobsResting(new Date(now.getTime() - back), env)) back += DAY_MS;
  return back;
}
