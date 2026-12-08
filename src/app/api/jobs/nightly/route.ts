import { NextResponse, type NextRequest } from "next/server";
import { alertGivezy, cronAllowed } from "@/lib/ops/alert";
import { jobsResting, REST_SKIP_LOG } from "@/lib/ops/rest-window";
import { housekeepingProblems, runVercelHousekeeping } from "@/lib/ops/vercel-housekeeping";
import { sweepLeftOverDonors, type SweepResult } from "@/lib/charity/left-over-donors";
import { proofSweepProblem, sweepEmptyProofs, type ProofSweepResult } from "@/lib/charity/empty-proof-sweep";
import { pictureSweepProblem, sweepJourneyPictures, type PictureSweepResult } from "@/lib/charity/journey-picture-sweep";
import { inviteSweepProblem, sweepExpiredInvites, type InviteSweepResult } from "@/lib/charity/invite-sweep";

/**
 * Every night at 00:30 UTC (02:30 Johannesburg, vercel.json): the test site's nightly build
 * (lib/ops/vercel-housekeeping.ts, 02/12/2026; the clean-up of old copies runs separately at 02:45, nightly-cleanup). Called by the scheduler with
 * `Authorization: Bearer <CRON_SECRET>`; safe to call again. Without CRON_SECRET it is off.
 * Also deletes donor records left with nothing (a donor recorded without an email whose gifts were removed, when that
 * removal could not finish it: lib/charity/left-over-donors.ts, 04/12/2026), for up to 15 seconds a night, then proof
 * documents left with no gifts (lib/charity/empty-proof-sweep.ts, 07/12/2026), a few charities a night, by 20 seconds,
 * then journey pictures nothing uses (lib/charity/journey-picture-sweep.ts, 07/12/2026), a few charities a night, by 27,
 * then charity invitations unused 90 days after they expired (lib/charity/invite-sweep.ts, 07/12/2026), by 29.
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
  // Then proof left with no gifts: a few charities, by 20 seconds (at least 2 if the donor sweep ran long). The hook's
  // share shrinks to fit (vercel-housekeeping.ts keeps the clean-up's 15 seconds before the 50-second mark).
  let emptyProofs: ProofSweepResult | { failed: true };
  try {
    emptyProofs = await sweepEmptyProofs(Math.max(Date.now() + 2_000, started + 20_000));
  } catch (e) {
    console.error("[nightly] empty proof", e instanceof Error ? e.message : e);
    emptyProofs = { failed: true };
  }
  // Then journey pictures nothing uses, older than a week: a few charities' folders, by 27 seconds (at least 2). The
  // hook still has its few seconds before the clean-up's 15 (vercel-housekeeping.ts).
  let journeyPictures: PictureSweepResult | { failed: true };
  try {
    journeyPictures = await sweepJourneyPictures(Math.max(Date.now() + 2_000, started + 27_000));
  } catch (e) {
    console.error("[nightly] journey pictures", e instanceof Error ? e.message : e);
    journeyPictures = { failed: true };
  }
  // Then charity invitations nobody used, 90 days after they expired (POPIA, Yehuda 07/12/2026): one quick delete, by
  // 29 seconds (at least 2).
  let expiredInvites: InviteSweepResult | { failed: true };
  try {
    expiredInvites = await sweepExpiredInvites(Math.max(Date.now() + 2_000, started + 29_000));
  } catch (e) {
    console.error("[nightly] expired invitations", e instanceof Error ? e.message : e);
    expiredInvites = { failed: true };
  }
  // The nightly build, by 50 seconds (the request's own limit is cut to fit), leaving the rest of the minute for the
  // alert. The clean-up of old copies has its own run at 02:45 (/api/jobs/nightly-cleanup, 08/12/2026): here it never
  // got enough of the minute to delete anything.
  const result = { ...(await runVercelHousekeeping(process.env, started + 50_000, fetch, { build: true, cleanup: false })), leftOverDonors, emptyProofs, journeyPictures, expiredInvites };
  // A failure is told to Givezy, as the daily job does, and the run is marked failed in the scheduler's log (review 03/12/2026).
  const problems = housekeepingProblems(result);
  if ("failed" in leftOverDonors) problems.push("Donor records left with nothing (recorded without an email, gifts removed) could not be checked tonight. They are tried again on the next nightly run.");
  const proofProblem = proofSweepProblem(emptyProofs);
  if (proofProblem) problems.push(proofProblem);
  const pictureProblem = pictureSweepProblem(journeyPictures);
  if (pictureProblem) problems.push(pictureProblem);
  const inviteProblem = inviteSweepProblem(expiredInvites);
  if (inviteProblem) problems.push(inviteProblem);
  if (problems.length) await alertGivezy("the nightly build or sweeps need a look", problems);
  return NextResponse.json(result, { status: problems.length ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
