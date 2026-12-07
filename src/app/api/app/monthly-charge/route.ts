import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { appAccount } from "@/lib/app-auth";
import { clientIp } from "@/lib/client-ip";
import { hitRateLimit, ipKeys } from "@/lib/rate-limit";
import { agreeToNewCardCharge, stopCoveringCardCharge, undoAgreedCardCharge } from "@/lib/donations/card-charge-choice";
import { chargeRefusedWords } from "@/lib/donations/card-charge-words";

const body = z.object({
  id: z.uuid(),
  choice: z.enum(["agree", "stop", "undo"]),
  /** The monthly amount the app showed for this choice, in cents (not needed for undo). */
  seenCents: z.number().int().nonnegative().max(1e12).optional(),
});

/**
 * The app's answer when the card charge on one of the signed-in donor's monthly donations has changed (Yehuda,
 * 07/12/2026): agree to the new amount, stop covering the card charge, or undo an agreement just made. The same server
 * steps as the website's account page (lib/donations/card-charge-choice.ts); the amount the app showed is checked
 * again. A money change, so a password session is refused (forMoney).
 */
export async function POST(request: NextRequest) {
  if (await hitRateLimit("app-monthly-charge", ipKeys(clientIp(request.headers)), 120, 10).catch(() => false)) {
    return NextResponse.json({ ok: false, message: "Please wait a moment, then try again." }, { status: 429 });
  }
  const account = await appAccount(request, { forMoney: true });
  if (!account) return NextResponse.json({ ok: false, message: "Please sign in again." }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.choice !== "undo" && parsed.data.seenCents === undefined)) {
    return NextResponse.json({ ok: false, message: "Something went wrong. Please try again." }, { status: 400 });
  }
  const { id, choice, seenCents } = parsed.data;
  const outcome =
    choice === "agree"
      ? await agreeToNewCardCharge(account.userId, id, seenCents as number, "app")
      : choice === "stop"
        ? await stopCoveringCardCharge(account.userId, id, seenCents as number, "app")
        : await undoAgreedCardCharge(account.userId, id, "app");
  const headers = { "Cache-Control": "no-store" };
  if (outcome.ok) return NextResponse.json({ ok: true, kind: outcome.kind, totalCents: outcome.totalCents, undoable: outcome.undoable }, { headers });
  const status = outcome.reason === "gone" ? 404 : outcome.reason === "error" ? 503 : 409;
  return NextResponse.json({ ok: false, reason: outcome.reason, message: chargeRefusedWords(outcome.reason) }, { status, headers });
}
