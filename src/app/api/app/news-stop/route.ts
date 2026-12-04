import { NextResponse, type NextRequest } from "next/server";
import { appAccount } from "@/lib/app-auth";
import { NewsChangePartlySaved, setNewsStopped, undoNewsChange } from "@/lib/charity/news-opt-outs";
import { hitRateLimit } from "@/lib/rate-limit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The phone app's "Stop news and messages from this charity" on a charity's message, and its Turn back on and Undo
 * (store-rules check, 04/12/2026). The same choice as the stop link in that charity's emails (setNewsStopped). Only for
 * the signed-in donor (their token; a password session is refused). The body is `{ charityId, stop: true | false }`
 * for Stop and Turn back on, or `{ charityId, undo }` with the id an earlier answer gave, which puts back exactly what
 * that change did (undoNewsChange). Answers with the kind of stop now in place for this charity (`stop`: "charity",
 * "stop_link", "checkout" or null), whether anything changed (`changed`; code review 04/12/2026: the app never says
 * "Turned back on" when nothing did), and the id that undoes this change (`undo`, null when there is nothing to undo).
 * An Undo that is too late (something changed since, or it is more than 15 minutes old) changes nothing and answers
 * `tooLate: true`. A failure after part of a change was saved is a 503 with `partial: true`, saying some of it may have
 * been saved (never "Nothing was changed"), so the app reads the stops again. Nothing about the donor goes back.
 */
export async function POST(request: NextRequest) {
  const who = await appAccount(request);
  if (!who) return NextResponse.json({ ok: false, message: "Please sign in again." }, { status: 401 });
  const limited = await hitRateLimit("app-news-stop", [`user:${who.userId}`], 30, 10).catch((e) => (console.error(e), true));
  if (limited) return NextResponse.json({ ok: false, message: "Please wait a moment, then try again." }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { charityId?: unknown; stop?: unknown; undo?: unknown } | null;
  const charityId = typeof body?.charityId === "string" ? body.charityId : "";
  const stop = typeof body?.stop === "boolean" ? body.stop : null;
  const undo = typeof body?.undo === "string" && UUID.test(body.undo) ? body.undo : null;
  // Exactly one of the two, and an undo id that is one of ours.
  if (!UUID.test(charityId) || (stop === null) === (undo === null) || (body?.undo !== undefined && !undo)) {
    return NextResponse.json({ ok: false, message: "We couldn't tell which charity this is. Nothing was changed." }, { status: 400 });
  }
  try {
    const now = undo ? await undoNewsChange(who.userId, charityId, undo) : await setNewsStopped(who.userId, charityId, stop!);
    // The charity has left Givezy: it can't send anything any more, so there is nothing to stop.
    if (now === "gone") return NextResponse.json({ ok: false, message: "This charity is no longer on Givezy, so it can't send you anything. Nothing was changed." }, { status: 404 });
    return NextResponse.json({ ok: true, stop: now.stop, changed: now.changed, undo: now.undo, ...(now.tooLate ? { tooLate: true } : {}) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[news-stop]", e instanceof Error ? e.message : e);
    if (e instanceof NewsChangePartlySaved) {
      return NextResponse.json({ ok: false, partial: true, message: "We couldn't finish saving that. Some of it may have been saved. Please look again in a moment." }, { status: 503 });
    }
    return NextResponse.json({ ok: false, message: "We couldn't save that just now. Nothing was changed. Please try again." }, { status: 503 });
  }
}
