import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { hitRateLimit, ipKeys } from "@/lib/rate-limit";
import { platformConfig } from "@/config/platform";
import { appGivingOpen, appReadySchema, savedCardsOpen } from "@/lib/donations/app-api";
import { loadSavedCardInfo } from "@/lib/donations/saved-card";
import { loadDonatableCharity } from "@/lib/donations/charity";
import { loadOpenCampaign } from "@/lib/donations/checkout";
import { appAccount } from "@/lib/app-auth";
import { savedIdLast4 as savedIdLast4For } from "@/lib/donations/saved-id";
import { cardChargeRates } from "@/lib/donations/card-charge";
import { lateDetailsDeadlineForGiftOn } from "@/lib/donations/s18a-details";

/**
 * Asked by the app's give screen before the donor fills anything in: is giving in the app open,
 * can this charity take a payment now, is the chosen campaign still running, and what are the
 * minimums. A 404 means the app should send the donor to the website instead.
 */
export async function POST(request: NextRequest) {
  if (!appGivingOpen()) return NextResponse.json({ ok: false, message: "Giving in the app isn't switched on yet." }, { status: 404 });
  // A generous allowance per address (many donors share one: a school hall, an office). A broken limit store never
  // stops someone giving: this check only reads, and checkout has its own stricter limit.
  if (await hitRateLimit("app-ready", ipKeys(clientIp(request.headers)), 60, 10).catch(() => false)) {
    return NextResponse.json({ ok: false, message: "Too many tries from this connection. Please wait a few minutes, then try again." }, { status: 429 });
  }
  const body = appReadySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, message: "Something went wrong. Please try again." }, { status: 400 });
  const charity = await loadDonatableCharity(body.data.slug);
  const accepting = Boolean(charity?.acceptingPayments);
  const campaignOpen = charity && body.data.campaignId ? Boolean(await loadOpenCampaign(body.data.campaignId, charity.id)) : false;
  // A signed-in donor sees "Use my ID ending 1234" (the last four digits only).
  // It can return the saved card and ID details, so the session must still be live (as for the money calls).
  const account = await appAccount(request, { forMoney: true });
  const who = charity?.receiptsAvailable ? account : null;
  const savedIdLast4 = who ? await savedIdLast4For(who.userId) : null;
  // Saved cards, when switched on: offer to keep a card, or pay with the one kept (brand and last four digits only).
  const cardsOpen = savedCardsOpen();
  const savedCard = cardsOpen && account ? await loadSavedCardInfo(account.userId) : null;
  return NextResponse.json({
    ok: true,
    accepting,
    // The pause switch (GIVING_PAUSED=yes): the app says so, instead of "not taking donations yet".
    paused: Boolean(charity?.givingPaused),
    receiptsAvailable: Boolean(charity?.receiptsAvailable),
    // The last day to add s18A details after paying for a gift given today (dd/mm/yyyy), as the confirmation email says it.
    s18aDetailsBy: charity?.receiptsAvailable ? lateDetailsDeadlineForGiftOn() : null,
    campaignOpen,
    minGiftCents: platformConfig.minDonationCents,
    // Kept though the app no longer asks for a contribution (04/12/2026): every app build, this one included, treats a
    // reply without a numeric minContributionCents as unreadable, and an older build shows "Other" whatever is sent.
    minContributionCents: platformConfig.minContributionCents,
    // The most a donor can add for Givezy (22/11/2026), so the app can say so before the server refuses it.
    maxContributionCents: platformConfig.maxContributionCents,
    // No contribution buttons and none preselected (Yehuda, 04/12/2026: the app offers only the card charge cover; a
    // contribution to Givezy is offered on the website only). The app no longer asks; an older build then starts on
    // "No thanks", and /api/app/checkout refuses a contribution sent anyway.
    contributionPresetsCents: [],
    contributionDefaultCents: 0,
    maxGiftCents: platformConfig.maxDonationCents,
    savedIdLast4,
    suggestedCents: charity?.suggestedCents ?? [],
    savedCardsOpen: cardsOpen,
    savedCard,
    // The payment provider's rates, so the app can show "cover the card charge" with the amount; null hides the box.
    cardChargeRates: cardChargeRates(),
  });
}
