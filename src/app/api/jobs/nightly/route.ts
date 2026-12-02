import { NextResponse, type NextRequest } from "next/server";
import { cronAllowed } from "@/lib/ops/alert";
import { runVercelHousekeeping } from "@/lib/ops/vercel-housekeeping";

/**
 * Every night at 00:30 UTC (02:30 Johannesburg, vercel.json): the test site's nightly build and the cleanup of old
 * copies on the hosting (lib/ops/vercel-housekeeping.ts, 02/12/2026). Called by the scheduler with
 * `Authorization: Bearer <CRON_SECRET>`; safe to call again. Without CRON_SECRET it is off.
 */
export const maxDuration = 60;

async function handle(request: NextRequest) {
  const allowed = cronAllowed(request);
  if (allowed === null) return new NextResponse("Switched off", { status: 503 });
  if (!allowed) return new NextResponse("Not allowed", { status: 401 });
  const result = await runVercelHousekeeping(process.env, Date.now() + 50_000);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
