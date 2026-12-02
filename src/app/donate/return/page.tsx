import { noteHeading, thankYouNoteToShow } from "@/lib/charity/thank-you-note";
import type { Metadata } from "next";
import Link from "next/link";
import { SupportContact } from "@/components/legal";
import { KeepChecking } from "./keep-checking";
import { PaidPing } from "@/components/paid-ping";
import { confirmPayment, savedOutcome } from "@/lib/donations/confirm";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { labelOf } from "@/lib/donations/labels";
import { APP_RETURN_LINK, donationReference } from "@/lib/donations/reference";
import { cameFromApp } from "@/lib/donations/return-actions";
import { confirmationAccess } from "@/lib/donations/confirmation-access";
import { platformConfig } from "@/config/platform";
import { FreshLinkForm } from "./fresh-link-form";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { hitRateLimit, ipKeys } from "@/lib/rate-limit";
import { dedicationFrom, dedicationLine } from "@/lib/donations/dedication";
import { SOURCE_PARAM, tagOf } from "@/lib/donations/source";
import { getViewer } from "@/lib/auth";
import { impactLine, impactSource, impactUnitFrom } from "@/lib/charity/impact";
import { cardUpdateFor, monthlyScheduleFor, newCardPath } from "@/lib/donations/new-card";
import { ConfettiBurst } from "@/components/confetti-burst";
import { ClearFormDraft } from "@/components/forms/use-form-draft";
import { currentFocus } from "@/lib/focus-server";
import { loadS18aToComplete } from "@/lib/donations/s18a-complete";
import { missingWords } from "@/lib/donations/s18a-details";
import { S18aDetailsForm } from "@/components/s18a-details-form";
import { botCheckSiteKey } from "@/lib/bot-check";

/**
 * The longest this may run (13/11/2026): checking the payment with the provider can take up to 20 seconds, and the
 * confirmation follows. Anything slower shows "still confirming", never a host error.
 */
export const maxDuration = 60;

// The address carries the donor's credential: never pass it on in a Referer header.
export const metadata: Metadata = { title: "Your donation", referrer: "no-referrer" };

/** The first value of a query parameter, when it is present once or more. */
function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v : undefined;
}

/** Where the gateway sends the donor back. We check the payment ourselves. */
export default async function DonateReturnPage({ searchParams }: PageProps<"/donate/return">) {
  const params = await searchParams;
  // The payment provider adds its own "reference" (the same value) to our address, so a key
  // can arrive twice: take the first.
  const fromParam = first(params.from) === "app";
  const viewer = await getViewer();
  // Came from a charity's own link: the way on stays with that charity, never "Find a charity".
  const focus = await currentFocus();
  const elsewhere = focus ? { href: `/c/${focus}`, label: "Back to the charity's page" } : { href: "/charities", label: "Find a charity" };
  const ref = first(params.reference) ?? "";
  const t = first(params.t);
  // The donor pressed Cancel on the payment provider's page: a payment the provider calls abandoned is closed now
  // (nothing was charged, and it can still become paid if the provider later says otherwise), so the page says
  // "didn't go through" instead of "confirming, please don't pay again". Only with the donor's credential (below).
  const left = first(params.left) === "1";
  // If the payment provider can't be reached, or the result can't be saved yet, say we're still
  // confirming rather than showing an error page. Nothing here says "paid" unless it is saved.
  // Each load can ask the payment provider about the payment, so one visitor gets a generous but
  // limited number of checks (a donor needs about 13); past that the page just says "still confirming".
  // Only the donor (holding the credential from their payment link) may make us ask the payment
  // provider: donation ids are not secret, and the webhook settles every payment anyway. Anyone
  // else sees the saved state only.
  // The link works for platformConfig.confirmationLink.days (23/11/2026). An expired one opens nothing, not even the
  // payment check: the donor's own account still shows the gift, and the page offers a fresh link by email.
  const access = ref ? await confirmationAccess(ref, t) : "none";
  const holdsToken = access === "valid";
  if (access === "expired" && t) {
    // Signed in as the donor who made it: the account's own access applies (row-level security decides), as before.
    const owned = viewer ? Boolean((await (await createClient()).from("donations").select("id").eq("gateway_ref", ref).maybeSingle()).data) : false;
    if (!owned) return <ExpiredLink reference={ref} token={t} signedIn={Boolean(viewer)} />;
  }
  // Per donation: donors behind one shared address (a school's or an office's Wi-Fi) must not block each other.
  // A check that fails counts as limited (never as a free pass to ask the payment provider).
  const limited = holdsToken ? await hitRateLimit("return-check", [`ref:${ref}`, ...ipKeys(clientIp(await headers()))], 40, 10).catch((e) => (console.error(e), true)) : false;
  const outcome = !holdsToken
    ? await savedOutcome(ref)
    : limited
      ? // Past the limit we stop asking the payment provider, but still read what is saved: a gift the
        // webhook has settled shows as paid (or declined), never as "still confirming". If even that can't
        // be read, the page says it is still confirming (with a way to check again), never an error page.
        await savedOutcome(ref).catch((e) => {
          console.error(e);
          return "pending" as const;
        })
      : await confirmPayment(ref, left ? { closeAbandonedBefore: new Date() } : {}).catch((e) => {
          console.error(e);
          return "pending" as const;
        });

  // The donation id is not a secret (charity admins see it), so the donor's details
  // are read only for the signed-in donor (row-level security decides) or for
  // someone holding the credential that came with their payment link.
  const select = "id, recurring_id, amount_cents, contribution_cents, processing_charge_cents, total_charged_cents, paid_at, wants_18a, dedication_kind, dedication_name, campaign_id, came_from, donation_giving_kinds(kind, label), charities(name_en, slug, thank_you_en, impact_en, impact_unit_cents, impact_unit_one, impact_unit_many)";
  let d = null;
  if (ref && outcome !== "not_found") {
    if (holdsToken) {
      d = (await createAdminClient().from("donations").select(select).eq("gateway_ref", ref).maybeSingle()).data;
    } else {
      d = (await (await createClient()).from("donations").select(select).eq("gateway_ref", ref).maybeSingle()).data;
    }
  }
  const charity = d?.charities as unknown as { name_en: string; slug: string; thank_you_en: string | null; impact_en: string | null; impact_unit_cents: number | null; impact_unit_one: string | null; impact_unit_many: string | null } | undefined;
  type LabelRow = { kind: string | null; label: string | null };
  const kindRow = d?.donation_giving_kinds as unknown as LabelRow | LabelRow[] | null | undefined;
  const givingLabel = labelOf(Array.isArray(kindRow) ? kindRow[0] : kindRow);

  // The gift's own saved source decides; the address mark is only an extra hint.
  const fromApp = cameFromApp({ cameFrom: d?.came_from, fromParam });

  // Trying again from the phone app's sheet keeps the way back to the app and the donor's label.
  const retryParams = new URLSearchParams();
  if (fromApp) retryParams.set("from", "app");
  if (givingLabel) retryParams.set("label", givingLabel);
  // A campaign gift tries again for the same campaign (the donate page says if it has ended since).
  if (d?.campaign_id) retryParams.set("campaign", d.campaign_id);
  // A gift from a shared link or the QR poster still counts as one when tried again.
  const tag = tagOf(d?.came_from);
  if (tag) retryParams.set(SOURCE_PARAM, tag);
  // A declined card tries again with the same amount filled in (the donor's own figure, not a secret).
  if (outcome === "failed" && d?.amount_cents) retryParams.set("cents", String(d.amount_cents));
  // A declined first payment of a monthly donation tries again as monthly (the give form starts with it on).
  if (outcome === "failed" && d?.recurring_id) retryParams.set("monthly", "1");
  const retryQuery = retryParams.size ? `?${retryParams}` : "";
  // A new card for a monthly donation ("Update my card"): trying again goes back there, not to a new gift.
  // Only for the donor holding this payment's credential, who is the one the update link was for.
  const cardUpdate = holdsToken && d ? await cardUpdateFor(d.id).catch(() => null) : null;
  const retryHref = cardUpdate ? newCardPath(cardUpdate.recurringId, new Date()) : charity ? `/c/${charity.slug}/donate${retryQuery}` : elsewhere.href;

  if (outcome === "paid" && d && charity) {
    // What this gift pays for, worked out from the charity's own figure (none when it set no figure).
    const unit = impactUnitFrom(charity);
    const paysFor = unit ? impactLine(Number(d.amount_cents), unit, { you: true, monthly: Boolean(d.recurring_id) }) : null;
    // "Add my details after paying": the gift is paid, and its s18A receipt waits for the ID (or registration)
    // number and the address. Only the donor reaches this: the credential, or their own signed-in account.
    const completer = holdsToken ? ({ token: true } as const) : viewer ? { userId: viewer.userId } : null;
    // A failed check is said plainly, never shown as "it will be on your receipt".
    const loaded = d.wants_18a && completer ? await loadS18aToComplete(d.id, completer).catch((e) => (console.error(e), "unavailable" as const)) : null;
    const toComplete = loaded === "unavailable" ? null : loaded;
    const s18aUnchecked = loaded === "unavailable";
    const charityNote = thankYouNoteToShow(charity.thank_you_en);
    // A new monthly donation: when it is next collected (the date saved when it started, never worked out here) and
    // where to pause or cancel it. Left out when it isn't active (say its card can't be used again).
    const schedule = d.recurring_id && !cardUpdate ? await monthlyScheduleFor(d.recurring_id).catch((e) => (console.error(e), "unknown" as const)) : null;
    const newMonthly = schedule === "unknown" || schedule?.active ? { nextChargeAt: schedule === "unknown" ? null : schedule.nextChargeAt } : null;
    return (
      <Result
        tone="paid"
        title="Thank you"
        lead={<>{formatRand(d.amount_cents)} to <bdi>{charity.name_en}</bdi>{d.recurring_id ? ", every month" : ""}</>}
      >
        {/* The gift is confirmed: forget the kept form details, so the next person at this computer starts blank. */}
        <ClearFormDraft formKey={`donate:${charity.slug}`} />
        {/* What the gift does, in the charity's own words (left out when it hasn't written one). */}
        {charity.impact_en?.trim() || paysFor ? (
          <div className="mb-5 rounded-control bg-honey-soft p-4">
            <p className="text-sm font-semibold text-brand">What your gift does</p>
            {paysFor ? <p className="mt-1 font-display text-xl leading-snug text-navy">{paysFor}.</p> : null}
            {charity.impact_en?.trim() ? <p className={paysFor ? "mt-2 text-sm text-navy" : "mt-1 font-display text-xl leading-snug text-navy"}>{charity.impact_en.trim()}</p> : null}
            {paysFor && unit ? <p className="mt-2 text-xs text-muted">{impactSource(charity.name_en, unit)}</p> : null}
          </div>
        ) : null}
        {/* The charity's own thank-you paragraph, under its own label: the same one the confirmation email and the app carry. */}
        {charityNote ? (
          <div className="mb-5 rounded-control border-2 border-honey p-4">
            <p className="text-sm font-semibold text-muted" dir="auto">{noteHeading(charity.name_en)}</p>
            <p className="mt-1 whitespace-pre-line text-navy [overflow-wrap:anywhere]" dir="auto">{charityNote}</p>
          </div>
        ) : null}
        {/* On a phone a long charity name squeezed the amount until "R1 250" broke over two lines, and "Dedication"
            broke mid-word (24/11/2026). Amounts and labels now never wrap; the long text beside them does. */}
        <dl className="space-y-1.5 rounded-control border-2 border-border p-4 text-[15px] tabular-nums">
          <div className="flex justify-between gap-3"><dt className="min-w-0 [overflow-wrap:anywhere]">Donation to <bdi>{charity.name_en}</bdi></dt><dd className="shrink-0 whitespace-nowrap font-semibold">{formatRand(d.amount_cents)}</dd></div>
          {Number(d.contribution_cents) > 0 ? (
            <div className="flex justify-between gap-3"><dt className="min-w-0">Contribution to Givezy</dt><dd className="shrink-0 whitespace-nowrap">{formatRand(d.contribution_cents)}</dd></div>
          ) : null}
          {Number(d.processing_charge_cents) > 0 ? (
            <div className="flex justify-between gap-3"><dt className="min-w-0">Card charge you covered</dt><dd className="shrink-0 whitespace-nowrap">{formatRand(d.processing_charge_cents)}</dd></div>
          ) : null}
          <div className="flex justify-between gap-3 border-t border-border pt-1"><dt className="shrink-0">Paid</dt><dd className="min-w-0 text-right"><span className="whitespace-nowrap">{formatRand(d.total_charged_cents)}</span> on <span className="whitespace-nowrap">{formatDate(d.paid_at!)}</span></dd></div>
          <div className="flex justify-between gap-3"><dt className="shrink-0">Reference</dt><dd className="min-w-0 font-mono [overflow-wrap:anywhere]">{donationReference(d.id)}</dd></div>
          {dedicationFrom(d.dedication_kind, d.dedication_name) ? (
            <div className="flex justify-between gap-3">
              <dt className="shrink-0">Dedication</dt>
              <dd className="min-w-0 text-right [overflow-wrap:anywhere]" dir="auto">{dedicationLine(dedicationFrom(d.dedication_kind, d.dedication_name)!)}</dd>
            </div>
          ) : null}
        </dl>
        {cardUpdate ? (
          <p className="mt-3 rounded-control bg-honey-soft p-3 text-sm text-navy">
            {cardUpdate.active
              ? `Your new card is saved for your monthly donation, which carries on as before${cardUpdate.nextChargeAt ? `. Next on ${formatDate(cardUpdate.nextChargeAt)}` : ""}.`
              : "This month's donation is paid. Your monthly donation is not active, so nothing more will be collected."}
          </p>
        ) : null}
        {newMonthly ? (
          <p className="mt-3 rounded-control bg-honey-soft p-3 text-sm text-navy">
            {newMonthly.nextChargeAt ? `Next collection on ${formatDate(newMonthly.nextChargeAt)}. ` : null}
            You can pause or cancel it at any time in your account, under Your monthly donations.
          </p>
        ) : null}
        {toComplete ? (
          <section aria-labelledby="add-s18a" className="mt-5 space-y-3 rounded-control border-2 border-brand bg-honey-soft p-4">
            <h2 id="add-s18a" className="font-display text-xl font-bold text-indigo">Add your s18A details</h2>
            <S18aDetailsForm
              donationId={d.id}
              token={holdsToken ? t : undefined}
              donorType={toComplete.donorType}
              missing={toComplete.missing}
              intro={`Your gift is paid. For your s18A receipt we still need ${missingWords(toComplete.missing)}. Add ${toComplete.missing.length > 1 ? "them" : "it"} now, or later from your account${d.recurring_id ? ". They are used for your future monthly donations too" : ""}. Until then this gift can't go on your s18A receipt.`}
            />
          </section>
        ) : null}
        <p className="mt-3 text-sm text-muted">
          A confirmation is on its way to your email.{" "}
          {d.wants_18a && s18aUnchecked ? "We couldn't check your s18A details just now. You can add them later from your account." : null}
          {d.wants_18a && !toComplete && !s18aUnchecked ? "This donation will be on your annual s18A receipt after the tax year closes." : null}
        </p>
        {givingLabel ? (
          <p className="mt-2 text-sm text-muted">
            Labelled &quot;<bdi>{givingLabel}</bdi>&quot; in your records.
          </p>
        ) : null}
        {fromApp ? (
          <a href={APP_RETURN_LINK} className="pressable mt-5 block rounded-control bg-brand px-4 py-3.5 text-center font-bold text-brand-contrast">
            Back to the Givezy app
          </a>
        ) : null}
        <p className="mt-6 flex flex-wrap gap-3">
          {viewer ? (
            <Link href="/account" className="inline-flex min-h-12 items-center rounded-full bg-brand px-5 font-semibold text-brand-contrast transition-colors hover:bg-navy">See your giving</Link>
          ) : (
            // A first-time donor isn't signed in: show where this gift is kept, the same way the account page puts it.
            <Link href="/login?next=%2Faccount" className="inline-flex min-h-12 items-center rounded-full bg-brand px-5 font-semibold text-brand-contrast transition-colors hover:bg-navy">See this gift in your account</Link>
          )}
          <Link href={`/c/${charity.slug}`} className="inline-flex min-h-12 max-w-full items-center rounded-full border-2 border-outline px-5 py-2 text-left font-semibold text-brand transition-colors hover:border-brand"><span className="break-words">Back to <bdi>{charity.name_en}</bdi></span></Link>
        </p>
        {viewer ? null : <p className="mt-2 text-sm text-muted">Sign in with the same email address you gave with.</p>}
      </Result>
    );
  }
  if (outcome === "paid") {
    // Paid, but we can't show whose it is: no amounts, no giving choice.
    return (
      <Result tone="paid" title="Thank you">
        <p>Your payment went through. A confirmation is on its way to your email.</p>
        <p className="mt-2 text-sm text-muted">To see the details, open the link from your payment or sign in with the email you gave with.</p>
        {fromApp ? (
          <a href={APP_RETURN_LINK} className="pressable mt-5 block rounded-control bg-brand px-4 py-3.5 text-center font-bold text-brand-contrast">
            Back to the Givezy app
          </a>
        ) : null}
        <Link href={elsewhere.href} className="mt-3 inline-block font-semibold text-brand underline underline-offset-4">{elsewhere.label}</Link>
      </Result>
    );
  }
  if (outcome === "failed") {
    return (
      <Result tone="failed" title="Payment didn't go through">
        <p>
          <strong className="font-semibold text-navy">Nothing was charged{cardUpdate ? " and your monthly donation is unchanged" : ""}.</strong> This usually means the card was declined or the payment page was closed. You can try again with the same card or a different one.
        </p>
        {fromApp ? (
          <a href={APP_RETURN_LINK} className="pressable mt-5 block rounded-control bg-brand px-4 py-3.5 text-center font-bold text-brand-contrast">
            Back to the Givezy app
          </a>
        ) : (
          <Link href={retryHref} className="pressable mt-5 inline-block rounded-control bg-brand px-6 py-3 font-bold text-brand-contrast">
            Try again
          </Link>
        )}
        <p className="mt-4 text-sm text-muted">Need help: <HelpLine /></p>
      </Result>
    );
  }
  if (outcome === "review") {
    return (
      <Result tone="wait" title="We're checking this payment">
        {/* Says what may have happened to the money, once (fresh review, 25/11/2026: it repeated itself and said nothing about the card). */}
        <p>Your card may have been charged, but something about this payment needs a person on our team to check it before the gift goes through. <strong className="font-semibold text-navy">Please don&apos;t pay again.</strong></p>
        <p className="mt-3 text-sm text-muted">Questions in the meantime: <HelpLine /></p>
        <p className="mt-4 flex flex-wrap gap-4 text-sm">
          <Link href={elsewhere.href} className="font-semibold text-brand underline underline-offset-4">{elsewhere.label}</Link>
          <Link href="/account" className="font-semibold text-brand underline underline-offset-4">Your account</Link>
        </p>
      </Result>
    );
  }
  if (outcome === "reversed") {
    return (
      <Result tone="neutral" title="This donation was refunded">
        <p>The money went back to your card, so nothing is owed on this donation. The confirmation email you got for it no longer applies.</p>
        {charity ? <Link href={`/c/${charity.slug}`} className="mt-4 inline-block font-semibold text-brand underline underline-offset-4">Back to <bdi>{charity.name_en}</bdi></Link> : <Link href={elsewhere.href} className="mt-4 inline-block font-semibold text-brand underline underline-offset-4">{elsewhere.label}</Link>}
        <p className="mt-4 text-sm text-muted">Questions: <HelpLine /></p>
      </Result>
    );
  }
  if (outcome === "pending") {
    return (
      <Result tone="wait" title="We're confirming your payment">
        <p>This can take a minute. Please don&apos;t pay again.</p>
        {/* The reference only for whoever may see the gift (d is read only for the donor). */}
        <KeepChecking retryHref={retryHref} fromApp={fromApp} reference={d ? donationReference(d.id) : undefined} />
        {d ? <p className="mt-4 text-sm text-muted">Your reference: <span className="font-mono">{donationReference(d.id)}</span></p> : null}
        <p className={`${d ? "mt-2" : "mt-4"} text-sm text-muted`}>Need help: <HelpLine /></p>
      </Result>
    );
  }
  return (
    <Result tone="neutral" title="Donation not found">
      <p className="text-sm text-muted">
        We couldn&apos;t find that donation. If you didn&apos;t finish on the payment page, nothing was charged and you can give again. If money left your account, send us the date and the amount and we&apos;ll find it: <HelpLine />
      </p>
      <Link href={elsewhere.href} className="mt-4 inline-block font-semibold text-brand underline underline-offset-4">{focus ? "Give again" : elsewhere.label}</Link>
    </Result>
  );
}

/**
 * An expired donation link (decided 23/11/2026): what happened, that nothing was changed, and one way on, a fresh link
 * sent to the email the gift was made with. Signing in is the other way, and a person to reach.
 */
function ExpiredLink({ reference, token, signedIn }: { reference: string; token: string; signedIn: boolean }) {
  const days = platformConfig.confirmationLink.days;
  return (
    <Result tone="expired" title="This link has expired">
      <p>
        For your safety, the link to a donation works for {days} days. <strong className="font-semibold text-navy">Nothing was changed</strong>: your donation and its s18A details are as they were.
      </p>
      <FreshLinkForm reference={reference} token={token} botCheckKey={botCheckSiteKey()} />
      <p className="mt-5 text-sm text-muted">
        {signedIn ? (
          <>This donation isn&apos;t on the account you&apos;re signed in to. Sign in with the email you gave with to see it there.</>
        ) : (
          <>
            You can also{" "}
            <Link href="/login?next=%2Faccount" className="font-semibold text-brand underline underline-offset-4">sign in</Link>{" "}
            with the email you gave with to see all your giving and add any s18A details.
          </>
        )}
      </p>
      <p className="mt-2 text-sm text-muted">Need help: <HelpLine /></p>
    </Result>
  );
}

/** A person to reach: the support address once there is one. */
function HelpLine() {
  return <><SupportContact />.</>;
}

/**
 * The page's one card, the same for every outcome (style guide: done, waiting, wrong). A paid gift gets the
 * logo's splash and the amount in large type; a failed one a calm card icon (the words carry it, never a red
 * headline); waiting a soft clock.
 */
function Result({ tone, title, lead, children }: { tone: "paid" | "failed" | "wait" | "neutral" | "expired"; title: string; lead?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="relative mx-auto mt-2 max-w-xl overflow-hidden rounded-[2rem] border-2 border-border bg-surface p-6 shadow-[0_24px_48px_rgba(9,37,119,0.08)] sm:mt-6 sm:p-9">
      {tone === "paid" ? <ConfettiBurst /> : null}
      {tone === "paid" ? (
        <PaidPing />
      ) : tone === "wait" ? (
        <span aria-hidden className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-honey-soft">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-brand">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
        </span>
      ) : tone === "expired" ? (
        <span aria-hidden className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-honey-soft">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" className="stroke-brand">
            <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
            <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2" />
          </svg>
        </span>
      ) : tone === "failed" ? (
        <span aria-hidden className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-soft">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" className="stroke-danger">
            <rect x="3" y="6" width="18" height="12" rx="2.5" />
            <path d="M3 10h18M7 15h3" />
          </svg>
        </span>
      ) : null}
      <h1 className="relative text-[clamp(1.875rem,5vw,2.5rem)] leading-[1.05]">{title}</h1>
      {lead ? <p className="mt-1 font-display text-[clamp(1.375rem,4vw,1.75rem)] font-bold leading-snug text-navy">{lead}</p> : null}
      <div className="relative mt-4 space-y-1 [&>p]:leading-relaxed">{children}</div>
    </section>
  );
}
