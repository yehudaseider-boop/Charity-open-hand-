import { NextResponse, type NextRequest } from "next/server";
import { appAccount } from "@/lib/app-auth";
import { setNewsStopped } from "@/lib/charity/news-opt-outs";
import { hitRateLimit } from "@/lib/rate-limit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The phone app's "Stop news and messages from this charity" on a charity's message, and its Turn back on and Undo
 * (store-rules check, 04/12/2026). The same choice as the stop link in that charity's emails (setNewsStopped). Only for
 * the signed-in donor (their token; a password session is refused). Nothing about the donor goes back.
 */
export async function POST(request: NextRequest) {
  const who = await appAccount(request);
  if (!who) return NextResponse.json({ ok: false, message: "Please sign in again." }, { status: 401 });
  const limited = await hitRateLimit("app-news-stop", [`user:${who.userId}`], 30, 10).catch((e) => (console.error(e), true));
  if (limited) return NextResponse.json({ ok: false, message: "Please wait a moment, then try again." }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { charityId?: unknown; stop?: unknown } | null;
  const charityId = typeof body?.charityId === "string" ? body.charityId : "";
  if (!UUID.test(charityId) || typeof body?.stop !== "boolean") {
    return NextResponse.json({ ok: false, message: "We couldn't tell which charity this is. Nothing was changed." }, { status: 400 });
  }
  try {
    const found = await setNewsStopped(who.userId, charityId, body.stop);
    if (!found) return NextResponse.json({ ok: false, message: "We couldn't find that charity. Nothing was changed." }, { status: 400 });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[news-stop]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, message: "We couldn't save that just now. Nothing was changed. Please try again." }, { status: 503 });
  }
}
