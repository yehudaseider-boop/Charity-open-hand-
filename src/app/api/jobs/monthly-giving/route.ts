import { NextResponse, type NextRequest } from "next/server";
import { runMonthlyGiving } from "@/lib/donations/monthly-store";
import { sweepCardChargeChanges, type ChargeSweepResult } from "@/lib/donations/card-charge-sweep";
import { cronAllowed } from "@/lib/ops/alert";
import { jobsResting, REST_SKIP_LOG } from "@/lib/ops/rest-window";

/** The longest this may run (13/11/2026): each provider call is given 20 seconds, so a run needs room to finish. */
export const maxDuration = 60;

/**
 * Collects the monthly donations that are due. A scheduler calls this about once an hour
 * with `Authorization: Bearer <CRON_SECRET>`. Safe to call more often (see monthly-job.ts).
 * Without CRON_SECRET set, the job is switched off. Then donors whose card charge has changed since they agreed are
 * flagged and emailed once (lib/donations/card-charge-sweep.ts, 07/12/2026).
 */
async function handle(request: NextRequest) {
  const allowed = cronAllowed(request);
  if (allowed === null) return new NextResponse("Switched off", { status: 503 });
  if (!allowed) return new NextResponse("Not allowed", { status: 401 });
  // The weekly pause until launch (ops/rest-window.ts, 06/12/2026): nothing is done, and the scheduler sees a normal
  // run (200), so no failure is reported and Givezy is not alerted. What was due is done on the first run after it.
  if (jobsResting(new Date())) {
    console.log("[monthly] " + REST_SKIP_LOG);
    return NextResponse.json({ skipped: "weekly pause" }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    // Only ids and counts come back: no donor details.
    // No new collection starts after 35 seconds, so the run finishes inside its time limit; the rest wait for the
    // next run (each collection keeps its own reference, and the provider is asked before anything is sent again).
    const started = Date.now();
    const collected = await runMonthlyGiving(new Date(), started + 35_000);
    // Then, in the time left (to 50 seconds), donors whose card charge changed since they agreed are flagged and told
    // once (card-charge-sweep.ts, 07/12/2026). Its failure never fails the collection, and a failed collection skips it: either way it is tried again next hour.
    let cardCharge: ChargeSweepResult | { failed: true } | { notReached: true } = { notReached: true };
    if (Date.now() < started + 46_000) {
      cardCharge = await sweepCardChargeChanges(started + 50_000).catch((e) => {
        console.error("[monthly] card charge check", e instanceof Error ? e.message : e);
        return { failed: true as const };
      });
    }
    return NextResponse.json({ ...collected, cardCharge }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[monthly] run failed", e);
    return new NextResponse("Run failed", { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
