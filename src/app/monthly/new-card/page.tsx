import type { Metadata } from "next";
import Link from "next/link";
import { SupportContact } from "@/components/legal";
import { PendingButton } from "@/components/forms/pending-button";
import { getViewer } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { loadNewCardOffer, newCardLinkValid, offerMessage, ownsMonthly, type NotOffered } from "@/lib/donations/new-card";
import { payWithNewCard } from "./actions";
import { SafeForm } from "@/components/forms/safe-form";

/**
 * The longest this may run (13/11/2026). The payment provider is given 20 seconds; this leaves room for our own
 * steps, so a slow provider ends in our plain "nothing was charged" message rather than the host cutting it off.
 */
export const maxDuration = 30;

// The address carries the donor's signed link: never pass it on in a Referer header.
export const metadata: Metadata = { title: "Update your card", referrer: "no-referrer" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Why the last try didn't open the payment page, in plain words. `u`: for "page_open", until when (seconds since 1970). */
function tryMessage(x: string, u: string, now: Date): string | null {
  if (x === "page_open") return offerMessage("page_open", /^[0-9]{9,12}$/.test(u) ? new Date(Number(u) * 1000) : null, now);
  if (x === "link") return "This link has expired or isn't complete. Sign in to your account to update your card there.";
  if (x === "limit") return "That was a few tries in a short time. Nothing was charged. Please wait ten minutes, then try again.";
  if (x === "error") return "Something went wrong on our side. Nothing was charged and your monthly donation is unchanged. Please try again.";
  if (["not_needed", "busy", "held", "charity_closed", "gone", "gateway", "start_again"].includes(x)) return offerMessage(x as NotOffered | "gateway");
  return null;
}

/**
 * "Update my card" for a monthly donation whose card was declined: pay this month with a new card on the
 * payment provider's page, and the same monthly donation carries on with it. Opened from the "we could not
 * collect" email (signed link) or from the donor's account.
 */
export default async function NewCardPage({ searchParams }: PageProps<"/monthly/new-card">) {
  const sp = await searchParams;
  const m = first(sp.m);
  const e = first(sp.e);
  const s = first(sp.s);
  const now = new Date();
  const viewer = await getViewer();
  const allowed = newCardLinkValid(m, e, s, now) || (viewer ? await ownsMonthly(viewer.userId, m).catch(() => false) : false);
  const problem = tryMessage(first(sp.x), first(sp.u), now);
  const fromApp = first(sp.from) === "app";

  if (!allowed) {
    return (
      <Shell title="This link has expired or isn't complete">
        <p>For your safety, the link in our email works for 30 days, and only exactly as we sent it (a link copied in part won&apos;t open). Nothing was changed. Sign in with the email you give with, and update your card from your account.</p>
        <Link href={`/login?next=${encodeURIComponent("/account")}`} className="pressable mt-5 inline-block rounded-control bg-brand px-6 py-3 font-bold text-brand-contrast">
          Sign in
        </Link>
        <p className="mt-4 text-sm text-muted">Need help? <SupportContact />.</p>
      </Shell>
    );
  }

  // From the phone app, this payment carries no contribution to Givezy (Yehuda, 04/12/2026): the app offers only the
  // card charge cover. Later months collect what the monthly donation was set up with, and the page says so.
  const offer = await loadNewCardOffer(m, now, { fromApp }).catch((err) => {
    console.error(err);
    return null;
  });
  if (!offer) {
    return (
      <Shell title="We couldn't load this just now">
        <p>Nothing was charged and your monthly donation is unchanged. Please try again in a minute.</p>
        <Link href={`/monthly/new-card?${new URLSearchParams({ m, ...(e && s ? { e, s } : {}), ...(fromApp ? { from: "app" } : {}) })}`} className="pressable mt-5 inline-block rounded-control bg-brand px-6 py-3 font-bold text-brand-contrast">
          Try again
        </Link>
        <p className="mt-4 text-sm text-muted">Need help? <SupportContact />.</p>
      </Shell>
    );
  }
  if (!offer.ok) {
    return (
      <Shell title={offer.reason === "not_needed" ? "Nothing to update" : offer.reason === "start_again" ? "Your monthly donation has stopped" : "Your card can't be updated right now"}>
        <p>{offerMessage(offer.reason)}</p>
        <p className="mt-4 flex flex-wrap gap-4">
          {offer.charitySlug ? <Link href={`/c/${offer.charitySlug}/donate`} className="font-semibold text-brand underline underline-offset-4">Start a new monthly donation</Link> : null}
          <Link href="/account" className="font-semibold text-brand underline underline-offset-4">Your account</Link>
          <Link href="/charities" className="font-semibold text-brand underline underline-offset-4">Find a charity</Link>
        </p>
        <p className="mt-4 text-sm text-muted">Need help? <SupportContact />.</p>
      </Shell>
    );
  }

  return (
    <Shell title="Update your card">
      <p>
        {offer.stopped
          ? `Your monthly donation to ${offer.charityName} stopped because we couldn't collect it from your card${offer.cardLast4 ? ` ending ${offer.cardLast4}` : ""}.`
          : `We couldn't collect your monthly donation to ${offer.charityName} from your card${offer.cardLast4 ? ` ending ${offer.cardLast4}` : ""}.`}{" "}
        Nothing was charged.
      </p>
      <dl className="mt-4 space-y-1.5 rounded-control border-2 border-border p-4 text-[15px] tabular-nums">
        <div className="flex justify-between gap-3"><dt className="min-w-0">Monthly donation to <bdi>{offer.charityName}</bdi></dt><dd className="whitespace-nowrap font-semibold">{formatRand(offer.amountCents)}</dd></div>
        {offer.contributionCents > 0 ? (
          <div className="flex justify-between gap-3"><dt>Contribution to Givezy</dt><dd>{formatRand(offer.contributionCents)}</dd></div>
        ) : null}
        {/* The card charge the donor chose to cover, so the lines add up to the total (review 30/11/2026), named as on the
            thank-you page. */}
        {offer.cardChargeCents > 0 ? (
          <div className="flex justify-between gap-3"><dt className="min-w-0">Card charge you covered</dt><dd className="whitespace-nowrap">{formatRand(offer.cardChargeCents)}</dd></div>
        ) : null}
        <div className="flex justify-between gap-3 border-t border-border pt-1"><dt className="min-w-0">Pay now, for this month</dt><dd className="whitespace-nowrap font-semibold">{formatRand(offer.totalCents)}</dd></div>
        {offer.monthlyTotalCents !== offer.totalCents ? (
          <div className="flex justify-between gap-3"><dt className="min-w-0">Then each month, as set up, next on {formatDate(offer.nextChargeAt)}</dt><dd className="whitespace-nowrap">{formatRand(offer.monthlyTotalCents)}</dd></div>
        ) : (
          <div className="flex justify-between gap-3"><dt className="min-w-0">Then monthly, next on</dt><dd className="whitespace-nowrap">{formatDate(offer.nextChargeAt)}</dd></div>
        )}
      </dl>
      {problem ? <p role="alert" className="mt-4 rounded-control bg-danger-soft p-3 text-sm text-danger">{problem}</p> : null}
      <SafeForm action={payWithNewCard} className="mt-5">
        <input type="hidden" name="m" value={m} />
        <input type="hidden" name="e" value={e} />
        <input type="hidden" name="s" value={s} />
        {fromApp ? <input type="hidden" name="from" value="app" /> : null}
        <PendingButton pendingLabel="Opening the payment page…" className="pressable w-full rounded-control bg-coral px-4 py-3.5 font-bold text-navy">
          Pay {formatRand(offer.totalCents)} with a new card
        </PendingButton>
      </SafeForm>
      <p className="mt-3 text-sm text-muted">
        You enter the card on the payment provider&apos;s secure page; we never see it. By paying, you agree that the new card is used for this
        monthly donation{offer.monthlyTotalCents !== offer.totalCents ? `, ${formatRand(offer.monthlyTotalCents)} each month as you set it up` : ", the same amount each month"}, until you pause or cancel it in your account or the Givezy app.
      </p>
      <p className="mt-4 text-sm text-muted">Need help? <SupportContact />.</p>
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mx-auto max-w-xl rounded-[2rem] border-2 border-border bg-surface p-6 sm:p-8">
      <h1 className="mb-3 font-display text-3xl font-bold text-indigo [text-wrap:balance]">{title}</h1>
      {children}
    </section>
  );
}
