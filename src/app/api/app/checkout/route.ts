import { NextResponse, type NextRequest } from "next/server";
import { appCheckoutSchema, appFieldErrors, appGivingOpen, toCheckoutInput } from "@/lib/donations/app-api";
import { startDonation } from "@/lib/donations/checkout";
import { clientIp } from "@/lib/client-ip";
import { appAccount } from "@/lib/app-auth";
import { contributionAllowed, NO_CONTRIBUTION_IN_APP_MESSAGE } from "@/lib/donations/contribution";

/**
 * The longest this may run (13/11/2026). The payment provider is given 20 seconds; this leaves room for our own
 * steps, so a slow provider ends in our plain "nothing was charged" message rather than the host cutting it off.
 */
export const maxDuration = 30;

/**
 * Start a gift from the phone app, once-off or monthly: record it as pending (and, for a monthly
 * gift, a pending monthly record and the donor's authorisation) and return the payment
 * provider's own page for the card. With a saved card (switched off until SAVED_CARDS=yes), a once-off gift is
 * charged to that card and there is no page: the app then asks for the outcome. The gift is only marked paid when the provider confirms it
 * (webhook or verification on return), never because the app says so.
 */
export async function POST(request: NextRequest) {
  if (!appGivingOpen()) return NextResponse.json({ ok: false, message: "Giving in the app isn't switched on yet." }, { status: 404 });
  const body = appCheckoutSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    // Say which field, so the app can highlight it: a too-big amount or an over-long ID number, not "check the details".
    const fieldErrors = appFieldErrors(body.error.issues);
    return NextResponse.json(
      Object.keys(fieldErrors).length ? { ok: false, message: "Please check the highlighted fields.", fieldErrors } : { ok: false, message: "Check the details and try again." },
      { status: 400 },
    );
  }
  // The app offers no contribution to Givezy, only the card charge cover (Yehuda, 04/12/2026): one sent anyway (an
  // older app build) is refused before anything is recorded, so nothing is charged. Except when the app asks again
  // about a saved-card attempt (review 04/12/2026): that gift may already be charged, so startDonation looks the
  // attempt up first and refuses the contribution only when the attempt is new.
  const askingAgain = body.data.useSavedCard === true && Boolean(body.data.attemptId);
  if (!askingAgain && !contributionAllowed(true, body.data.contributionCents)) {
    return NextResponse.json({ ok: false, message: NO_CONTRIBUTION_IN_APP_MESSAGE }, { status: 422 });
  }
  const details = toCheckoutInput(body.data.details);
  if (!details.ok) return NextResponse.json({ ok: false, message: "Please check the highlighted fields.", fieldErrors: details.fieldErrors }, { status: 422 });

  // Saved cards: only for the signed-in donor, checked from their token (and only when switched on, which startDonation checks).
  // Always asked when the app sends a token: a gift given with the signed-in donor's own email counts as theirs (and
  // can later give "Use my ID ending 1234"); a guest gift never does.
  const account = (await appAccount(request, { forMoney: true })) ?? undefined;
  if ((body.data.saveCard || body.data.useSavedCard) && !account) {
    return NextResponse.json({ ok: false, message: "Please sign in again to use a saved card." }, { status: 401 });
  }
  // "Use my ID ending 1234" without a signed-in account: the same answer, never a gift without the ID it asked for.
  if (body.data.useSavedId && !account) {
    return NextResponse.json({ ok: false, message: "Please sign in again to use your saved ID number." }, { status: 401 });
  }
  // An unexpected error answers in words the app can show (13/11/2026), never a bare error page. A new card is only
  // ever entered on the payment page, so nothing can have been charged. A saved-card attempt may already have been
  // charged (the error can come after the provider was asked): it answers `noReply`, exactly as a lost answer does,
  // so the app keeps the attempt's id and asks about it again under that id, never charging twice.
  let result: Awaited<ReturnType<typeof startDonation>>;
  try {
    result = await startDonation({
      charitySlug: body.data.slug,
      giftCents: body.data.giftCents,
      contributionCents: body.data.contributionCents,
      coverCardCharge: body.data.coverCardCharge === true,
      shownTotalCents: body.data.shownTotalCents,
      fromApp: true,
      inAppSheet: true,
      campaignId: body.data.campaignId,
      input: details.input,
      ip: clientIp(request.headers),
      signedInAs: account,
      // "Use my ID ending 1234": only for the donor signed in to the app, checked from their token.
      useSavedIdOf: body.data.useSavedId ? account : undefined,
      saveCardFor: body.data.saveCard ? account : undefined,
      useSavedCardOf: body.data.useSavedCard ? account : undefined,
      attemptId: body.data.attemptId,
      noContributionMessage: NO_CONTRIBUTION_IN_APP_MESSAGE,
    });
  } catch (e) {
    console.error("[app checkout] the gift could not be started", e);
    if (body.data.useSavedCard) {
      return NextResponse.json(
        { ok: false, noReply: true, message: "Something went wrong on our side, and we don't know yet whether your card was charged. Tap Give again in a minute: we check first, and never charge twice." },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, message: "We couldn't start your payment, so nothing was charged. Please try again in a minute." }, { status: 503 });
  }
  // The contribution refusal is 422 whichever check made it (the one above, or startDonation's for a saved-card attempt).
  const refusedContribution = !result.ok && result.refusedContribution === true;
  return NextResponse.json(result, { status: result.ok ? 200 : result.limited ? 429 : result.fieldErrors || refusedContribution ? 422 : 409 });
}
