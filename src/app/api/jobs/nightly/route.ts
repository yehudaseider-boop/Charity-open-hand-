import { NextResponse, type NextRequest } from "next/server";
import { alertGivezy, cronAllowed } from "@/lib/ops/alert";
import { jobsResting, REST_SKIP_LOG } from "@/lib/ops/rest-window";
import { housekeepingProblems, runVercelHousekeeping } from "@/lib/ops/vercel-housekeeping";
import { sweepLeftOverDonors, type SweepResult } from "@/lib/charity/left-over-donors";

/**
 * Every night at 00:30 UTC (02:30 Johannesburg, vercel.json): the test site's nightly build and the cleanup of old
 * copies on the hosting (lib/ops/vercel-housekeeping.ts, 02/12/2026). Called by the scheduler with
 * `Authorization: Bearer <CRON_SECRET>`; safe to call again. Without CRON_SECRET it is off.
 * Also deletes donor records left with nothing (a donor recorded without an email whose gifts were removed, when that
 * removal could not finish it: lib/charity/left-over-donors.ts, 04/12/2026), for up to 15 seconds a night.
 */
export const maxDuration = 60;

async function handle(request: NextRequest) {
  const allowed = cronAllowed(request);
  if (allowed === null) return new NextResponse("Switched off", { status: 503 });
  if (!allowed) return new NextResponse("Not allowed", { status: 401 });
  // The weekly pause until launch (ops/rest-window.ts, 06/12/2026): nothing is done, and the scheduler sees a normal
  // run (200), so no failure is reported and Givezy is not alerted. What was due is done on the first run after it.
  if (jobsResting(new Date())) {
    console.log("[nightly] " + REST_SKIP_LOG);
    return NextResponse.json({ skipped: "weekly pause" }, { headers: { "Cache-Control": "no-store" } });
  }
  const started = Date.now();
  let leftOverDonors: SweepResult | { failed: true };
  try {
    leftOverDonors = await sweepLeftOverDonors(started + 15_000);
  } catch (e) {
    console.error("[nightly] left-over donors", e instanceof Error ? e.message : e);
    leftOverDonors = { failed: true };
  }
  const result = { ...(await runVercelHousekeeping(process.env, started + 50_000)), leftOverDonors };
  // A failure is told to Givezy, as the daily job does, and the run is marked failed in the scheduler's log (review 03/12/2026).
  const problems = housekeepingProblems(result);
  if ("failed" in leftOverDonors) problems.push("Donor records left with nothing (recorded without an email, gifts removed) could not be checked tonight. They are tried again on the next nightly run.");
  if (problems.length) await alertGivezy("the nightly build or clean-up didn't work", problems);
  return NextResponse.json(result, { status: problems.length ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
