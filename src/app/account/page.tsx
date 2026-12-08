import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/badge";
import { Splash } from "@/components/splash";
import { Character } from "@/components/character";
import { BilingualName } from "@/components/bilingual-name";
import { requireViewer } from "@/lib/auth";
import { formatDate, taxYearFor, taxYearLabel, taxYearName } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { AGREED_CHARGE_COLUMNS, chargeChangedNow, isMissingColumnError, monthlyChargeOf } from "@/lib/donations/agreed-card-charge";
import { MonthlyButton } from "./monthly-button";
import { isMonthlyChange, monthlyResult as monthlyResultFor, RESUME_REFUSED_HELD } from "@/lib/donations/monthly-result";
import { MonthlyIdForm } from "./monthly-id-form";
import { needsIdNudge, type SourceDetails } from "@/lib/donations/monthly-id-nudge";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTaxPack } from "@/lib/tax-pack/load";
import type { TaxPack } from "@/lib/tax-pack/build";
import { cardChargeChangedWords, DECLINED_REASON, DISPUTE_HELD_WORDS, NEW_CARD_NOT_REUSABLE } from "@/lib/donations/monthly-reasons";
import { SupportContact } from "@/components/legal";
import { offerFor } from "@/lib/donations/card-charge-choice";
import { AGREE_LABEL, CHARGE_ASK_TITLE, chargeAskWords, chargeDoneWords, chargeRefusedWords, STOP_LABEL, stopConfirmWords, stopHintWords } from "@/lib/donations/card-charge-words";
import { CardChargeChoice, CardChargeUndo } from "./card-charge-buttons";
import { listS18aToComplete, type GiftNeedingS18a } from "@/lib/donations/s18a-complete";
import { missingWords } from "@/lib/donations/s18a-details";
import { S18aDetailsForm } from "@/components/s18a-details-form";

export const metadata: Metadata = { title: "Account", robots: { index: false, follow: false } };

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const viewer = await requireViewer();
  const { denied, monthly: monthlyResult, m: changedId, receipt: receiptResult, charge: chargeResult, u: undoParam } = await searchParams;

  // Only the receipts that belong to this person as a donor (not every receipt
  // of a charity they manage).
  const supabase = await createClient();
  const { data: myDonors, error: donorsError } = await supabase.from("donors").select("id").eq("user_id", viewer.userId);
  const donorIds = (myDonors ?? []).map((d) => d.id as string);
  const { data: receipts, error: receiptsError } = donorIds.length
    ? await supabase
        .from("s18a_receipts")
        .select("id, tax_year, amount_cents, issued_at, status, pdf_path, reference:details->>receipt_reference, charity_name:details->charity->>legal_name_en")
        .in("donor_id", donorIds)
        .order("issued_at", { ascending: false })
    : { data: [], error: null };

  type MonthlyRow = {
    id: string;
    amount_cents: number | string;
    contribution_cents: number | string;
    covers_card_charge: boolean | null;
    /** The card charge agreed when it was set up, and whether the rates have changed since (07/12/2026). */
    card_charge_cents?: number | string | null;
    card_charge_changed_at?: string | null;
    status: string;
    next_charge_at: string | null;
    card_last4: string | null;
    ended_reason: string | null;
    failed_attempts: number;
    held_reason: string | null;
    wants_18a: boolean;
    first_donation_id: string | null;
    id_number_carry_last4: string | null;
    charities: { name_en: string; slug: string } | { name_en: string; slug: string }[] | null;
  };
  const readMonthly = (extra: string) =>
    supabase
      .from("recurring_donations")
      .select(`id, amount_cents, contribution_cents, covers_card_charge, status, next_charge_at, card_last4, ended_reason, failed_attempts, held_reason, wants_18a, first_donation_id, id_number_carry_last4, charities(name_en, slug)${extra}`)
      .in("donor_id", donorIds)
      .in("status", ["active", "paused", "failed"])
      .order("created_at", { ascending: false });
  // The agreed card charge's columns come with a database change (07/12/2026): until it has run, read without them.
  let monthlyRead = donorIds.length ? await readMonthly(`, ${AGREED_CHARGE_COLUMNS}`) : { data: [], error: null };
  if (donorIds.length && monthlyRead.error && isMissingColumnError(monthlyRead.error)) monthlyRead = await readMonthly("");
  const monthlyGifts = monthlyRead.data as unknown as MonthlyRow[] | null;
  const monthlyError = monthlyRead.error;
  // A section that could not be read says so, rather than looking empty (nothing changed; a refresh tries again).
  const receiptsFailed = Boolean(donorsError || receiptsError);
  const monthlyFailed = Boolean(donorsError || monthlyError);

  // Which live s18A monthly donations still carry only an income tax number (set up before 03/11/2026), so
  // the card can ask for the SA ID number. The details every new monthly gift is copied from are read on
  // the server for this person's own monthly donations only; only whether an ID number is there is used.
  const sourceIds = (monthlyGifts ?? []).filter((m) => m.wants_18a && (m.status === "active" || m.status === "paused")).map((m) => m.first_donation_id as string | null).filter((x): x is string => Boolean(x));
  const sourceDetails = new Map<string, SourceDetails>();
  if (sourceIds.length) {
    const { data } = await createAdminClient().from("donation_checkout_details").select("donation_id, donor_type, id_number_encrypted, tax_reference_encrypted, address_line1, erased_at").in("donation_id", sourceIds);
    for (const d of data ?? []) sourceDetails.set(d.donation_id as string, d);
  }

  // This tax year's gifts, from the same reading as the tax pack (paid donations only, Johannesburg dates).
  const thisYear = taxYearFor(new Date());
  let giving: TaxPack | null | "unavailable" = null;
  try {
    giving = await loadTaxPack(viewer.userId, thisYear);
  } catch (e) {
    console.error(e);
    giving = "unavailable";
  }
  const recent = giving && giving !== "unavailable" ? [...giving.lines].reverse().slice(0, 5) : [];

  // Gifts paid with "Add my details after paying" whose s18A details are still to come (decided 04/11/2026).
  let needS18a: GiftNeedingS18a[] | "unavailable" = [];
  try {
    needS18a = await listS18aToComplete(viewer.userId);
  } catch (e) {
    console.error(e);
    needS18a = "unavailable";
  }

  return (
    // full-bleed: the header band runs edge to edge, like a charity's dashboard (see globals.css).
    <div className="full-bleed overflow-x-clip">
      <header className="relative overflow-hidden border-b-2 border-border bg-honey-soft">
        {/* The logo's splash, whole, in the space kept free beside the badges (laptops only). */}
        <Splash className="absolute right-[max(1.5rem,calc(50%-36rem))] top-1/2 hidden h-auto w-20 -translate-y-1/2 sm:block" />
        <div className="relative mx-auto flex max-w-[75rem] flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 py-6 sm:px-6">
          <div className="min-w-0 space-y-1">
            <h1 className="font-display text-[clamp(1.75rem,4vw,2.5rem)] font-extrabold leading-tight text-indigo">Your account</h1>
            <p className="break-all text-[15px] text-muted">{viewer.email}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:mr-24">
            <Badge>Donor</Badge>
            {viewer.managedCharityIds.length > 0 ? <Badge tone="brand">Charity admin</Badge> : null}
            {viewer.isPlatformAdmin ? <Badge tone="success">Givezy admin</Badge> : null}
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-6 sm:px-6 sm:py-8">
      {monthlyResult === "done" ? <p role="status" className="rounded-control bg-success-soft p-3 text-sm text-success">Your monthly donation has been updated.</p> : null}
      {isMonthlyChange(monthlyResult) ? (() => {
        // What just happened, the way to take it back, and what happens next (the dashboard's pattern).
        const changed = typeof changedId === "string" ? (monthlyGifts ?? []).find((g) => g.id === changedId) : undefined;
        const changedCharity = changed ? ((Array.isArray(changed.charities) ? changed.charities[0] : changed.charities) as { name_en: string } | null) : null;
        const r = monthlyResultFor(monthlyResult, changed?.status === "active" && changed.next_charge_at ? formatDate(changed.next_charge_at) : null);
        // Only offer the way back while the donation is in the state this change left it in.
        const canUndo = r.undo && changed && changed.status === (monthlyResult === "paused" ? "paused" : "active") && !changed.held_reason;
        return (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-success-soft p-3 text-sm text-success">
            <p className="min-w-0">
              <span className="font-semibold">{r.lead}{changedCharity ? <> to <bdi>{changedCharity.name_en}</bdi></> : null}{r.end}</span> {r.next}
            </p>
            {canUndo && r.undo && changed ? <MonthlyButton id={changed.id} status={r.undo.status} label={r.undo.label} /> : null}
          </div>
        );
      })() : null}
      {typeof chargeResult === "string" ? (() => {
        // The card charge question's answer (07/12/2026): what happened, Undo right after agreeing, or why nothing changed.
        const changed = typeof changedId === "string" ? (monthlyGifts ?? []).find((g) => g.id === changedId) : undefined;
        const charity = changed ? ((Array.isArray(changed.charities) ? changed.charities[0] : changed.charities) as { name_en: string } | null) : null;
        if ((chargeResult === "agreed" || chargeResult === "stopped" || chargeResult === "undone") && changed) {
          const next = changed.status === "active" && changed.next_charge_at ? formatDate(changed.next_charge_at) : null;
          return (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-success-soft p-3 text-sm text-success">
              <p className="min-w-0" dir="auto">{chargeDoneWords(chargeResult, formatRand(monthlyTotal(changed)), charity?.name_en ?? null, next)}</p>
              {chargeResult === "agreed" && undoParam !== "0" ? <CardChargeUndo id={changed.id} /> : null}
            </div>
          );
        }
        return <p role="status" className="rounded-control bg-warning-soft p-3 text-sm text-warning">{chargeRefusedWords(chargeResult)}{chargeResult === "too_late" ? <> <HelpLine /></> : null}</p>;
      })() : null}
      {receiptResult === "unavailable" ? <p role="status" className="rounded-control bg-warning-soft p-3 text-sm text-warning">That s18A receipt isn&apos;t available. It may have been withdrawn or not be ready yet. Your receipts are listed below.</p> : null}
      {monthlyResult === "error" ? <p role="status" className="rounded-control bg-danger-soft p-3 text-sm text-danger">We couldn&apos;t change that monthly donation. Please try again.</p> : null}
      {monthlyResult === "held" ? <p role="status" className="rounded-control bg-warning-soft p-3 text-sm text-warning">{RESUME_REFUSED_HELD} <HelpLine /></p> : null}
      {denied ? (
        <div className="space-y-2 rounded-control bg-danger-soft p-3 text-sm text-danger">
          <p>You don&apos;t have access to that page with this account{viewer.email ? ` (${viewer.email})` : ""}.</p>
          <p>If you were invited to help run a charity, sign in with the email address the invitation was sent to.</p>
          <form action="/auth/signout" method="post"><button className="underline">Sign out</button></form>
        </div>
      ) : null}
      {/* What a donor came for first: what they gave this tax year, and the latest gifts. */}
      <section aria-labelledby="your-giving" className="space-y-4 rounded-card border-2 border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="your-giving" className="font-display text-xl font-bold text-indigo">Your giving</h2>
          <span className="text-sm text-muted">{taxYearName(thisYear)} tax year so far</span>
        </div>
        {giving === "unavailable" ? (
          <p role="status" className="rounded-control bg-warning-soft p-3 text-sm text-warning">
            We couldn&apos;t load your gifts just now. Nothing was changed. Refresh the page to try again.
          </p>
        ) : giving && giving.lines.length > 0 ? (
          <>
            <div className="flex flex-col gap-1">
              <span className="font-display text-[2.5rem] font-extrabold leading-none tabular-nums text-navy">{formatRand(giving.totalCents)}</span>
              <span className="text-sm text-muted">
                {giving.lines.length === 1 ? "1 gift" : `${giving.lines.length} gifts`} to{" "}
                {giving.byCharity.length === 1 ? "1 charity" : `${giving.byCharity.length} charities`}
              </span>
            </div>
            <ul className="divide-y divide-border border-y border-border">
              {recent.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-4 py-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold" dir="auto">{g.charityName}</span>
                    <span className="text-sm text-muted">{formatDate(g.paidAt)}{g.monthly ? " · Monthly" : ""}</span>
                  </span>
                  <span className="shrink-0 font-bold tabular-nums">{formatRand(g.cents)}</span>
                </li>
              ))}
            </ul>
            <Link href={`/account/tax-pack/${thisYear}`} className="inline-flex min-h-11 items-center font-bold text-brand underline underline-offset-4">
              {giving.lines.length > recent.length ? `See all ${giving.lines.length} gifts in your tax pack` : "See your tax pack"}
            </Link>
          </>
        ) : (
          <div className="space-y-2">
            {/* A first-time donor's empty page: the first-gift heart (placement map, 06/12/2026). Left out when they
                have s18A receipts from earlier years, which carry the receipt heart instead: one character a page. */}
            {receipts && receipts.length > 0 ? null : <Character name="heart-first-gift" className="w-24 sm:w-28" />}
            <p className="text-muted">No gifts yet this tax year. Gifts made with this email address show here.</p>
            <Link href="/charities" className="inline-flex min-h-11 items-center font-bold text-brand underline underline-offset-4">Find a charity</Link>
          </div>
        )}
      </section>

      {needS18a === "unavailable" ? (
        <section className="space-y-2 rounded-card border-2 border-border bg-surface p-5 sm:p-6">
          <h2 className="font-display text-xl font-bold text-indigo">s18A details still needed</h2>
          <p className="text-sm text-muted" role="status">We couldn&apos;t check whether any of your gifts still need s18A details. Nothing was changed. Refresh the page to try again.</p>
        </section>
      ) : needS18a.length > 0 ? (
        <section id="s18a-details" aria-labelledby="s18a-needed" className="space-y-3 rounded-card border-2 border-brand bg-surface p-5 sm:p-6">
          <h2 id="s18a-needed" className="font-display text-xl font-bold text-indigo">s18A details still needed</h2>
          <p className="text-sm text-muted">
            You asked for an s18A receipt and chose to add your details after paying. Until you add them, {needS18a.length === 1 ? "this gift" : "these gifts"} can&apos;t go on your s18A receipt. Receipts are issued after the tax year ends on the last day of February.
          </p>
          <ul className="space-y-3">
            {needS18a.map((g) => (
              <li key={g.id} className="rounded-control border-2 border-border p-3 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold" dir="auto">{g.charityName}</span>
                    <span className="text-muted">{formatDate(g.paidAt)}{g.recurringId ? " · Monthly" : ""}</span>
                  </span>
                  <span className="shrink-0 font-bold tabular-nums">{formatRand(g.amountCents)}</span>
                </div>
                <p className="mt-1 text-navy">Still needed: {missingWords(g.missing)}.{g.recurringId ? " Saving them covers this monthly donation's other gifts too." : ""}</p>
                <details className="mt-2">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold text-brand underline underline-offset-4">Add my details</summary>
                  <div className="mt-2">
                    <S18aDetailsForm donationId={g.id} donorType={g.donorType} missing={g.missing} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {monthlyFailed ? (
        <section className="rounded-card border-2 border-border bg-surface p-5 sm:p-6 space-y-2">
          <h2 className="font-display text-xl font-bold text-indigo">Your monthly donations</h2>
          <p className="text-sm text-muted" role="status">We couldn&apos;t load your monthly donations just now. Nothing was changed. Refresh the page to try again.</p>
        </section>
      ) : monthlyGifts && monthlyGifts.length > 0 ? (
        <section className="rounded-card border-2 border-border bg-surface p-5 sm:p-6 space-y-3">
          <h2 className="font-display text-xl font-bold text-indigo">Your monthly donations</h2>
          <ul className="space-y-2">
            {monthlyGifts.map((m) => {
              const charity = (Array.isArray(m.charities) ? m.charities[0] : m.charities) as { name_en: string; slug: string } | null;
              return (
                <li key={m.id} className="rounded-control border-2 border-border p-3 text-sm">
                  <p className="font-medium">{charity ? <Link href={`/c/${charity.slug}`} className="underline underline-offset-4"><bdi>{charity.name_en}</bdi></Link> : "Charity"}: {formatRand(monthlyTotal(m))} a month</p>
                  <p className="text-muted">
                    {m.status === "active" && m.failed_attempts > 0 ? "Your card was declined this month. We'll try it again, or you can put in a new card. " : null}
                    {m.status === "active" && m.next_charge_at ? `${m.failed_attempts > 0 ? "Next try" : "Next payment"} on ${formatDate(m.next_charge_at)}` : null}
                    {m.status === "paused" ? (m.held_reason ? "Paused by Givezy" : "Paused. Nothing is collected until you resume.") : null}
                    {m.status === "failed" ? (m.ended_reason === NEW_CARD_NOT_REUSABLE ? "Stopped: the card you put in can't be used for monthly payments. Start a new monthly donation on the charity's page to carry on." : "Stopped: we could not collect it from your card. Put in a new card to carry it on.") : null}
                    {m.card_last4 && m.status !== "failed" ? ` · Card ending ${m.card_last4}` : null}
                  </p>
                  {m.status === "paused" && m.held_reason ? (
                    // Held by Givezy for a disputed payment (07/12/2026): why, that nothing is charged, and how to reach a person, instead of Resume.
                    <p className="mt-2 rounded-control bg-warning-soft p-3 text-warning">{DISPUTE_HELD_WORDS} <HelpLine /></p>
                  ) : null}
                  {(m.status === "active" || m.status === "paused") ? (() => {
                    // The rates changed since they agreed (07/12/2026): still the agreed amount until they choose, said
                    // plainly, with the choice. With no rates known to work out the new amount, only the plain note.
                    const offer = offerFor(m);
                    if (offer) {
                      const charityName = charity?.name_en ?? null;
                      const contribution = Number(m.contribution_cents);
                      const [said, until] = chargeAskWords({
                        gift: formatRand(Number(m.amount_cents)),
                        contribution: contribution > 0 ? formatRand(contribution) : null,
                        agreedCharge: formatRand(offer.agreedChargeCents),
                        todayCharge: formatRand(offer.todayChargeCents),
                        agreedTotal: formatRand(offer.agreedTotalCents),
                        newTotal: formatRand(offer.newTotalCents),
                        withoutCoverTotal: formatRand(offer.withoutCoverTotalCents),
                      });
                      return (
                        <div className="mt-2 space-y-2 rounded-control bg-honey-soft p-3">
                          <p className="font-display font-bold text-indigo">{CHARGE_ASK_TITLE}</p>
                          <p>{said}</p>
                          <p>{until}</p>
                          <CardChargeChoice
                            id={m.id}
                            agreeLabel={AGREE_LABEL(formatRand(offer.newTotalCents))}
                            agreeSeen={offer.newTotalCents}
                            stopLabel={STOP_LABEL}
                            stopSeen={offer.withoutCoverTotalCents}
                            stopConfirm={stopConfirmWords(formatRand(offer.withoutCoverTotalCents), charityName)}
                          />
                          <p className="text-muted" dir="auto">{stopHintWords(formatRand(offer.withoutCoverTotalCents), charityName)}</p>
                        </div>
                      );
                    }
                    return chargeChangedNow(m) ? <p className="mt-2 rounded-control bg-honey-soft p-3">{cardChargeChangedWords(formatRand(monthlyTotal(m)))}</p> : null;
                  })() : null}
                  <div className="mt-2 flex flex-wrap gap-3">
                    {(m.status === "failed" && m.ended_reason === DECLINED_REASON) || (m.status === "active" && m.failed_attempts > 0) ? (
                      <Link href={`/monthly/new-card?m=${m.id}`} className="pressable inline-flex min-h-11 items-center rounded-full bg-brand px-4 py-1.5 text-sm font-semibold text-brand-contrast">
                        Update card
                      </Link>
                    ) : null}
                    {m.status === "active" ? <MonthlyButton id={m.id} status="paused" label="Pause" /> : null}
                    {m.status === "paused" && !m.held_reason ? <MonthlyButton id={m.id} status="active" label="Resume" /> : null}
                    {m.status === "failed" ? (
                      <MonthlyButton id={m.id} status="cancelled" from="failed" label="Remove" confirmText="Remove this stopped monthly donation? You won't be able to put in a new card for it afterwards." />
                    ) : (
                      <MonthlyButton id={m.id} status="cancelled" label="Cancel monthly donation" danger confirmText="Cancel this monthly donation for good? We will forget your card and collect nothing more." />
                    )}
                  </div>
                  {needsIdNudge(m, m.first_donation_id ? sourceDetails.get(m.first_donation_id) : null) ? <MonthlyIdForm id={m.id} /> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="rounded-card border-2 border-border bg-surface p-5 sm:p-6 space-y-3">
        {/* The receipt heart beside the list (placement map, 06/12/2026): only when there are receipts, never on the receipt itself. */}
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-xl font-bold text-indigo">Your s18A receipts</h2>
          {!receiptsFailed && receipts && receipts.length > 0 ? <Character name="heart-receipt" className="w-16 shrink-0 sm:w-20" float={false} /> : null}
        </div>
        {receiptsFailed ? (
          <p className="text-sm text-muted" role="status">We couldn&apos;t load your s18A receipts just now. Nothing was changed. Refresh the page to try again.</p>
        ) : receipts && receipts.length > 0 ? (
          <ul className="space-y-2">
            {receipts.map((r) => (
              <li key={r.id} className="rounded-control border-2 border-border p-3 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{r.reference}</p>
                    <p className="text-muted"><bdi>{r.charity_name}</bdi></p>
                    <p className="text-muted">{taxYearLabel(r.tax_year)}</p>
                    <p className="text-muted">Issued {formatDate(r.issued_at)}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-medium">{formatRand(r.amount_cents)}</p>
                    {r.status === "void" ? (
                      <Badge tone="warning">Withdrawn</Badge>
                    ) : r.pdf_path ? (
                      <Link href={`/receipts/${r.id}`} prefetch={false} className="text-brand underline">Download PDF</Link>
                    ) : (
                      <span className="text-muted">PDF on its way</span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">
            Your s18A receipts appear here once a tax year closes, one for each charity you gave to with a receipt.
            Sign in with the same email address you gave with.
          </p>
        )}
      </section>

      <section className="rounded-card border-2 border-border bg-surface p-5 sm:p-6 space-y-2">
        <h2 className="font-display text-xl font-bold text-indigo">Tax packs</h2>
        <p className="text-sm text-muted">Every donation in a tax year, what goes on s18A receipts, and the totals. Save it as a PDF or a spreadsheet for your tax return.</p>
        <ul className="flex flex-wrap gap-2">
          {[0, 1, 2].map((back) => {
            const year = taxYearFor(new Date()) - back;
            return (
              <li key={year}>
                <Link href={`/account/tax-pack/${year}`} className="inline-flex min-h-11 items-center rounded-control border border-brand px-4 text-sm font-semibold text-brand">
                  {taxYearName(year)} tax year{back === 0 ? " so far" : ""}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {viewer.managedCharityIds.length > 0 || viewer.isPlatformAdmin ? (
        <section className="rounded-card border-2 border-border bg-surface p-5 sm:p-6 space-y-3">
          <h2 className="font-display text-xl font-bold text-indigo">Manage</h2>
          {viewer.charities.map((c) => (
            <Link key={c.id} href={`/charity-admin/${c.id}`} className="block rounded-control border-2 border-border p-3">
              <BilingualName en={c.name_en} />
            </Link>
          ))}
          {viewer.managedCharityIds.length > 0 && viewer.charities.length === 0 ? (
            <Link href="/charity-admin" className="block rounded-control border-2 border-border p-3">
              Your charities (you&apos;ll be asked for your authenticator code)
            </Link>
          ) : null}
          {viewer.isPlatformAdmin ? (
            <Link href="/admin" className="block rounded-control border-2 border-border p-3">
              Givezy admin
            </Link>
          ) : null}
        </section>
      ) : null}

      <Link href="/account/data" className="block rounded-card border-2 border-border bg-surface p-5 text-sm transition hover:border-brand">
        <span className="font-display text-lg font-bold text-indigo">Your information</span>
        <span className="block text-muted">Download it, or ask us to correct or delete it</span>
      </Link>

      <form action="/auth/signout" method="post">
        <button className="inline-flex min-h-11 items-center text-sm text-muted underline">Sign out</button>
      </form>
      </div>
    </div>
  );
}

/** How to reach a person, under a problem: the shared contact line (email, and WhatsApp when there is one). */
function HelpLine() {
  return <>Questions: <SupportContact />.</>;
}

/**
 * What each month collects: the gift, the contribution to Givezy and, when the donor chose to cover it, the card
 * charge they agreed to (07/12/2026; today's for one set up before that was saved), as the monthly run collects it.
 */
function monthlyTotal(m: { amount_cents: number | string; contribution_cents: number | string; covers_card_charge?: boolean | null; card_charge_cents?: number | string | null }): number {
  return Number(m.amount_cents) + Number(m.contribution_cents) + monthlyChargeOf(m).cents;
}
