import { NextResponse, type NextRequest } from "next/server";
import { alertGivezy, cronAllowed } from "@/lib/ops/alert";
import { jobsResting, REST_SKIP_LOG } from "@/lib/ops/rest-window";
import { housekeepingProblems, runVercelHousekeeping } from "@/lib/ops/vercel-housekeeping";

/**
 * Every night at 00:45 UTC (02:45 Johannesburg, vercel.json): deletes all but the newest 3 copies of the site on the
 * hosting (lib/ops/vercel-housekeeping.ts). Its own run since 08/12/2026: inside the 02:30 nightly job, after the sweeps
 * and the build request, it never had enough of the minute to delete anything. Called by the scheduler with
 * `Authorization: Bearer <CRON_SECRET>`; safe to call again. Without CRON_SECRET it is off.
 */
export const maxDuration = 60;

async function handle(request: NextRequest) {
  const allowed = cronAllowed(request);
  if (allowed === null) return new NextResponse("Switched off", { status: 503 });
  if (!allowed) return new NextResponse("Not allowed", { status: 401 });
  // The weekly pause until launch (ops/rest-window.ts): nothing is done; the copies wait for the first run after it.
  if (jobsResting(new Date())) {
    console.log("[nightly-cleanup] " + REST_SKIP_LOG);
    return NextResponse.json({ skipped: "weekly pause" }, { headers: { "Cache-Control": "no-store" } });
  }
  const started = Date.now();
  // Stops by 50 seconds (each request's own limit is cut to fit), leaving the rest of the minute for the alert.
  const result = await runVercelHousekeeping(process.env, started + 50_000, fetch, { build: false, cleanup: true });
  const problems = housekeepingProblems(result);
  if (problems.length) await alertGivezy("the clean-up of old copies of the site needs a look", problems);
  return NextResponse.json(result, { status: problems.length ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
