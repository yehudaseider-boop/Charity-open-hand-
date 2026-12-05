import { GIVING_PAUSED_MESSAGE } from "@/lib/giving-pause";
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { hitRateLimit, ipKeys } from "@/lib/rate-limit";
import { appGivingOpen, appQuoteSchema } from "@/lib/donations/app-api";
import { loadDonatableCharity } from "@/lib/donations/charity";
import { quoteDonation } from "@/lib/donations/checkout";
import { cardChargeRates } from "@/lib/donations/card-charge";
import { tooManyTriesMessage } from "@/lib/donations/giving-guard-rules";
import { legalConfig } from "@/config/legal";
import { contributionAllowed, NO_CONTRIBUTION_IN_APP_MESSAGE } from "@/lib/donations/contribution";

/** What a gift comes to, for the phone app. Nothing is recorded. */
export async function POST(request: NextRequest) {
  if (!appGivingOpen()) return NextResponse.json({ ok: false, message: "Giving in the app isn't switched on yet." }, { status: 404 });
  // A generous allowance per address (many donors share one: a school hall, an office). A broken limit store never
  // stops someone giving: this check only reads, and checkout has its own stricter limit.
  if (await hitRateLimit("app-quote", ipKeys(clientIp(request.headers)), 60, 10).catch(() => false)) {
    return NextResponse.json({ ok: false, message: tooManyTriesMessage(10, legalConfig.supportEmail) }, { status: 429 });
  }
  const body = appQuoteSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, message: "Check the amount and try again." }, { status: 400 });
  // The app offers no contribution to Givezy (Yehuda, 04/12/2026), so no total is quoted with one, as checkout refuses it.
  if (!contributionAllowed(true, body.data.contributionCents)) return NextResponse.json({ ok: false, message: NO_CONTRIBUTION_IN_APP_MESSAGE }, { status: 422 });
  const charity = await loadDonatableCharity(body.data.slug);
  if (charity?.givingPaused) return NextResponse.json({ ok: false, message: GIVING_PAUSED_MESSAGE }, { status: 409 });
  if (!charity?.acceptingPayments) return NextResponse.json({ ok: false, message: "This charity can't take online donations right now." }, { status: 409 });
  const result = quoteDonation(body.data.giftCents, body.data.contributionCents, body.data.coverCardCharge === true, cardChargeRates());
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
