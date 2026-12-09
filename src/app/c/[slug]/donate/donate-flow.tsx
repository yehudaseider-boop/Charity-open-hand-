"use client";

import { SOURCE_PARAM, type SourceTag } from "@/lib/donations/source";
import { GIVE_GAVE_UP_MESSAGE, GIVE_GIVE_UP_MS, giveButtonLabel, giveWaitingLine, SLOW_AFTER_MS } from "@/lib/donations/give-feel";
import { startTransition, useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useFormDraft } from "@/components/forms/use-form-draft";
import { FormStateProvider } from "@/components/forms/action-form";
import { Info } from "@/components/info";
import { SupportContact } from "@/components/legal";
import { ErrorMark, TextArea, TextField, useFieldId } from "@/components/forms/fields";
import { formatRand, parseRandToCents } from "@/lib/money";
import { submitDonation, type CheckoutState } from "./actions";
import { BeforeYouGive } from "./before-you-give";
import { Check } from "./check";
import { impactLine, impactSource, type ImpactUnit } from "@/lib/charity/impact";
import { platformConfig } from "@/config/platform";
import { quoteFromTyped, type Quote } from "@/lib/donations/quote";
import type { CardChargeRates } from "@/lib/fees";
import { CONTRIBUTION_EXPLAINER, NO_CONTRIBUTION_NOTE, offersContribution, startingChoice, type ContributionChoice } from "@/lib/donations/contribution";
import { asSentence } from "@/lib/text";
import { LABEL_MAX } from "@/lib/donations/labels";
import { NO_TAX_NUMBER_NOTE, registrationNumberProblem, TAX_NUMBER_HINT, taxNumberProblem } from "@/lib/donations/s18a-rules";
import { givePrecheck } from "@/lib/donations/donor-details";
import { saIdProblem } from "@/lib/sa-id";
import { BotCheck, type BotCheckHandle } from "@/components/forms/bot-check";
import { botCheckConfig } from "@/config/bot-check";

type Props = {
  slug: string;
  charityName: string;
  receiptsAvailable: boolean;
  /** The last day to add s18A details after paying for a gift given today (dd/mm/yyyy, from the platform config). */
  s18aDetailsBy?: string;
  minimumLabel: string;
  /** The charity's own suggested amounts, in cents (it may have none). */
  suggestedCents?: number[];
  contributionMinimumLabel: string;
  /** The label the donor chose in the app, carried over. */
  initialLabel?: string;
  /** The amount to start with: from a give link (?amount=250), a declined card's retry, or the charity's middle amount. */
  initialAmountCents?: number;
  /** A give link asked for a monthly gift (?monthly=1). Never for a campaign. */
  initialMonthly?: boolean;
  /** The donor came from the phone app, so the confirmation offers a way back to it. */
  fromApp: boolean;
  /** Giving to one of the charity's campaigns: once-off only. */
  campaign?: { id: string; title: string };
  /** Signed in: their email, and the last four digits of the ID number from their last s18A gift. */
  account?: { email: string; savedIdLast4: string | null };
  /** The shared link's tag (WhatsApp, a copied link, the QR poster), kept on the gift for the charity. */
  source?: SourceTag | null;
  /** What one gift pays for, in the charity's own figure. */
  impactUnit?: ImpactUnit | null;
  /**
   * The payment provider's card charge rates, from the server (cardChargeRates): when known, the donor may cover the
   * card charge. Null or missing: no box. The browser never decides this itself (review 05/12/2026).
   */
  cardRates?: CardChargeRates | null;
  /** One agreement tick instead of the age tick and the Terms tick (platformConfig.checkout.singleAgreementTick). */
  singleAgreementTick?: boolean;
  /** Cloudflare's bot check site key, when the check is on (23/11/2026). */
  botCheckKey?: string | null;
};

const noSubscribe = () => () => {};
/** The browser's online and offline events, for the "You're offline" note by the Give button. */
const onlineSubscribe = (change: () => void) => {
  window.addEventListener("online", change);
  window.addEventListener("offline", change);
  return () => {
    window.removeEventListener("online", change);
    window.removeEventListener("offline", change);
  };
};

/** The contribution buttons, from the config (never written into the page). */
const contributionPresets: readonly number[] = platformConfig.contributionPresetsCents;

function TickMark() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 stroke-current">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** As the donor would type it: 180, 180.50. */
const centsToInput = (c: number) => (c % 100 ? `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}` : String(c / 100));

/**
 * The amount goes in the address as it is chosen, so refreshing the page part-way keeps it (21/11/2026: a refresh
 * kept every other box, through the form's draft, but emptied the amount). Only an amount the page would take back
 * (see readGiveLink); anything else takes the old one out, so a refresh never brings back a figure the donor changed.
 */
function keepAmountInAddress(cents: number | null) {
  try {
    const url = new URL(window.location.href);
    if (cents !== null && cents >= platformConfig.minDonationCents && cents <= platformConfig.maxDonationCents) url.searchParams.set("cents", String(cents));
    else url.searchParams.delete("cents");
    url.searchParams.delete("amount");
    window.history.replaceState(window.history.state, "", url);
  } catch {
    // Only a convenience.
  }
}

/**
 * A dropped connection or a server error at Give stays on this page, with everything typed kept, and says plainly
 * that nothing was charged (the card is only ever entered on the payment page, so nothing can be charged before it
 * opens). Next's own errors (a redirect, a not-found) still go through.
 */
function offlineOrDown(e: unknown): { ok: false; message: string } {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return {
    ok: false,
    message: offline
      ? "You're offline, so your payment wasn't started. Nothing was charged. What you typed is still here. Check your connection and press Give again."
      : "We couldn't start your payment. Nothing was charged. What you typed is still here. Please try again in a minute.",
  };
}

export function DonateFlow({
  slug, charityName, receiptsAvailable, s18aDetailsBy, minimumLabel, suggestedCents = [], contributionMinimumLabel, initialLabel, initialAmountCents, initialMonthly = false,
  fromApp, campaign, account, source, impactUnit, cardRates = null, singleAgreementTick = false, botCheckKey = null,
}: Props) {
  /**
   * One part of the form (27/11/2026, Yehuda approved the flatter look): a thin line above it, never a lilac box round
   * each choice. Only the total keeps its soft card.
   */
  const part = (extra = "") => `border-t border-border pt-5 ${extra}`;
  // The amount, the contribution and the card charge box decide the live total, worked out as the donor types.
  const [amountText, setAmountText] = useState(initialAmountCents ? centsToInput(initialAmountCents) : "");
  const [picked, setPicked] = useState<number | null>(initialAmountCents && suggestedCents.includes(initialAmountCents) ? initialAmountCents : null);
  // The contribution to Givezy: the configured default preselected, or Other, or No thanks. Never offered to someone
  // the phone app sent here (Yehuda, 04/12/2026): the app may link out to a donation to a charity, but a payment to
  // Givezy itself, started from the app, could read to Apple as a purchase outside its own payments. The server
  // refuses one too (contributionAllowed in src/lib/donations/contribution.ts).
  // Off altogether while contributions are closed (platformConfig.contributionsOpen, 09/12/2026).
  const showContribution = offersContribution(fromApp, platformConfig.contributionsOpen);
  const [contribChoice, setContribChoice] = useState<ContributionChoice>(() => (!showContribution ? "none" : startingChoice(contributionPresets, platformConfig.contributionDefaultCents)));
  const [contributionText, setContributionText] = useState("");
  const [coverCharge, setCoverCharge] = useState(false);
  // An amount's problem shows once the donor leaves the box with something typed in it, or presses Give: not while
  // they are still typing "3" of "300", and not for tabbing past an empty box (22/11/2026).
  const [amountTouched, setAmountTouched] = useState(false);
  const [contributionTouched, setContributionTouched] = useState(false);
  const cardChargeAvailable = cardRates !== null;
  const live = quoteFromTyped(amountText, contribChoice, contributionText, coverCharge, cardRates);
  // When the server worked out a different total (the provider's rates changed since the page opened), its figures
  // are shown instead until the donor changes the amount again, so Give always sends the total on screen.
  const [serverQuote, setServerQuote] = useState<Quote | null>(null);
  const quote = serverQuote ?? (live.ok ? live.quote : null);
  // What ticking "Cover the card charge" adds, in Rand, ticked or not (fresh review, 25/11/2026: it said "the total
  // below includes it" while unticked). The same sum the total uses; null until there is an amount to work it out from.
  const coverWith = cardChargeAvailable ? (coverCharge ? live : quoteFromTyped(amountText, contribChoice, contributionText, true, cardRates)) : null;
  const coverAdds = coverWith?.ok && coverWith.quote.cardChargeCents > 0 ? coverWith.quote.cardChargeCents : null;
  const changed = () => setServerQuote(null);
  const chooseContribution = (c: ContributionChoice) => {
    setContribChoice(c);
    changed();
    // Other opens the box to type in; what was typed there before is kept. Not when arrowing through the radios
    // with the keyboard: moving focus into the box would break the arrow keys out of the group.
    if (c === "other") requestAnimationFrame(() => {
      if (!(document.activeElement instanceof HTMLInputElement && document.activeElement.type === "radio")) contributionRef.current?.focus();
    });
  };

  const typedCents = parseRandToCents(amountText);
  // Only for an amount we can take: never a "pays for" line next to an amount the server will refuse.
  const typedImpact = impactUnit && typedCents && typedCents >= platformConfig.minDonationCents && typedCents <= platformConfig.maxDonationCents ? impactLine(typedCents, impactUnit) : null;
  const amountRef = useRef<HTMLInputElement>(null);
  const contributionRef = useRef<HTMLInputElement>(null);

  // A signed-in donor can reuse the ID number from their last s18A gift. Only its last four digits
  // reach the browser; the server fills in the number.
  const [useSavedId, setUseSavedId] = useState(Boolean(account?.savedIdLast4));
  // When this form opened in the browser (set after the page loads, never on the server).
  const openedAt = useRef<number | null>(null);
  useEffect(() => {
    openedAt.current = Date.now();
  }, []);
  const botCheck = useRef<BotCheckHandle>(null);
  const [state, dispatch, pending] = useActionState(
    async (prev: CheckoutState, fd: FormData): Promise<CheckoutState> => {
      const shown = fd.get("$shown");
      if (!shown) return prev;
      const q = JSON.parse(String(shown)) as Quote;
      fd.delete("$shown");
      // Known to be offline: say so at once, nothing is sent (the same words as when a send fails offline).
      if (typeof navigator !== "undefined" && navigator.onLine === false) return { ...offlineOrDown(new TypeError("offline")), failedToStart: true };
      // How long the form has been open, for the server's quiet bot check (bots send the form the instant it opens).
      if (openedAt.current !== null) fd.set("form_open_ms", String(Math.max(0, Date.now() - openedAt.current)));
      // The bot check (when on): almost always ready by now. If Cloudflare wants a tick or couldn't load, nothing is
      // sent and the check says so by the button, with what was typed kept; the last answer's message is cleared.
      if (botCheckKey) {
        const human = await botCheck.current?.token();
        if (!human?.ok) return { ...prev, message: undefined, redirectUrl: undefined };
        fd.set(botCheckConfig.field, human.token);
        botCheck.current?.used();
      }
      try {
        const next = await submitDonation(slug, q.amountCents, q.contributionCents, q.cardChargeCents > 0, q.totalCents, fromApp, campaign?.id, prev, fd);
        if (next.quote) setServerQuote(next.quote);
        return { ...next, failedToStart: next.failedToStart ?? false };
      } catch (e) {
        return { ...offlineOrDown(e), failedToStart: true };
      }
    },
    { ok: false } as CheckoutState,
  );
  const slowGive = useSlowAfter(pending, SLOW_AFTER_MS);
  // Never wait for ever (13/11/2026): an answer lost on a weak connection would keep the form busy until the browser
  // gives up, which can be minutes. After GIVE_GIVE_UP_MS the form says so and offers Try again (see give-feel.ts).
  const gaveUp = useSlowAfter(pending, GIVE_GIVE_UP_MS);
  const tryAgain = () => {
    const url = new URL(window.location.href);
    // The amount comes back in the address; the rest of what was typed is kept by the form's draft.
    if (quote) url.searchParams.set("cents", String(quote.amountCents));
    window.location.assign(url.toString());
  };
  // The payment page for this gift: the form opens it, and shows a link in case the phone doesn't (13/11/2026).
  // Coming back from it with the browser's Back button shows the form again, ready to use.
  const [cameBackFrom, setCameBackFrom] = useState<string | null>(null);
  const opening = state.redirectUrl && state.redirectUrl !== cameBackFrom ? state.redirectUrl : null;
  useEffect(() => {
    if (opening) window.location.assign(opening);
  }, [opening]);
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => {
      if (e.persisted && state.redirectUrl) setCameBackFrom(state.redirectUrl);
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [state.redirectUrl]);
  const [donorType, setDonorType] = useState<"individual" | "company" | "trust">("individual");
  // Messages from the last press of Give that a later change has made stale, by field (null: no longer shown). Only
  // for that answer: the next press of Give starts afresh.
  const [rechecked, setRechecked] = useState<{ answer: CheckoutState; errors: Record<string, string | null> } | null>(null);
  const [want18a, setWant18a] = useState(false);
  // Take the gift first, the s18A details after (decided 04/11/2026). With a saved ID number, "now" is one tap less.
  const [s18aWhen, setS18aWhen] = useState<"now" | "later">(account?.savedIdLast4 ? "now" : "later");
  const [monthly, setMonthly] = useState(initialMonthly && !campaign);
  const org = donorType !== "individual";
  const monthlyOn = monthly && !campaign;
  const detailsNow = want18a && s18aWhen === "now";
  const idBoxesShown = org || !(account?.savedIdLast4 && useSavedId);
  const formRef = useRef<HTMLFormElement>(null);
  /**
   * Switching between "A company" and "A trust" checks the registration number again for the new choice (tester,
   * 23/11/2026): a company's "Use the company's CIPC number" stayed on a trust's number until the next press of Give.
   */
  const chooseDonorType = (t: "individual" | "company" | "trust") => {
    setDonorType(t);
    const errorsNow = precheck && precheck.answer === state ? precheck.errors : state.fieldErrors;
    if (!errorsNow?.registration_number) return;
    const typed = formRef.current?.querySelector<HTMLInputElement>('input[name="registration_number"]')?.value ?? "";
    const problem = registrationNumberProblem(t, typed, { want18a, detailsNow });
    setRechecked((r) => ({ answer: state, errors: { ...(r?.answer === state ? r.errors : {}), registration_number: problem } }));
  };
  // What the form itself found when Give was pressed (25/11/2026): empty or impossible fields, all at once, in the
  // server's words, before the bot check or anything is sent. Only for that answer: the server's next answer replaces it.
  const [precheck, setPrecheck] = useState<{ answer: CheckoutState; errors: Record<string, string> } | null>(null);
  const shownState: CheckoutState = (() => {
    const base: CheckoutState = (() => {
      if (!(precheck && precheck.answer === state)) return state;
      // The amount and the contribution count only while they are still wrong: their own messages follow the live
      // total, so typing an amount after Give takes it off the count at once (review 04/12/2026).
      const errors = { ...precheck.errors };
      if (live.ok || live.field !== "amount") delete errors.amount;
      if (live.ok || live.field !== "contribution") delete errors.contribution;
      if (!Object.keys(errors).length) return state;
      return { ok: false, fieldErrors: errors, message: fixLine(Object.keys(errors).length) };
    })();
    const sentences = (s: CheckoutState): CheckoutState =>
      s.fieldErrors ? { ...s, fieldErrors: Object.fromEntries(Object.entries(s.fieldErrors).map(([k, m]) => [k, asSentence(m)])) } : s;
    if (!rechecked || rechecked.answer !== state || !base.fieldErrors) return sentences(base);
    const fieldErrors: Record<string, string> = { ...base.fieldErrors };
    for (const [k, m] of Object.entries(rechecked.errors)) {
      if (m) fieldErrors[k] = m;
      else delete fieldErrors[k];
    }
    // The count follows what is still marked (a trust number fixed by switching to "A trust" is one fewer).
    return sentences({ ...base, fieldErrors, ...(base === state ? {} : { message: fixLine(Object.keys(fieldErrors).length) }) });
  })();
  // Coming back from the payment provider (declined, Try again, Back) finds the details still filled in.
  useFormDraft(formRef, `donate:${slug}`);
  // Give works once the page has loaded: before that a press would send the form the browser's own way.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  // Offline before the press (QA 26/11/2026: it was only said after about 9 seconds of "Securing your gift").
  const online = useSyncExternalStore(onlineSubscribe, () => navigator.onLine, () => true);
  // The folded extras (label, dedication, message): open from the start when the app sent a label.
  const [extrasOpen, setExtrasOpen] = useState(Boolean(initialLabel));
  // How many things needed fixing at the last press of Give (the count is refreshed on the next press).
  const fixCount = Object.keys(shownState.fieldErrors ?? {}).length;
  const extrasNeedFixing = ["giving_label", "dedication_kind", "dedication_name", "message"].some((k) => Boolean(shownState.fieldErrors?.[k]));
  // After a refusal, take the donor to the first thing to fix (it may be far above the Give button).
  useEffect(() => {
    if (!state.fieldErrors && !(precheck && precheck.answer === state)) return;
    const first = formRef.current?.querySelector<HTMLElement>(FIX_TARGET);
    first?.focus();
    first?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state, precheck]);

  const amountError = !live.ok && live.field === "amount" && amountTouched && !serverQuote ? asSentence(live.message) : null;
  const contributionError = !live.ok && live.field === "contribution" && contributionTouched && !serverQuote ? asSentence(live.message) : null;
  const total = quote ? formatRand(quote.totalCents) : null;

  return (
    <FormStateProvider state={shownState}>
      <form
        ref={formRef}
        noValidate
        method="post"
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          // Busy: the button keeps keyboard focus (aria-disabled, not disabled) but a second press sends nothing.
          if (pending || opening) return;
          const fd = new FormData(e.currentTarget);
          const typed: Record<string, string> = {};
          fd.forEach((v, k) => {
            if (typeof v === "string") typed[k] = v;
          });
          const problems = givePrecheck(typed, { receiptsAvailable, singleTick: singleAgreementTick });
          if (!quote) {
            // Nothing is sent with an amount we can't take. Everything to fix shows at once, the amount (or the
            // contribution) by its box and the details by theirs (review 04/12/2026: the details waited for a second
            // press). The amount is counted only while it is still wrong (see shownState).
            setAmountTouched(true);
            setContributionTouched(true);
            if (!live.ok) problems[live.field] = live.message;
          }
          if (!quote || Object.keys(problems).length) {
            setPrecheck({ answer: state, errors: problems });
            setRechecked(null);
            return;
          }
          setPrecheck(null);
          fd.set("$shown", JSON.stringify(quote));
          // The browser's Back from the payment provider's page returns here with the amount filled in.
          try {
            const url = new URL(window.location.href);
            url.searchParams.set("cents", String(quote.amountCents));
            url.searchParams.delete("amount");
            if (monthly) url.searchParams.set("monthly", "1");
            else url.searchParams.delete("monthly");
            window.history.replaceState(window.history.state, "", url);
          } catch {
            // Only a convenience.
          }
          startTransition(() => dispatch(fd));
        }}
      >
        {source ? <input type="hidden" name={SOURCE_PARAM} value={source} /> : null}
        <label htmlFor="amount" className="block font-display text-2xl font-bold text-indigo">How much would you like to give?</label>
        {suggestedCents.length ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label={`Amounts suggested by ${charityName}`}>
            {suggestedCents.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setAmountText(centsToInput(c));
                  keepAmountInAddress(c);
                  setPicked(c);
                  setAmountTouched(true);
                  changed();
                }}
                aria-pressed={picked === c}
                className={`rounded-2xl border-2 px-2 py-3 text-[17px] font-bold tabular-nums transition active:scale-95 ${picked === c ? "border-brand bg-brand text-white shadow-[0_8px_20px_rgba(23,73,181,0.25)]" : "border-outline bg-surface text-navy hover:-translate-y-0.5 hover:border-brand"}`}
              >
                {formatRand(c)}
              </button>
            ))}
          </div>
        ) : null}
        <div>
          {suggestedCents.length ? <p className="mb-1 text-sm font-semibold text-navy">Or type your own amount</p> : null}
          <div className="flex min-w-0 items-center rounded-control border-2 border-outline bg-surface px-4 focus-within:border-brand focus-within:ring-4 focus-within:ring-brand-soft has-[[aria-invalid=true]]:border-danger">
            <span className="font-display text-4xl font-bold text-indigo">R</span>
            <input
              id="amount"
              ref={amountRef}
              name="amount"
              data-no-draft
              inputMode="decimal"
              autoComplete="off"
              required
              maxLength={16}
              value={amountText}
              aria-invalid={amountError ? true : undefined}
              aria-describedby={amountError ? "amount-error" : "amount-hint"}
              onChange={(e) => {
                setAmountText(e.target.value);
                const c = parseRandToCents(e.target.value);
                keepAmountInAddress(c);
                setPicked(c !== null && suggestedCents.includes(c) ? c : null);
                changed();
              }}
              // Leaving the box empty is not a mistake yet: the message waits for something typed, or for Give.
              onBlur={(e) => {
                if (e.currentTarget.value.trim()) setAmountTouched(true);
              }}
              className="min-w-0 flex-1 bg-transparent px-2 py-4 font-display text-4xl font-bold text-navy outline-none"
            />
          </div>
        </div>
        {/* While the amount has a problem, its message says what to do; the hint comes back once it is fixed. The hint
            sits right under the box it belongs to, above the "pays for" line (24/11/2026: below it, it read as a
            footnote to the charity's figure). */}
        {amountError ? (
          <p id="amount-error" role="alert" className="flex items-start gap-1.5 text-sm font-semibold text-danger"><ErrorMark /><span>{amountError}</span></p>
        ) : (
          <p id="amount-hint" className="-mt-3 text-sm text-muted">Minimum {minimumLabel}.</p>
        )}
        {typedImpact && impactUnit && !amountError ? (
          <p className="rounded-control bg-honey-soft px-4 py-3 text-sm" aria-live="polite">
            <span className="font-semibold text-navy">{typedImpact}.</span> <span className="text-muted">{impactSource(charityName, impactUnit)}</span>
          </p>
        ) : null}

        {/* How often, next to how much (Yehuda, 09/12/2026): every money choice sits together above the total, so the
            total changes in view when monthly is ticked. Campaign gifts are once-off: a monthly gift would carry on
            after the campaign ends. */}
        {campaign ? null : <div className={part("space-y-2")}>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
            <input type="checkbox" name="monthly" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} />
            {/* The gift, not the total: this sits above the card charge box, and the total and the authorise tick
                below name what is collected. */}
            <span>{quote ? `Give ${formatRand(quote.amountCents)} every month` : "Give every month"}</span>
          </label>
          {monthly ? (
            <p className="text-sm text-muted">
              Your first payment is today. After that we collect the same amount on this day of each month (the last day, in shorter months) from the same card, until you cancel. Card payments only.
              You can pause or cancel at any time in the Givezy app or from your account on this website.
            </p>
          ) : null}
        </div>}

        {/* Gift amount, how often, then the card charge, then the contribution, then the total (09/11/2026; how often moved up 09/12/2026). */}
        {cardChargeAvailable ? (
          <div className={part()}>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-sm">
              <input
                type="checkbox"
                name="cover_card_charge"
                className="mt-0.5"
                checked={coverCharge}
                onChange={(e) => {
                  setCoverCharge(e.target.checked);
                  changed();
                }}
              />
              <span>Cover the card charge, so <bdi>{charityName}</bdi> gets your full donation. Optional.{coverAdds !== null ? (coverCharge ? ` Adds ${formatRand(coverAdds)}, shown in the total below.` : ` It adds ${formatRand(coverAdds)}.`) : ""}</span>
            </label>
          </div>
        ) : null}

        {/* The contribution to Givezy: amount buttons, Other, and No thanks, one radio group (decided 09/11/2026).
            The preselected amount always shows as its own line in the total below, so it is never hidden. */}
        {!showContribution ? null : (
        <fieldset className={part("min-w-0 space-y-3")} aria-describedby="contribution-about">
          <legend className="float-left w-full font-semibold text-navy">Contribution to Givezy</legend>
          <p id="contribution-about" className="clear-both text-sm text-muted">{CONTRIBUTION_EXPLAINER}</p>
          {/* Four in a row on a phone; two rows when the text is made large, instead of breaking "a month" mid-word. */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,4rem),1fr))] gap-2">
            {[...contributionPresets, "other" as const].map((c) => (
              <label
                key={c}
                className="flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-outline bg-surface px-1 py-1.5 text-center font-bold tabular-nums text-navy transition hover:border-brand has-checked:border-brand has-checked:bg-brand has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-brand"
              >
                <input
                  type="radio"
                  name="contribution_choice"
                  value={String(c)}
                  className="sr-only"
                  checked={contribChoice === c}
                  onChange={() => chooseContribution(c)}
                />
                {c === "other" ? <span className="text-[15px]">Other</span> : (
                  <>
                    <span className="text-[17px] leading-tight">{formatRand(c)}</span>
                    {/* The space keeps the label "R20 a month" for screen readers; a flex column doesn't show it. */}
                    {monthlyOn ? <>{" "}<span className="text-xs font-semibold leading-tight">a month</span></> : null}
                  </>
                )}
              </label>
            ))}
          </div>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-semibold text-brand underline underline-offset-4 has-checked:no-underline has-checked:text-navy has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-brand">
            <input
              type="radio"
              name="contribution_choice"
              value="none"
              className="sr-only"
              checked={contribChoice === "none"}
              onChange={() => chooseContribution("none")}
            />
            {contribChoice === "none" ? <TickMark /> : null}
            No thanks
          </label>
          {contribChoice === "other" ? (
            <div>
              <label htmlFor="contribution" className="block text-sm font-medium">Your contribution to Givezy{monthlyOn ? ", each month" : ""}</label>
              <div className="mt-1 flex items-center rounded-[0.875rem] border-2 border-outline bg-surface px-3 focus-within:border-brand focus-within:ring-4 focus-within:ring-brand-soft has-[[aria-invalid=true]]:border-danger">
                <span className="text-muted">R</span>
                <input
                  id="contribution"
                  ref={contributionRef}
                  name="contribution"
                  data-draft-controlled
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={16}
                  value={contributionText}
                  aria-invalid={contributionError ? true : undefined}
                  aria-describedby={contributionError ? "contribution-error" : "contribution-hint"}
                  onChange={(e) => {
                    setContributionText(e.target.value);
                    changed();
                  }}
                  onBlur={(e) => {
                    if (e.currentTarget.value.trim()) setContributionTouched(true);
                  }}
                  className="min-w-0 flex-1 bg-transparent px-2 py-2.5 outline-none"
                />
              </div>
              {contributionError ? (
                <p id="contribution-error" role="alert" className="mt-1 flex items-start gap-1.5 text-sm font-semibold text-danger"><ErrorMark /><span>{contributionError}</span></p>
              ) : (
                <p id="contribution-hint" className="mt-1 text-xs text-muted">Any amount from {contributionMinimumLabel} to {formatRand(platformConfig.maxContributionCents)}.</p>
              )}
            </div>
          ) : null}
          {contribChoice === "none" ? <p className="text-sm text-muted" aria-live="polite">{NO_CONTRIBUTION_NOTE}</p> : null}
        </fieldset>
        )}

        {/* The total, always as it stands: it changes as the amount, the contribution or the card charge box changes.
            A screen reader hears one short line when it changes ("Total R260"), not the whole breakdown on every key
            press, and never a bare figure without saying what it is (accessibility pass, 02/12/2026). */}
        <div>
          {quote ? <Breakdown q={quote} charityName={charityName} monthly={monthlyOn} /> : (
            <p className="rounded-control bg-honey-soft p-4 text-[15px] text-muted">
              {/* Plain words for Other (review 04/12/2026: "once the contribution is fixed" read as "repaired"). */}
              {!live.ok && live.field === "contribution"
                ? contributionText.trim() ? "Check your contribution above to see your total." : "Type your contribution above to see your total."
                : "Your total shows here once you choose an amount."}
            </p>
          )}
          <p role="status" data-total-spoken className="sr-only">{total ? `${monthlyOn ? "Total each month" : "Total"} ${total}` : ""}</p>
        </div>
        {/* The monthly authorisation names the total, so it sits right under it. */}
        {monthlyOn ? (
          <div className="space-y-2">
            {quote && quote.totalCents !== quote.amountCents ? <p className="text-sm text-muted">{monthlyParts(quote, charityName)}</p> : null}
            {quote ? (
              <Check key={quote.totalCents} name="monthly_authorised" error={shownState.fieldErrors?.monthly_authorised}>
                I authorise Givezy to collect {formatRand(quote.totalCents)} from my card every month until I cancel.
              </Check>
            ) : (
              // Say what is actually missing: with an amount chosen and only the contribution wrong, "Choose an
              // amount" sent the donor to a box that was already filled in (24/11/2026).
              <p className="text-sm text-muted">
                {!live.ok && live.field === "contribution"
                  ? `${contributionText.trim() ? "Check" : "Type"} your contribution above to authorise the monthly payments.`
                  : "Choose an amount above to authorise the monthly payments."}
              </p>
            )}
          </div>
        ) : null}
        {campaign ? <p className="text-sm text-muted">For the campaign: <span className="font-medium text-text">{campaign.title}</span></p> : null}

        <h2 className="border-t-2 border-border pt-5 font-display text-2xl font-bold">Your details</h2>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Giving as</legend>
          <div className="flex flex-wrap gap-2">
            {(["individual", "company", "trust"] as const).map((t) => (
              <label key={t} className="flex cursor-pointer items-center gap-2 rounded-full border-2 border-outline px-4 py-2 text-sm font-semibold has-checked:border-brand has-checked:bg-honey-soft has-checked:text-brand">
                <input type="radio" name="donor_type" value={t} checked={donorType === t} onChange={() => chooseDonorType(t)} />
                {t === "individual" ? "Myself" : t === "company" ? "A company" : "A trust"}
              </label>
            ))}
          </div>
        </fieldset>

        {/* Both sets stay on the page, the other one hidden and disabled (so not sent), so switching between
            "Myself" and a company or trust keeps what was typed in each. */}
        <fieldset hidden={!org} disabled={!org} className="space-y-5">
          <TextField name="organisation_name" label={donorType === "trust" ? "Trust name" : "Company name"} required autoComplete="organization" maxLength={200} autoDirection />
          <TextField name="registration_number" label="Registration number" required={detailsNow} maxLength={40}
            hint={donorType === "trust" ? "The trust number from the Master of the High Court, for example IT1234/2015." : "The CIPC number, for example 2015/123456/07."} />
          <TextField name="contact_person" label="Contact person" required autoComplete="name" maxLength={120} autoDirection />
        </fieldset>
        <fieldset hidden={org} disabled={org} className="space-y-5">
          <TextField name="first_name" label="First name" required autoComplete="given-name" maxLength={80} autoDirection />
          <TextField name="last_name" label="Surname" required autoComplete="family-name" maxLength={80} autoDirection />
        </fieldset>
        <TextField name="email" label="Email" type="email" required autoComplete="email" defaultValue={account?.email} hint="Your confirmation goes here." maxLength={254} />

        {receiptsAvailable ? (
          <div className={part("space-y-3")}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
              <input type="checkbox" name="wants_18a" checked={want18a} onChange={(e) => setWant18a(e.target.checked)} />
              <span>I&apos;d like an s18A receipt</span>
            </label>
            <Info terms={["s18a"]} label="an s18A receipt" />
            {/* Hidden, not removed, so unticking and ticking again keeps what was typed. Disabled, it isn't sent. */}
            <fieldset hidden={!want18a} disabled={!want18a} className="space-y-3">
              <p className="text-sm text-muted">
                You&apos;ll get one s18A receipt for all your donations to <bdi>{charityName}</bdi> each tax year. It needs {org ? "the registration number" : "your SA ID number"}, {org ? "its" : "your"} income tax number and {org ? "the registered" : "your"} address on it.
              </p>
              <fieldset className="space-y-1 text-sm">
                <legend className="sr-only">When to add your s18A details</legend>
                <label className="flex min-h-11 cursor-pointer items-center gap-2">
                  <input type="radio" name="s18a_when" value="later" checked={s18aWhen === "later"} onChange={() => setS18aWhen("later")} />
                  Add my details after paying
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2">
                  <input type="radio" name="s18a_when" value="now" checked={s18aWhen === "now"} onChange={() => setS18aWhen("now")} />
                  Add them now
                </label>
              </fieldset>
              {s18aWhen === "later" ? (
                <p className="rounded-control bg-surface p-3 text-sm text-navy">
                  After paying, you add {org ? "the registration number" : "your SA ID number"}, income tax number and address on the thank-you page, or later from your Givezy account{s18aDetailsBy ? <>, by <span className="font-semibold">{s18aDetailsBy}</span></> : null}. Until then this gift can&apos;t go on your s18A receipt.
                </p>
              ) : null}
              <fieldset hidden={!detailsNow} disabled={!detailsNow} className="space-y-3">
                {!org && account?.savedIdLast4 ? (
                  <fieldset className="space-y-1 text-sm">
                    <legend className="sr-only">Your ID number</legend>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="id_choice" checked={useSavedId} onChange={() => setUseSavedId(true)} />
                      Use my SA ID number ending {account.savedIdLast4}
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="id_choice" checked={!useSavedId} onChange={() => setUseSavedId(false)} />
                      Use a different number
                    </label>
                    {useSavedId ? (
                      <>
                        <input type="hidden" name="use_saved_id" value="on" />
                        <p className="text-xs text-muted">From your last s18A gift, with the income tax number you gave then. Give with your account&apos;s email ({account.email}) to use it.</p>
                        {/* There's no ID box to mark in red here, so a problem with the saved number is said in words,
                            and Give's "take me to it" lands on these words. */}
                        {shownState.fieldErrors?.id_number ? (
                          <p role="alert" tabIndex={-1} data-fix className="text-xs font-medium text-danger">{shownState.fieldErrors.id_number}</p>
                        ) : null}
                      </>
                    ) : null}
                  </fieldset>
                ) : null}
                {/* Hidden and disabled rather than removed, so a number typed here survives switching back and forth. */}
                <fieldset hidden={!idBoxesShown} disabled={!idBoxesShown} className="space-y-3">
                  <fieldset hidden={org} disabled={org}>
                    <TextField name="id_number" label="SA ID number" required={detailsNow && !org} inputMode="numeric" check={(v) => sentenceOrNull(saIdProblem(v))} hint="13 digits. SARS needs it to match your s18A receipt to you." maxLength={17} />
                  </fieldset>
                  <TextField name="tax_reference" label="Income tax number" required={detailsNow} inputMode="numeric" maxLength={12} check={(v) => (v.trim() ? sentenceOrNull(taxNumberProblem(v, donorType)) : null)} hint={`${TAX_NUMBER_HINT} ${NO_TAX_NUMBER_NOTE}`} />
                </fieldset>
                <fieldset className="space-y-3">
                  <legend className="text-sm font-semibold">{org ? "Registered address" : "Your address"}</legend>
                  <p className="text-xs text-muted">
                    SARS needs it on the receipt.
                    {!org && account?.savedIdLast4 && useSavedId ? " Leave it empty to use the address from your last s18A gift." : ""}
                  </p>
                  {/* Required unless the saved address from the last s18A gift fills it in. */}
                  <TextField name="address_line1" label="Street address" required={!(account?.savedIdLast4 && useSavedId && !org)} autoComplete="address-line1" maxLength={200} />
                  <TextField name="address_line2" label="Unit, complex or building" autoComplete="address-line2" maxLength={200} />
                  <TextField name="suburb" label="Suburb" autoComplete="address-level3" maxLength={80} />
                  <TextField name="city" label="City or town" required={!(account?.savedIdLast4 && useSavedId && !org)} autoComplete="address-level2" maxLength={80} />
                  <TextField name="postal_code" label="Postal code" required={!(account?.savedIdLast4 && useSavedId && !org)} inputMode="numeric" autoComplete="postal-code" maxLength={4} />
                </fieldset>
              </fieldset>
            </fieldset>
          </div>
        ) : (
          <p className="rounded-control bg-warning-soft p-4 text-sm font-semibold text-warning">
            <bdi>{charityName}</bdi> is not s18A-approved, so this donation won&apos;t get a tax receipt.
          </p>
        )}

        {/* The optional extras stay folded so the form is short on a phone. A closed section still sends its fields;
            it opens by itself when something in it is already filled in (a label from the app) or needs fixing. */}
        <details
          open={extrasOpen || extrasNeedFixing}
          onToggle={(e) => setExtrasOpen(e.currentTarget.open)}
          className="group border-t border-border pt-1 open:pb-4"
        >
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
            <span className="flex flex-col">
              <span className="font-semibold text-navy">Add a label, dedication or message</span>
              <span className="text-sm text-muted">Optional</span>
            </span>
            <svg aria-hidden viewBox="0 0 24 24" width="20" height="20" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 stroke-brand transition-transform group-open:rotate-180">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </summary>
          <div className="space-y-5 px-4 pt-2">
            <TextField
              name="giving_label"
              label="Your label"
              maxLength={LABEL_MAX}
              defaultValue={initialLabel}
              autoDirection
              hint="Only you see it, in your giving records. For example: Work giving, Family, or Birthday."
            />

            <Dedicate error={shownState.fieldErrors?.dedication_name} />

            <TextArea name="message" label={`Message to ${charityName}`} rows={3} maxLength={500} />
          </div>
        </details>

        <BeforeYouGive
          charityName={charityName}
          receiptsAvailable={receiptsAvailable}
          org={org}
          singleAgreementTick={singleAgreementTick}
          fieldErrors={shownState.fieldErrors}
        />

        {/* Hidden from people; bots fill it in. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />

        {/* Cloudflare's bot check: nothing to see for most people; its tick box, if it wants one, shows here. */}
        {botCheckKey ? <BotCheck siteKey={botCheckKey} action="give" kind="give" button="Give" handleRef={botCheck} /> : null}

        {!online ? (
          <p role="status" className="rounded-control bg-warning-soft p-3 text-sm font-semibold text-warning">
            You&apos;re offline. Nothing can be paid until you&apos;re back online. What you type here is kept.
          </p>
        ) : null}
        <button
          // Only disabled before the page has loaded. While the gift starts it is aria-disabled instead, so keyboard
          // focus stays on it rather than falling to the top of the page (accessibility pass, 02/12/2026).
          disabled={!ready}
          aria-disabled={pending || Boolean(opening) || undefined}
          aria-busy={pending || Boolean(opening)}
          className={`pressable relative w-full overflow-hidden rounded-control bg-coral px-4 py-3.5 text-lg font-bold text-navy disabled:opacity-60 ${pending && !gaveUp ? "" : "aria-disabled:opacity-60"}`}
        >
          {(pending && !gaveUp) || opening ? <span aria-hidden className="give-sweep" /> : null}
          <span className="relative">{giveButtonLabel({ pending, slow: slowGive, ready, total, monthly: monthly && !campaign, opening: Boolean(opening), gaveUp })}</span>
        </button>
        {pending && !gaveUp ? <p role="status" className="text-center text-sm text-muted">{giveWaitingLine(slowGive)}</p> : null}
        {pending && gaveUp ? (
          <div role="alert" className="space-y-2 rounded-control border-2 border-danger-soft p-4 text-sm">
            <p className="flex items-start gap-1.5 font-semibold text-danger"><ErrorMark /><span>{GIVE_GAVE_UP_MESSAGE}</span></p>
            <button type="button" onClick={tryAgain} className="min-h-11 font-bold text-brand underline underline-offset-4">
              Try again
            </button>
            <p className="text-muted">If it keeps happening: <SupportContact />.</p>
          </div>
        ) : null}
        {opening && !pending ? (
          <div role="status" className="space-y-1 text-center text-sm">
            <p className="text-muted">Nothing is charged until you confirm on the payment page.</p>
            <p>
              <a href={opening} className="inline-flex min-h-11 items-center font-bold text-brand underline underline-offset-4">
                Page not opening? Continue to the payment page
              </a>
            </p>
          </div>
        ) : null}
        {shownState.message && !pending ? (
          <div role="alert" className="space-y-1 rounded-control border-2 border-danger-soft p-4 text-sm">
            <p className="flex items-start gap-1.5 font-semibold text-danger"><ErrorMark /><span>{shownState.message}</span></p>
            {/* The page has already jumped to the first problem; this takes the donor back to it after scrolling down. */}
            {fixCount > 0 ? (
              <button
                type="button"
                onClick={() => {
                  const first = formRef.current?.querySelector<HTMLElement>(FIX_TARGET);
                  first?.focus();
                  first?.scrollIntoView({ block: "center", behavior: "smooth" });
                }}
                className="min-h-11 font-bold text-brand underline underline-offset-4"
              >
                Show me the first one
              </button>
            ) : null}
            {state.failedToStart ? <p className="text-muted">If it keeps happening: <SupportContact />.</p> : null}
            {state.campaignEnded && quote ? (
              <a href={`/c/${slug}/donate?${new URLSearchParams({ cents: String(quote.amountCents), ...(fromApp ? { from: "app" } : {}), ...(source ? { [SOURCE_PARAM]: source } : {}), ...(initialLabel ? { label: initialLabel } : {}) }).toString()}`} className="inline-block font-bold text-brand underline underline-offset-4">
                Give {formatRand(quote.amountCents)} to <bdi>{charityName}</bdi> instead
              </a>
            ) : null}
          </div>
        ) : null}
        <p className="text-center text-sm text-muted">You&apos;ll enter your card details on the payment provider&apos;s secure page. We never see or store them.</p>
      </form>
    </FormStateProvider>
  );
}

/**
 * The total, line by line. A chosen contribution always has its own line, so a preselected amount is never hidden;
 * R0 (No thanks) has none, as the note under No thanks says it (review 04/12/2026). Monthly, one "Each month" heading
 * covers every line, so no line says "a month" on its own (the same review: only the contribution line did).
 */
function Breakdown({ q, charityName, monthly }: { q: Quote; charityName: string; monthly: boolean }) {
  return (
    <div className="rounded-control bg-honey-soft p-4 text-[15px] tabular-nums">
      {monthly ? <p className="mb-2 text-sm font-semibold text-navy">Each month</p> : null}
      <dl className="space-y-1.5">
        <div className="flex justify-between gap-3"><dt className="min-w-0">Donation to <bdi>{charityName}</bdi></dt><dd className="shrink-0">{formatRand(q.amountCents)}</dd></div>
        {q.contributionCents > 0 ? (
          <div className="flex justify-between gap-3"><dt>Contribution to Givezy</dt><dd className="shrink-0">{formatRand(q.contributionCents)}</dd></div>
        ) : null}
        {q.cardChargeCents > 0 ? (
          <div className="flex justify-between gap-3"><dt className="min-w-0">Card charge, so <bdi>{charityName}</bdi> gets the full {formatRand(q.amountCents)}</dt><dd className="shrink-0">{formatRand(q.cardChargeCents)}</dd></div>
        ) : null}
        <div className="flex justify-between gap-3 border-t-2 border-border pt-2 text-lg font-bold"><dt>Total</dt><dd className="shrink-0">{formatRand(q.totalCents)}</dd></div>
      </dl>
    </div>
  );
}

/**
 * Optional: give in honour of, or in memory of, someone. The charity sees it on the donation;
 * it is never on the s18A receipt. A note about the person goes in the message below.
 */
function Dedicate({ error }: { error?: string }) {
  const [kind, setKind] = useState<"none" | "honour" | "memory">("none");
  const errorId = `${useFieldId("dedication_kind")}-error`;
  const showError = Boolean(error) && kind === "none";
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">Dedicate this donation <span className="font-normal text-muted">(optional)</span></legend>
      <div className="flex flex-wrap gap-2">
        {([["none", "No"], ["honour", "In honour of"], ["memory", "In memory of"]] as const).map(([value, label]) => (
          <label key={value} className="flex cursor-pointer items-center gap-2 rounded-full border-2 border-outline px-4 py-2 text-sm font-semibold has-checked:border-brand has-checked:bg-honey-soft has-checked:text-brand">
            <input type="radio" name="dedication_kind" value={value} checked={kind === value} onChange={() => setKind(value)} aria-describedby={showError ? errorId : undefined} />
            {label}
          </label>
        ))}
      </div>
      <fieldset hidden={kind === "none"} disabled={kind === "none"}>
        <TextField name="dedication_name" label="Their name" required autoDirection maxLength={80} hint={`${charityLabel(kind === "memory" ? "memory" : "honour")} The charity sees this name; it is not on your s18A receipt.`} />
      </fieldset>
      {showError ? <p id={errorId} role="alert" className="text-xs font-semibold text-danger">{error}</p> : null}
    </fieldset>
  );
}

/** True once a pending gift has been waiting longer than usual: the button then says so instead of pretending to progress. */
function useSlowAfter(active: boolean, ms: number): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) return;
    const id = setTimeout(() => setSlow(true), ms);
    return () => {
      clearTimeout(id);
      setSlow(false);
    };
  }, [active, ms]);
  return active && slow;
}

/** The first thing to fix after Give: a field marked invalid, or a message that stands in for one (the saved ID number has no box). */
const FIX_TARGET = "[aria-invalid=true]:not(:disabled), [data-fix]";

/** What each monthly collection is made of, when it is more than the donation itself. */
function monthlyParts(q: { amountCents: number; contributionCents: number; cardChargeCents: number; totalCents: number }, charityName: string): string {
  const parts = [`${formatRand(q.amountCents)} to ${charityName}`];
  if (q.contributionCents > 0) parts.push(`${formatRand(q.contributionCents)} to Givezy`);
  if (q.cardChargeCents > 0) parts.push(`${formatRand(q.cardChargeCents)} card charge`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return `Each month's ${formatRand(q.totalCents)} is ${list}.`;
}

/** A shared rule's problem as a sentence, the way every message on this form ends (review 04/12/2026). */
const sentenceOrNull = (m: string | null): string | null => (m ? asSentence(m) : null);

const charityLabel = (kind: "honour" | "memory") => (kind === "honour" ? "Shown as “In honour of” this person." : "Shown as “In memory of” this person.");

/** The line by the Give button when fields need fixing (the server's words, src/app/c/[slug]/donate/actions.ts). */
function fixLine(n: number): string {
  return n === 1 ? "Please fix the field marked in red above." : `Please fix the ${n} fields marked in red above.`;
}
