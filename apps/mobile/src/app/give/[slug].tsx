import { GIVING_PAUSED_MESSAGE } from "@shared/giving-pause";
import { parseRandToCents } from "@shared/money";
import { cardChargeToCover } from "@shared/fees";
import { impactLine, impactSource } from "@shared/charity/impact";
import { AMOUNT_BOX_MAX_LENGTH, groupedAmountInput, keepAmountLength } from "@/lib/amount-input";
import { footerAmountLine, giftTotalWords, GIVE_OFFLINE, GIVE_STILL_CONNECTING_MS, giftAmountError, givableTotal, isolateQuoted, SAVED_CARD_REMOVE_LATER, SAVED_CARD_UNCHECKED, waitingGiftLine } from "@/lib/give-checks";
import { useOffline } from "@/lib/network";
import { saIdProblem } from "@shared/sa-id";
import { InfoButton } from "@/components/info-button";
import { ADDRESS_MESSAGES, postalCodeProblem, sarsAddressProblems, sarsTextProblem, giveTaxNumberProblem } from "@shared/donations/s18a-rules";
import { router, useLocalSearchParams, usePreventRemove } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View, type LayoutChangeEvent, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmountSwipe } from "@/components/amount-swipe";
import { Button, TextLink } from "@/components/button";
import { CampaignCard } from "@/components/campaign-card";
import { CharityImage } from "@/components/charity-image";
import { Field } from "@/components/field";
import { HoldToGive } from "@/components/hold-to-give";
import { GiftSent, type GoalInvite, type SentGift } from "@/components/gift-sent";
import { CheckIcon, ChevronIcon } from "@/components/icons";
import { Segmented } from "@/components/segmented";
import { Bubbles } from "@/components/people";
import { Character } from "@/components/character";
import { EmptyState, ErrorState, LoadingNote, SkeletonBlock } from "@/components/states";
import { CheckRow, SwitchRow } from "@/components/switch-row";
import { Text } from "@/components/text";
import { TopBar } from "@/components/top-bar";
import { gifts as sampleGifts, givenElsewhere as sampleElsewhere, sampleGiftLimits, sampleGoals } from "@/data/giving";
import { LabelPicker } from "@/components/label-picker";
import { useLabelSuggestions } from "@/lib/use-labels";
import { cleanLabel } from "@shared/donations/labels";
import { useAccount } from "@/lib/account";
import { amountFromParam, lastGiftTo } from "@/lib/amount-steps";
import { firstNameOf } from "@/lib/campaign-feed";
import { useCharity } from "@/lib/directory";
import { loadDetails, saveDetails, forgetDetails } from "@/lib/donor-details";
import { rememberOffer, SIGN_IN_TO_REMEMBER, SIGN_IN_TO_REMEMBER_NOTE } from "@/lib/give-remember";
import { jhbToday, rand } from "@/lib/format";
import { counts, goalInSentence, goalProgress, type Goal } from "@/lib/goals";
import { loadGoals, saveGoals } from "@/lib/goals-store";
import { goalInvited, isFirstGift, isNewDonor, markGoalInvited, shouldInviteGoal } from "@/lib/first-run";
import { loadIncome } from "@/lib/income-store";
import type { IncomeEntry } from "@/lib/ledger";
import { monthsInARow } from "@/lib/streak";
import { useStoredRecord } from "@/lib/use-stored-record";
import { tapAmounts } from "@shared/charity/suggested-amounts";
import { charityShareText } from "@/lib/share";
import { openGivingPage, refreshAfterGiving } from "@/lib/give-flow";
import { SAVED_CARDS } from "@/lib/giving-switches";
import { CHECKOUT_ORIGINS } from "@shared/gateway/checkout-origins";
import { GIVE_IN_APP, giveScreenOpens } from "@/lib/give-entry";
import { haptic } from "@/lib/haptics";
import { celebrates, stageLabel, TICK_MS, type GiveStage } from "@/lib/give-stage";
import { confirmThen, openSite, openUrl } from "@/lib/open-site";
import { afterCheckAgain, afterReply, messageOutcome } from "@/lib/give-after";
import { afterPaymentMessage, afterPaymentTone, cardLabel, centsToInput, checkReady, lastLabel, newAttemptId, newCardNoReplyMessage, paymentStatus, quickAmounts, startPayment, type MessageTone, type ReadyReply, type RememberedDetails } from "@/lib/pay-api";
import { helpLine } from "@/lib/help";
import { giveButtonLabel, inGiveWords } from "@/lib/one-tap";
import { useOneTap } from "@/lib/one-tap-store";
import { checkingGift, giftOf, inHistory, savedCardStillGoing, settles, snapshotTotal, type GiftSnapshot, type KeepResult, type PendingGift } from "@/lib/pending-gift";
import { heldBy, personChanged, personOf, restoreChoice, restoreNow, retryOnRelease, sameGiver, startedGift, startUnlessHeld } from "@/lib/shared-phone";
import { afterPaymentMade, leavePrompt } from "@/lib/give-leave";
import { dropPendingAttempt, dropPendingGift, keepPendingGift, keepPendingGiftResult, loadPendingGift, markDetailsLater } from "@/lib/pending-gift-store";
import { donateUrl, SITE_URL } from "@/lib/website";
import { colors, fonts, radius, space } from "@/theme/tokens";

const noGoals: Goal[] = [];
const noIncome: IncomeEntry[] = [];

/** How a problem is named in "2 things to fix: ...". */
/** An amount as the box shows it: "1 000", the way amounts are written everywhere (centsToInput only past the box's digits). */
const shownAmount = (cents: number) => groupedAmountInput(cents) ?? centsToInput(cents);

const FIELD_NAMES: Record<string, string> = {
  amount: "the amount", first_name: "your first name", last_name: "your surname", email: "your email",
  phone: "your phone number", id_number: "your ID number", tax_reference: "your income tax number", address_line1: "your street address", suburb: "your suburb", city: "your city or town",
  postal_code: "your postal code", dedication_kind: "the dedication", dedication_name: "the dedication", monthly_authorised: "the monthly authorisation",
  agreed: "the agreement tick", age_confirmed: "the agreement tick", popia_consent: "the agreement tick", message: "your message",
};
/** "2 things to fix: your surname and postal code.", or null when nothing is left to fix. */
function fixListText(e: Record<string, string>): string | null {
  const names = [...new Set(Object.keys(e).map((k) => FIELD_NAMES[k] ?? "a highlighted field"))];
  if (!names.length) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return names.length === 1 ? `One thing to fix: ${list}.` : `${names.length} things to fix: ${list}.`;
}

/** Which part of the form a problem is in, for scrolling to it. */
const SECTION_OF: Record<string, string> = {
  amount: "amount", first_name: "details", last_name: "details", email: "details", phone: "more",
  id_number: "s18a", tax_reference: "s18a", address_line1: "s18a", suburb: "s18a", city: "s18a", postal_code: "s18a", dedication_kind: "more",
  dedication_name: "more", monthly_authorised: "monthly", agreed: "agree", age_confirmed: "agree", popia_consent: "agree", message: "more",
};

/**
 * Give inside the app, on one screen, in as few taps as possible: past amounts are one tap, what
 * the gift counts as starts from last time, and the donor's details can be remembered on the
 * phone. The button shows the exact total and goes straight to the payment provider's own secure
 * page for the card; the app never sees a card number. The server re-checks the total.
 *
 * Before the form shows, the server says whether giving in the app is open (if not, the donor
 * gives on the website), whether this charity can take a payment now, and whether the chosen
 * campaign is still running. After the payment page closes, the app asks whether it went
 * through: paid is thanked, anything else keeps the form so the donor can try again.
 */
/** Exactly what one tap of Give sent, kept for the thank-you and for holding an unresolved saved-card attempt. */
type Snapshot = GiftSnapshot;

/** Where a payment page may be: each payment provider's own page, and our own site (the test gateway's page). */
function paymentPageOrigins(site: string): string[] {
  const own = (() => {
    try {
      return new URL(site).origin;
    } catch {
      return null;
    }
  })();
  return [...Object.values(CHECKOUT_ORIGINS).flat(), ...(own ? [own] : [])];
}

export default function Give() {
  const insets = useSafeAreaInsets();
  const { width, height: windowHeight } = useWindowDimensions();
  // No connection: said plainly above the button (04/12/2026). The button still works: a phone's network reading can be
  // wrong, so the gift is tried anyway and a real failure gets the usual plain message (see giveOnce).
  const offline = useOffline();
  // "Give with one tap" (07/12/2026): the person's setting, or the phone's screen reader or accessibility service.
  // The button and any message about it then say "Give" rather than "Hold to give"; the amount shows as before.
  const { oneTap } = useOneTap();
  // The pinned footer gives way to the form while the keyboard is up (small phones, 12/11/2026).
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setKeyboardUp(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const { slug, label: labelParam, campaign: rawCampaign, demo, monthly: monthlyParam, amount: amountParam } = useLocalSearchParams<{ slug: string; kind?: string; label?: string; campaign?: string; demo?: string; monthly?: string; amount?: string }>();
  // A link with a broken campaign id gives to the charity itself, rather than failing every check.
  const campaignParam = typeof rawCampaign === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCampaign) ? rawCampaign : undefined;
  const { charity, failed, retry } = useCharity(slug);
  const account = useAccount();
  const preview = account.status === "preview";
  // The preview and the demo account never talk to the server: no readiness check, no payment page.
  const site = preview ? "" : SITE_URL;
  const history = preview ? sampleGifts : (account.live?.gifts ?? []);
  const elsewhere = preview ? sampleElsewhere : (account.live?.elsewhere ?? []);
  const pastAmounts = slug ? quickAmounts(history, slug) : [];
  // "Same as last time": the donor's own most recent gift to this charity, one tap away.
  const lastGift = slug ? lastGiftTo(history, slug) : null;
  // Whose records this screen keeps: the person (personOf), also while they are asked to agree to new Terms, so what
  // the screen shows and where its gifts are kept always match (review 06/12/2026).
  const owner = personOf(account.status, account.userId);
  const signedIn = account.status === "signed-in";
  const ownerKnown = !preview && account.status !== "loading" && account.status !== "agreeing";
  const goals = useStoredRecord<Goal[]>({ enabled: !preview && ownerKnown, waiting: !preview && !ownerKnown, owner, load: loadGoals, initial: preview ? sampleGoals : noGoals });
  const goal = goals.value[0] ?? null;
  // Income logged on the Progress tab, so a goal set as a share of income has its real target.
  const income = useStoredRecord<IncomeEntry[]>({ enabled: !preview && ownerKnown, waiting: !preview && !ownerKnown, owner, load: loadIncome, initial: noIncome });
  // Whether this phone has already been invited to set a goal. Assumed yes until the answer is read, so it can never show twice.
  const [invited, setInvited] = useState(true);
  const [newDonor, setNewDonor] = useState(false);
  useEffect(() => {
    goalInvited().then(setInvited);
    isNewDonor().then(setNewDonor);
  }, []);
  // "First gift" only when we know for sure: signed in, fresh giving history from the server, and none in it.
  const firstEver = account.status === "signed-in" && account.live !== null && !account.live.fromCache && account.live.gifts.length === 0;
  // A new donor's first gift (also when signed out): the safety points and the goal invitation.
  const firstGift = isFirstGift({ signedIn: account.status === "signed-in", freshHistoryEmpty: firstEver, newDonor, invited });

  // Asked of the server once per visit (and on "Try again"). The preview has no server.
  const [ready, setReady] = useState<ReadyReply | undefined>(undefined);
  // One-tap amounts: the donor's own recent amounts first, then the ones the charity chose. Givezy
  // never suggests a figure of its own, so a new donor at a charity that chose none types the amount.
  const quick = tapAmounts(pastAmounts, ready?.ok ? ready.suggestedCents : []);
  const [readyAttempt, setReadyAttempt] = useState(0);
  // A campaign that ends while the donor is on this screen (the server says so when they give) is dropped: the gift goes
  // to the charity. Declared up here with the other state: never after an early return (React's rule of hooks).
  const [campaignClosed, setCampaignClosed] = useState(false);
  // Starts empty, or with the amount from "Make it monthly" after a gift (the donor's own figure, never ours).
  const [amount, setAmount] = useState(() => {
    const c = amountFromParam(amountParam);
    return c ? shownAmount(c) : "";
  });
  // Starts from the label passed in (an older link's ?kind= is ignored), else none: a new gift has no label unless the
  // donor picks one (04/12/2026: last time's label was preselected silently). Last time's label is named under the picker.
  const startLabel = cleanLabel(labelParam) || null;
  const [label, setLabel] = useState<string | null>(startLabel);
  // The optional extras (monthly, label, anonymous, message, dedication, save card), closed unless something is already chosen.
  const [more, setMore] = useState(Boolean(startLabel));
  const labelSuggestions = useLabelSuggestions();
  const [monthly, setMonthly] = useState(monthlyParam === "1");
  // The only extra a donor can add in the app is the card charge cover, which goes to the charity. A contribution to
  // Givezy is offered on the website only (Yehuda, 04/12/2026: "Yes only to cover processing fees. And on the website
  // we'll offer a tip.").
  const [coverCharge, setCoverCharge] = useState(false);
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  // What was typed, else the account's address (which may arrive after this screen opened from a link).
  const [emailTyped, setEmail] = useState<string | null>(null);
  const email = emailTyped ?? account.email ?? "";
  const [remember, setRememberState] = useState(false);
  // Once the donor has set the switch themselves, the default never changes it again.
  const rememberTouched = useRef(false);
  const setRemember = (v: boolean) => setRememberState(v);
  const chooseRemember = (v: boolean) => {
    rememberTouched.current = true;
    setRememberState(v);
  };
  const [remembered, setRemembered] = useState<RememberedDetails | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [want18a, setWant18a] = useState(false);
  // Take the gift first, the s18A details after (decided 04/11/2026): "After paying" unless a saved ID number makes "Now" one tap.
  const [s18aWhen, setS18aWhen] = useState<"now" | "later" | null>(null);
  const [idNumber, setIdNumber] = useState("");
  // Required for an s18A receipt (03/12/2026). Like the ID number, sent once and never kept on this phone.
  const [taxNumber, setTaxNumber] = useState("");
  // The donor's address, for the s18A receipt (SARS asks for it). With "my ID ending 1234" it can be left
  // empty: the server then uses the address from that same earlier gift.
  const [street, setStreet] = useState("");
  const [suburb, setSuburb] = useState("");
  const [town, setTown] = useState("");
  const [postal, setPostal] = useState("");
  // Signed in with an earlier s18A gift: reuse that ID number (the server fills it in; only the last four digits reach the phone).
  // Never chosen for the donor (review 29/10/2026, Yehuda 11/12/2026): they pick it each time, as on the website.
  const [useSavedId, setUseSavedId] = useState(false);
  // Saved card (switched off until SAVED_CARDS is on in the app and on the server): pay with the one kept, or a new card.
  const [useSavedCard, setUseSavedCard] = useState(true);
  const [saveCard, setSaveCard] = useState(false);
  const [note, setNote] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [noNews, setNoNews] = useState(false);
  // Switched on, the donor still chooses "in honour of" or "in memory of": never chosen for them.
  const [dedicating, setDedicating] = useState(false);
  const [dedicate, setDedicate] = useState<"honour" | "memory" | null>(null);
  const [dedicationName, setDedicationName] = useState("");
  const [agreed, setAgreed] = useState(false);
  // The monthly authorisation names an exact total: it counts only for the total that was ticked.
  const [authorisedTotal, setAuthorisedTotal] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // What happened, as a red error or a calm note while we wait; `help` adds how to reach a person.
  // `signIn`: the message also offers "Sign in to see your gifts" (a gift whose check link has expired, signed out).
  const [message, setMessageState] = useState<{ text: string; tone: MessageTone | "info"; help?: boolean; signIn?: boolean; fix?: boolean } | null>(null);
  // iPhone VoiceOver often doesn't speak a live region that appears on its own, so each message (what went wrong, "checking
  // your payment", "declined") is also spoken. Android reads the live region itself.
  useEffect(() => {
    if (message && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(inGiveWords(message.text, oneTap));
  }, [message, oneTap]);
  const setMessage = (text: string | null, tone: MessageTone | "info" = "error", help = false, signIn = false) => {
    setMessageState(text ? { text, tone, help, signIn } : null);
    setMessageAtEnd(false);
  };
  // A changed amount is checked afresh (below, as it is typed): an earlier "fix the amount" doesn't hang on.
  // Reset while rendering, the way React asks for state that follows another value.
  const [errorsAmount, setErrorsAmount] = useState(amount);
  if (errorsAmount !== amount) {
    setErrorsAmount(amount);
    if (errors.amount) {
      const { amount: _gone, ...rest } = errors;
      setErrors(rest);
      // The "things to fix" line follows (journey walk-through, 25/11/2026: it still said "the amount" after a good R30).
      if (message?.fix) {
        const text = fixListText(rest);
        setMessageState(text ? { ...message, text } : null);
      }
    }
  }
  // Whether the pinned message has more below what shows, so it can say "Scroll for more".
  const [messageBox, setMessageBox] = useState(0);
  const [messageContent, setMessageContent] = useState(0);
  const [messageAtEnd, setMessageAtEnd] = useState(false);
  // A small phone (iPhone SE, 568 tall): with a message showing, the footer keeps only the card line.
  const smallScreen = windowHeight < 700;
  const messageMax = Math.round(windowHeight * (keyboardUp ? 0.14 : 0.26));
  // A payment we haven't heard back about: the footer offers "Check again" instead of a second gift.
  const [unsettled, setUnsettled] = useState<{ reference: string; token: string; charged: boolean; summary: Snapshot; charityName: string; sentAt: string } | null>(null);
  // "I didn't pay: start again" asks first, on the screen (22/11/2026): the gift may still arrive if they did pay.
  const [askingStartAgain, setAskingStartAgain] = useState(false);
  // A saved-card charge we haven't heard back about: the form is held to exactly what was sent (same amount,
  // card, email) until the server says paid or declined, so no second donation can be started around it.
  const [heldAttempt, setHeldAttempt] = useState<Snapshot | null>(null);
  // Where each part of the form sits, so a failed tap scrolls to the first thing to fix.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const amountRef = useRef<TextInputInstance>(null);
  // The donor has opened the amount box to type their own (Other amount, or a tap on the box): an empty amount then
  // asks them to type one, not to tap Other amount (24/11/2026).
  const [ownAmountOpen, setOwnAmountOpen] = useState(false);
  const [sectionY, setSectionY] = useState<Record<string, number>>({});
  const at = (key: string) => (e: LayoutChangeEvent) => {
    const y = e.nativeEvent.layout.y;
    setSectionY((was) => (was[key] === y ? was : { ...was, [key]: y }));
  };
  // What the Give button is really doing: securing (our server makes the payment, or charges the saved card), opening
  // (the payment page), checking (asking the provider). The words and the sweep on the button follow it.
  const [busy, setBusy] = useState<GiveStage>(false);
  // Shown for a moment, on the button, once the provider has confirmed the gift as paid.
  const [confirmed, setConfirmed] = useState(false);
  // Where "Back" goes when there is no screen behind this one (opened cold from a link).
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/discover"));
  // Two taps in the same frame both see busy as false; the ref stops the second at once.
  const busyRef = useRef(false);
  // A saved-card charge whose answer was lost is asked about again under the same id, never charged twice.
  const attemptRef = useRef<string | null>(null);
  // Paid (or finished and being confirmed), shown here for donors whose giving history won't show it.
  const [done, setDone] = useState<SentGift | null>(null);
  const typedSomething = Boolean(amount || first || last || emailTyped || idNumber || taxNumber || street || suburb || town || postal || note);
  const heldOne = heldAttempt !== null;
  const waitingOne = unsettled !== null;
  const isDone = done !== null;
  // Leaving by the back gesture or the hardware button: ask first when something typed would be lost, while a
  // payment is being started or checked, or when a gift is waiting for its answer (lib/give-leave). A waiting gift is
  // kept on the phone (pending-gift-store), so leaving loses nothing: Progress and this screen go on asking.
  // `leftRef`: the donor has left (or this screen has closed), so a payment being started never opens its page over
  // another screen (review 23/11/2026).
  const leftRef = useRef(false);
  useEffect(() => {
    leftRef.current = false;
    return () => {
      leftRef.current = true;
    };
  }, []);
  const leaveAsk = leavePrompt({ done: isDone, typed: typedSomething, busy, held: heldOne, waiting: waitingOne });
  usePreventRemove(leaveAsk !== null, ({ repeat }) => {
    if (!leaveAsk) return repeat();
    confirmThen(leaveAsk.title, leaveAsk.body, leaveAsk.leave, () => {
      leftRef.current = true;
      repeat();
    }, leaveAsk.stay);
  });
  // Preview of the after-gift screen for design review, only in the design preview: ?demo=sent, or ?demo=confirming for the wait before the provider confirms.
  const [demoShown, setDemoShown] = useState(false);

  // A gift we hadn't heard the end of when this screen was left or the app was closed (even while the payment
  // page was open): picked up again for this person and charity, and asked about at once. The answer is shown
  // below, once the thank-you can be drawn (`resumed`).
  const [resumed, setResumed] = useState<{ outcome: string; gift: PendingGift; at: Date } | null>(null);
  const restoredFor = useRef<string | null>(null);
  // Someone else now (signed out, a sign-in that ended, another person signed in): nothing of the last person's stays
  // on this screen (shared phone, 06/12/2026). Their held saved-card attempt stays in their own record on the phone, so
  // the never-charge-twice guard is back when they sign in again.
  // The person, not the sign-in state: asked to agree to new Terms is still the same person (personOf).
  const person = owner;
  const [shownFor, setShownFor] = useState<string | null>(person);
  if (shownFor !== person) {
    setShownFor(person);
    if (personChanged(shownFor, person)) {
      // person-change reset: start (tests/app-give-reset.test.ts checks every useState is here or listed as kept)
      setHeldAttempt(null);
      setUnsettled(null);
      setResumed(null);
      setDone(null);
      setConfirmed(false);
      setAskingStartAgain(false);
      setLabel(startLabel);
      setMore(Boolean(startLabel));
      setFirst("");
      setLast("");
      setEmail(null);
      setEditingDetails(false);
      setMessageState(null);
      setErrors({});
      // Everything else they typed or chose, too (review 06/12/2026), and what the server said for them (a saved card,
      // a saved ID), asked again for whoever is here now.
      setAmount("");
      setOwnAmountOpen(false);
      setWant18a(false);
      setS18aWhen(null);
      setIdNumber("");
      setTaxNumber("");
      setStreet("");
      setSuburb("");
      setTown("");
      setPostal("");
      setUseSavedId(false);
      setNote("");
      setNoNews(false);
      setDedicating(false);
      setDedicate(null);
      setDedicationName("");
      setAnonymous(false);
      setMonthly(false);
      setCoverCharge(false);
      setSaveCard(false);
      setUseSavedCard(true);
      // Their agreement to the terms of this gift is theirs: the next person agrees for themselves.
      setAgreed(false);
      setAuthorisedTotal(null);
      setRememberState(false);
      setRemembered(null);
      setReady(undefined);
      setReadyAttempt((n) => n + 1);
      // person-change reset: end
    }
  }
  // The person signed in now, for code still running from an earlier tap (the details kept after paying).
  const ownerNow = useRef(owner);
  // Counts person changes, so code still running from an earlier tap knows the screen is now someone else's. Moved on
  // before anything is drawn for the new person (a layout effect, as in account.tsx), and the gift kept for them is
  // looked for again (restoredFor).
  const personEpoch = useRef(0);
  const attemptOwner = useRef(person);
  useLayoutEffect(() => {
    ownerNow.current = owner;
    if (personChanged(attemptOwner.current, person)) {
      attemptRef.current = null;
      rememberTouched.current = false;
      restoredFor.current = null;
      personEpoch.current += 1;
    }
    attemptOwner.current = person;
  }, [person, owner]);
  // Asked to look again for a kept gift: after a tap that ran across a change of person, whose own restore was skipped
  // while that tap held the screen (review 06/12/2026: a held attempt could be lost).
  const [restoreTick, setRestoreTick] = useState(0);
  // A pick-up skipped because a tap or check held the screen: retried the moment the screen is freed (restoreNow,
  // retryOnRelease), whoever is signed in by then.
  const restoreSkipped = useRef(false);
  const releaseBusy = () => {
    busyRef.current = false;
    if (retryOnRelease(restoreSkipped.current)) {
      restoreSkipped.current = false;
      setRestoreTick((n) => n + 1);
    }
  };
  const { refresh: refreshGiving } = account;
  // A gift left waiting before signing in, given with this account's email, is this person's too (pending-gift-store).
  const accountEmail = account.status === "signed-in" ? account.email : null;
  useEffect(() => {
    if (preview || !ownerKnown || !slug || !site) return;
    const who = `${owner ?? "-"}:${slug}`;
    if (restoredFor.current === who) return;
    let live = true;
    loadPendingGift(owner, slug, accountEmail).then(async (kept) => {
      if (!live || restoredFor.current === who) return;
      // Signed out, a gift from the phone's signed-out record shows only its charity and amount, never the email it was
      // given with: on a shared phone the person holding it now may not be the giver (06/12/2026, restoreChoice).
      const back = restoreChoice(kept, owner);
      // A tap still running holds the screen: looked for again once it ends (restoreSkipped), so not marked as done here.
      const now = restoreNow(back !== null, busyRef.current);
      if (now === "skip") {
        restoreSkipped.current = true;
        return;
      }
      restoredFor.current = who;
      if (!back) return;
      const p = back.gift;
      // The form shows the gift that was sent (amount, email, once-off or monthly), never "Your gift R0" under a
      // message about a gift it doesn't name (try-to-break-it pass, 22/11/2026).
      setAmount(p.summary.amountText ?? centsToInput(p.summary.cents));
      // The card charge comes back too (fresh review, 25/11/2026): without it the resent total differed from the held
      // one, and a saved-card gift could never be resolved.
      setCoverCharge((p.summary.cardChargeCents ?? 0) > 0);
      if (back.email) setEmail(back.email);
      if (back.label) setLabel(back.label);
      if (back.heldAttempt) {
        // A saved-card charge: held exactly as it was sent, under the same attempt id, so it is never charged twice.
        attemptRef.current = p.attemptId;
        setHeldAttempt(p.summary);
        setMonthly(false);
      } else setMonthly(p.summary.monthly);
      if (!p.reference || !p.token) {
        setMessage(savedCardStillGoing(waitingGiftLine(p), owner === null), "wait", true);
        return;
      }
      setUnsettled({ reference: p.reference, token: p.token, charged: p.charged, summary: p.summary, charityName: p.charityName, sentAt: p.sentAt });
      setMessage(checkingGift(waitingGiftLine(p), owner === null), "info");
      busyRef.current = true;
      setBusy("checking");
      const outcome = await paymentStatus(site, p.reference, p.token);
      busyRef.current = false;
      // Freed: a pick-up skipped meanwhile (the person changed during this check) is looked for again.
      if (retryOnRelease(restoreSkipped.current)) {
        restoreSkipped.current = false;
        setRestoreTick((n) => n + 1);
      }
      // Cleared even when this effect has run again meanwhile (the person or the site changed): the new run returns
      // early, so otherwise the button would stay on "Checking your payment…" for good (review 23/11/2026).
      setBusy(false);
      if (!live) return;
      if (settles(outcome)) {
        attemptRef.current = null;
        setHeldAttempt(null);
        void dropPendingGift(owner, slug, p.reference);
      }
      if (outcome === "paid") {
        haptic.success();
        void refreshAfterGiving(refreshGiving);
      }
      setResumed({ outcome, gift: p, at: new Date() });
    });
    return () => {
      live = false;
    };
  }, [preview, ownerKnown, owner, slug, site, refreshGiving, accountEmail, restoreTick]);

  // The proud screen says thank you here, so the tabs' "a donation arrived" thank-you doesn't pop up again over it.
  const { arrived, dismissArrived } = account;
  useEffect(() => {
    if (done && arrived.length) dismissArrived();
  }, [done, arrived, dismissArrived]);

  // Remembered details, once we know who is signed in (never the signed-out copy for a signed-in person). When the
  // person changes (sign-out on this screen) and has none of their own, the last person's details are taken off again.
  const accountKnown = account.status !== "loading";
  // Signed in (or the design preview, which stands for a signed-in donor): remembering is on unless switched off.
  const rememberByDefault = account.status === "signed-in" || preview;
  const filledFrom = useRef<RememberedDetails | null>(null);
  useEffect(() => {
    if (!accountKnown) return;
    let live = true;
    loadDetails(account.userId).then((d) => {
      if (!live) return;
      if (!d) {
        // Nothing remembered yet: on by default for a signed-in donor (13/11/2026, Yehuda: "should be already
        // ticked"), so the next gift is quicker; they can switch it off. Never for someone not signed in: on a
        // shared phone the next person would find their name and email.
        if (!rememberTouched.current) setRemember(rememberByDefault);
        const was = filledFrom.current;
        if (!was) return;
        filledFrom.current = null;
        setRemembered(null);
        setRemember(false);
        setFirst((v) => (v === was.first_name ? "" : v));
        setLast((v) => (v === was.last_name ? "" : v));
        setEmail((v) => (v === was.email ? null : v));
        return;
      }
      filledFrom.current = d;
      setRemembered(d);
      setRemember(true);
      setFirst(d.first_name);
      setLast(d.last_name);
      setEmail(d.email);
    });
    return () => {
      live = false;
    };
  }, [account.userId, accountKnown, rememberByDefault]);

  const { accessToken } = account;
  useEffect(() => {
    if (!GIVE_IN_APP || !site || !slug) return;
    let live = true;
    accessToken()
      .then((token) => checkReady(site, slug, campaignParam, undefined, token))
      .then((r) => live && setReady(r))
      // Anything unexpected shows "Try again", never an endless skeleton.
      .catch(() => live && setReady({ ok: false, message: "We couldn't reach Givezy. Please check your connection and try again." }));
    return () => {
      live = false;
    };
  }, [slug, campaignParam, readyAttempt, accessToken, site]);

  // Giving on the website: the amount and monthly choice made here go along, so the website starts with them.
  const websiteUrl = slug ? donateUrl(SITE_URL, slug, label, campaignParam, { amountCents: parseRandToCents(amount), monthly }) : null;
  // The preview and the demo always show the form (nothing is charged there); live, the switch decides (off in store
  // builds, so donors there give on the website) and then the server (giveScreenOpens, tested).
  const closedHere = !giveScreenOpens({ giveInApp: GIVE_IN_APP, preview, closedByServer: Boolean(ready && !ready.ok && ready.closed) });
  // A link to a charity that isn't in the directory (QA 02/12/2026): said here, not sent to a website page that doesn't exist.
  if (closedHere && charity === null) {
    return (
      <View style={styles.screen}>
        <TopBar title="Give" />
        <View style={{ padding: space.gutter }}>
          <EmptyState title="Charity not found" body="It may have been removed from the directory." action={{ label: "Back to Discover", onPress: leave }} />
        </View>
      </View>
    );
  }
  if (closedHere && heldAttempt) {
    // A saved-card gift whose answer was lost, and giving here is closed (off in this build, or switched off on the
    // server for everyone): only this screen could ask about it, and the website knows nothing of it, so no website
    // button here that could charge twice (review 06/12/2026). The same words as its card on Progress, where "Done"
    // removes it once checked.
    return (
      <View style={styles.screen}>
        <TopBar title="Give" />
        <View style={{ padding: space.gutter, gap: 20 }}>
          <View style={[styles.stateCard, { backgroundColor: colors.peach }]} accessibilityRole="alert">
            <Text style={styles.stateTitle} accessibilityRole="header">Your gift may still be going through</Text>
            <Text variant="bodyMuted">{`${giftTotalWords(heldAttempt)} to ${charity?.nameEn ?? "this charity"} from your saved card. ${SAVED_CARD_UNCHECKED} ${SAVED_CARD_REMOVE_LATER}`}</Text>
            <Text variant="label">{helpLine()}</Text>
          </View>
          <Button label="Back" variant="secondary" onPress={leave} />
        </View>
      </View>
    );
  }
  if (closedHere) {
    return (
      <View style={styles.screen}>
        <TopBar title="Give" />
        <View style={{ padding: space.gutter, gap: 20 }}>
          <View style={styles.stateCard}>
            <Bubbles items={[{ size: 120, color: colors.peach, at: { right: -40, top: -40 } }, { size: 22, color: colors.blue, ring: true, float: true, at: { left: 18, top: 18 } }, { size: 10, color: colors.orange, float: true, at: { right: 40, bottom: 30 } }]} />
            <Character name="heart-first-gift" width={Math.min(180, width - space.gutter * 2 - 80)} style={{ alignSelf: "center" }} />
            <Text style={styles.stateTitle} accessibilityRole="header">Give on our <Text style={[styles.stateTitle, styles.key]}>website</Text></Text>
            <Text variant="bodyMuted">You give on our secure website. It takes about a minute, and the gift shows here once it&apos;s paid.</Text>
          </View>
          <View style={{ gap: 10 }}>
            <Button label="Give on our website" onPress={() => openUrl(websiteUrl)} />
            <Button label="Back" variant="secondary" onPress={leave} />
          </View>
        </View>
      </View>
    );
  }

  const waitingForServer = Boolean(site) && ready === undefined;
  const serverFailed = ready && !ready.ok && !ready.closed;
  // Loading (undefined), not found (null) or could not load: never a blank screen.
  if (!charity || waitingForServer || serverFailed) {
    const retryAll = () => {
      retry();
      setReady(undefined);
      setReadyAttempt((n) => n + 1);
    };
    return (
      <View style={styles.screen}>
        <TopBar title="Give" />
        <View style={{ padding: space.gutter, gap: space.md }}>
          {serverFailed && !failed ? (
            <View style={{ gap: 12 }} accessibilityRole="alert">
              <View style={[styles.stateCard, { backgroundColor: colors.peach }]}>
                <Text style={styles.stateTitle}>We can&apos;t open giving in the app right now</Text>
                <Text variant="bodyMuted">Nothing has been charged. Check your connection and try again, or give on our website instead.</Text>
              </View>
              <Button label="Try again" onPress={retryAll} />
              <Button label="Give on our website" variant="secondary" onPress={() => openUrl(websiteUrl)} />
              <Text variant="label">{helpLine()}</Text>
            </View>
          ) : failed ? (
            <ErrorState body="We couldn't load this charity. Check your connection and try again." onRetry={retryAll} />
          ) : charity === null ? (
            <EmptyState title="Charity not found" body="It may have been removed from the directory." action={{ label: "Back to Discover", onPress: leave }} />
          ) : (
            <>
              {/* Words with the blocks (22/11/2026): what it's doing at once, then that it's slow, until the 35s "Try again". */}
              <LoadingNote first="Getting giving ready…" slowAfterMs={GIVE_STILL_CONNECTING_MS} />
              <SkeletonBlock height={64} />
              <SkeletonBlock height={220} />
            </>
          )}
        </View>
      </View>
    );
  }

  const server = ready?.ok ? ready : null;
  if (server && !server.accepting) {
    return (
      <View style={styles.screen}>
        <TopBar title="Give" />
        <View style={{ padding: space.gutter }}>
          {server.paused ? (
            <EmptyState title="Giving is paused" body={`${GIVING_PAUSED_MESSAGE} ${helpLine()}`} action={{ label: "Back", onPress: leave }} />
          ) : (
            <EmptyState title="Not taking donations yet" body={`${charity.nameEn} can't take online donations right now, so nothing was charged. Please try again later. ${helpLine()}`} action={{ label: "Back", onPress: leave }} />
          )}
        </View>
      </View>
    );
  }

  const finish = () => {
    dismissArrived();
    if (router.canGoBack()) router.back();
    else router.replace("/home");
  };
  if (done) {
    const paidFor = charity.impactUnit ? impactLine(done.cents, charity.impactUnit, { you: true, monthly: done.monthly }) : null;
    return (
      <GiftSent
        gift={done}
        charityName={charity.nameEn}
        impact={paidFor ? `${paidFor}.` : (charity.impact ?? null)}
        shareText={charityShareText(SITE_URL, charity)}
        onDone={finish}
        firstName={firstNameOf(first)}
        hero={<CharityImage charity={charity} live={!preview} rounded={false} bare veil style={StyleSheet.absoluteFill} />}
        // One calm next step after a once-off gift (not for a campaign gift, which can't be monthly): make it monthly, with the same amount.
        monthlyOffer={
          !done.monthly && !done.confirming && !campaignParam && slug
            ? {
                amount: rand(done.cents),
                onPress: () => {
                  dismissArrived();
                  router.replace({ pathname: "/give/[slug]", params: { slug, monthly: "1", amount: String(done.cents) } });
                },
              }
            : null
        }
      />
    );
  }

  // The campaign counts only once the server says it is still running (so a gift never quietly
  // goes to the charity in general because the app hadn't loaded it yet). The preview has no server.
  const campaignId = campaignParam && !campaignClosed && (server ? server.campaignOpen : (charity.campaigns ?? []).some((c) => c.id === campaignParam)) ? campaignParam : undefined;
  const campaignEnded = Boolean(campaignParam) && !campaignId;
  const campaign = campaignId ? ((charity.campaigns ?? []).find((c) => c.id === campaignId) ?? null) : null;
  const minGift = server?.minGiftCents ?? (preview ? sampleGiftLimits.minCents : 0);
  const maxGift = server?.maxGiftCents ?? (preview ? sampleGiftLimits.maxCents : null);
  const gift = parseRandToCents(amount);
  // "Cover the card charge": shown only when the server sent the provider's rates (never a made-up figure).
  const rates = server?.cardChargeRates ?? null;
  // Never lets a silly figure crash the screen: the server checks the real total again before any payment.
  const cardCharge = (() => {
    if (!(coverCharge && rates && gift !== null && gift > 0)) return 0;
    try {
      return cardChargeToCover(gift, rates);
    } catch {
      return 0;
    }
  })();
  // The amount's problem, as the Give check words it (null when it can be given). The button names a total only when
  // the gift can be given: the gift, plus the card charge when the donor covers it.
  const amountError = giftAmountError(amount, gift, minGift, maxGift, ownAmountOpen);
  // A saved-card gift an older app version sent with a contribution to Givezy, still unresolved: asked about again
  // exactly as it was sent, so the server matches the attempt and answers about that charge (review 04/12/2026).
  // Always 0 for a gift given in this version.
  const heldContribution = heldAttempt?.contributionCents ?? 0;
  const giftTotal = givableTotal(gift, amountError, cardCharge);
  const total = giftTotal === null ? null : giftTotal + heldContribution;
  // While a saved-card attempt is unresolved the gift can't become monthly: that would bypass the attempt check.
  const isMonthly = monthly && !campaignId && !heldAttempt;
  // What the typed amount pays for, by the charity's own figure (none when it set no figure).
  const amountImpact = charity?.impactUnit && gift && gift >= minGift && (maxGift === null || gift <= maxGift) ? impactLine(gift, charity.impactUnit, { monthly: isMonthly }) : null;
  const authorised = isMonthly && total !== null && authorisedTotal === total;
  const s18aAvailable = server ? server.receiptsAvailable : charity.issues18a;
  const savedLast4 = server?.savedIdLast4 ?? null;
  // "After paying" unless the donor picks "now", saved ID or not (11/12/2026, as on the website).
  const detailsLater = s18aAvailable && want18a && (s18aWhen ?? "later") === "later";
  const usingSavedId = s18aAvailable && want18a && !detailsLater && Boolean(savedLast4) && useSavedId;
  const showDetailFields = !remembered || editingDetails;
  // Saved cards need a signed-in donor giving with their account's own email, and a once-off gift (monthly gifts are set up on the payment page).
  // Design review: ?demo=card shows the saved-card choices in the preview, which has no server.
  const demoCard = preview && demo === "card" && SAVED_CARDS;
  const cardsOpen = demoCard || (SAVED_CARDS && server?.savedCardsOpen === true && account.status === "signed-in" && !isMonthly && email.trim().toLowerCase() === (account.email ?? "").toLowerCase());
  const savedCard = demoCard ? { brand: "visa", last4: "4242", expires: "12/2030" } : cardsOpen ? (server?.savedCard ?? null) : null;
  const payWithSaved = heldAttempt !== null || (Boolean(savedCard) && useSavedCard);
  const offerSave = cardsOpen && !payWithSaved;

  /** What the after-gift screen shows: this gift added to the goal and the streak, and honest badges. */
  /** `cents` is the gift to the charity only. A gift sent by an older app version may carry a contribution to Givezy, which never counts towards a goal. */
  /** `reference`: the donation, so a gift already in the (refreshed) history is never added to the ring twice. */
  function sentSummary(s: Snapshot, confirming: boolean, reference?: string | null): SentGift {
    const { cents, contributionCents, email: mail, monthly: wasMonthly } = s;
    const today = jhbToday();
    const seen = inHistory(history, reference);
    const rows = seen.counted ? [...history, ...elsewhere] : [...history, ...elsewhere, { date: today, cents, label: cleanLabel(s.label) }];
    const pr = goal && counts(goal, cleanLabel(s.label)) ? goalProgress(goal, rows, income.value, today) : null;
    // Still their first gift when the fresh history holds only this one.
    const first = firstEver || (seen.firstOnly && account.status === "signed-in" && account.live !== null && !account.live.fromCache);
    const firstHere = first ? isFirstGift({ signedIn: account.status === "signed-in", freshHistoryEmpty: true, newDonor, invited }) : firstGift;
    const badges = [
      first ? "First gift on Givezy" : null,
      wasMonthly ? "Monthly giver" : null,
      s18aAvailable && want18a ? (detailsLater ? "s18A details still to add, from your account on our website" : "s18A receipt at tax time") : null,
      pr && goal ? `Counts towards ${goalInSentence(goal.name)}` : null,
    ].filter((b): b is string => Boolean(b));
    const inviteNow = (demo === "invite" && preview) || shouldInviteGoal({ goalsReady: goals.status === "ready", goalCount: goals.value.length, firstGift: firstHere, confirming });
    const invite: GoalInvite | null = inviteNow
      ? {
          labels: [],
          signedIn: account.status === "signed-in",
          // With this first gift counted, so "your first gift already counts" is true on screen.
          progressFor: (g) => {
            const p = goalProgress(g, rows, income.value, today);
            const t = p.targetCents;
            return { percent: t ? Math.min(100, Math.floor((p.givenCents * 100) / t)) : null, givenCents: p.givenCents, targetCents: t ?? null };
          },
          save: async (g) => (await saveGoals([g], owner)).ok,
          shown: () => void markGoalInvited(),
          goHome: () => { dismissArrived(); router.dismissTo("/home"); },
        }
      : null;
    return {
      cents,
      contributionCents,
      monthly: wasMonthly,
      email: mail,
      invite,
      confirming,
      goal: pr && goal && pr.targetCents ? { name: goal.name, percent: Math.floor((pr.givenCents * 100) / pr.targetCents), givenCents: pr.givenCents, targetCents: pr.targetCents } : null,
      streak: monthsInARow(rows.map((r) => r.date), today),
      badges,
    };
  }
  if ((demo === "sent" || demo === "invite" || demo === "confirming") && preview && !demoShown) {
    setDemoShown(true);
    setDone(sentSummary({ cents: 18_000, contributionCents: 0, email: "sarah@example.co.za", monthly: false, label }, demo === "confirming"));
  }
  // The answer about a gift picked up again (see `resumed` above): the thank-you when paid, else what happened.
  if (resumed) {
    const { outcome, gift: g, at: checkedAt } = resumed;
    setResumed(null);
    if (settles(outcome)) {
      setUnsettled(null);
      if (g.charged) setHeldAttempt(null);
    }
    if (outcome === "paid") {
      setMessage(null);
      setDone(sentSummary(g.summary, false, g.reference));
    } else {
      const o = messageOutcome(outcome);
      setMessage(`${giftOf(waitingGiftLine(g), !signedIn)} ${afterPaymentMessage(o, g.charged, o === "unknown" ? undefined : checkedAt, signedIn)}`, afterPaymentTone(o), true, o === "expired" && !signedIn);
    }
  }

  function check() {
    const e: Record<string, string> = {};
    if (amountError) e.amount = amountError;
    // With an s18A receipt, names go on the receipt and in the charity's SARS file: only what that file can hold (the
    // website's rule, shared, 23/11/2026). Without one, names stay as typed.
    const wants = s18aAvailable && want18a;
    if (!first.trim()) e.first_name = "Enter your first name";
    else if (wants && sarsTextProblem(first.trim(), "name")) e.first_name = sarsTextProblem(first.trim(), "name")!;
    if (!last.trim()) e.last_name = "Enter your surname";
    else if (wants && sarsTextProblem(last.trim(), "name")) e.last_name = sarsTextProblem(last.trim(), "name")!;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) e.email = "Enter a valid email address";
    if (detailsLater) {
      // Nothing to check now: the details are added after paying, from the account on our website.
    } else if (wants && !usingSavedId) {
      // What is wrong with the number, in the website's words.
      const id = saIdProblem(idNumber);
      if (id) e.id_number = id;
      const tax = giveTaxNumberProblem(taxNumber, "individual");
      if (tax) e.tax_reference = tax;
    }
    if (wants && !detailsLater) {
      if (!usingSavedId) {
        if (!street.trim()) e.address_line1 = ADDRESS_MESSAGES.streetEmpty;
        if (!town.trim()) e.city = ADDRESS_MESSAGES.cityEmpty;
        const postalWrong = postalCodeProblem(postal);
        if (postalWrong) e.postal_code = postalWrong;
      }
      // Too long for SARS's file, or a character it can't hold: the website's check.
      for (const [k, m] of Object.entries(sarsAddressProblems({ address_line1: street.trim(), suburb: suburb.trim(), city: town.trim() }))) e[k] ??= m;
    }
    if (usingSavedId && email.trim().toLowerCase() !== (account.email ?? "").toLowerCase()) e.id_number = `Your saved ID number goes with ${account.email}. Give with that email, or use a different number.`;
    if (dedicating && !dedicate) e.dedication_kind = "Choose in honour of or in memory of";
    if (dedicating && !dedicationName.trim()) e.dedication_name = "Enter their name, or switch the dedication off";
    if (isMonthly && !authorised) e.monthly_authorised = "Please confirm you authorise the monthly payments";
    if (!agreed) e.agreed = "Please confirm so we can record your donation";
    if ((e.first_name || e.last_name || e.email) && remembered) setEditingDetails(true);
    return e;
  }

  /** "2 things to fix: your surname and postal code." and scroll up to the first of them. */
  function showProblems(e: Record<string, string>) {
    const keys = Object.keys(e);
    const text = fixListText(e);
    if (text) {
      setMessageState({ text, tone: "error", fix: true });
      setMessageAtEnd(false);
    }
    if (keys.some((k) => SECTION_OF[k] === "more")) setMore(true);
    const ys = keys.map((k) => sectionY[SECTION_OF[k] ?? ""]).filter((y): y is number => typeof y === "number");
    if (ys.length) scrollRef.current?.scrollTo({ y: Math.max(0, Math.min(...ys) - 12), animated: true });
  }

  /** A saved-card charge with no answer yet: kept on the phone under its attempt id, so it is asked about again, never charged twice. */
  async function keepAttempt(s: Snapshot, attempt: string | null = attemptRef.current): Promise<KeepResult> {
    if (!attempt) return { kind: "failed" };
    return keepPendingGiftResult(owner, {
      slug: charity!.slug,
      charityName: charity!.nameEn,
      reference: null,
      token: null,
      charged: true,
      attemptId: attempt,
      detailsLater,
      summary: s,
      sentAt: new Date().toISOString(),
    });
  }

  async function give() {
    if (busy || busyRef.current) return;
    busyRef.current = true;
    try {
      await giveOnce();
    } finally {
      releaseBusy();
    }
  }

  async function giveOnce() {
    // Who pressed Give: details are remembered only for them, and only if they are still signed in afterwards.
    const startedAs = owner;
    const e = check();
    setErrors(e);
    setMessage(null);
    if (Object.keys(e).length || total === null) {
      haptic.tap();
      showProblems(e);
      return;
    }
    // Offline: the note above the button says so, but the gift is still tried. A phone's own network reading can be
    // wrong (a VPN, some mobile networks), and a wrong "offline" must never cost a gift; when it is right, the request
    // fails with the usual plain message and everything typed stays (code review 04/12/2026).
    if (!site) {
      setMessage(`This is the demo, so no payment is taken. In the real app this opens the secure payment page for ${rand(total)}.`, "info");
      return;
    }
    setBusy("securing");
    const details = {
      donor_type: "individual" as const,
      email: email.trim(),
      first_name: first.trim(),
      last_name: last.trim(),
      wants_18a: s18aAvailable && want18a,
      s18a_when: detailsLater ? ("later" as const) : undefined,
      id_number: s18aAvailable && want18a && !usingSavedId && !detailsLater ? idNumber.trim() || undefined : undefined,
      tax_reference: s18aAvailable && want18a && !usingSavedId && !detailsLater ? taxNumber.replace(/\s/g, "") || undefined : undefined,
      address_line1: s18aAvailable && want18a && !detailsLater ? street.trim() || undefined : undefined,
      suburb: s18aAvailable && want18a && !detailsLater ? suburb.trim() || undefined : undefined,
      city: s18aAvailable && want18a && !detailsLater ? town.trim() || undefined : undefined,
      postal_code: s18aAvailable && want18a && !detailsLater ? postal.trim() || undefined : undefined,
      message: note.trim() || undefined,
      giving_label: cleanLabel(label) ?? undefined,
      is_anonymous: anonymous,
      no_news: noNews,
      dedication_kind: dedicating && dedicate ? dedicate : undefined,
      dedication_name: dedicating ? dedicationName.trim() : undefined,
      monthly: isMonthly,
      monthly_authorised: authorised,
      age_confirmed: agreed,
      popia_consent: agreed,
    };
    const sent: Snapshot = { cents: gift!, contributionCents: heldContribution, ...(cardCharge > 0 ? { cardChargeCents: cardCharge } : {}), email: details.email, monthly: isMonthly, label, amountText: amount };
    // A saved-card charge is kept on the phone under its attempt id *before* it is sent (review 16/11/2026): if the app
    // is closed or the phone dies while the charge is on its way, the next visit asks about that same attempt instead of
    // starting a new one, so the card can never be charged twice. A storage failure doesn't stop the gift (as before).
    let keptFirst = false;
    // A brand-new attempt id: if the server then answers plainly (not "no reply" or "still checking"), nothing can
    // have been charged under it, so a refusal frees it (review 18/11/2026: otherwise an ordinary refusal held it for ever).
    const freshAttempt = payWithSaved && attemptRef.current === null;
    if (payWithSaved) attemptRef.current ??= newAttemptId();
    // The attempt id as it is now, used for every record of this tap: if the person changes while it is on its way, the
    // screen lets go of attemptRef, but the gift is still kept under this id (review 06/12/2026).
    const attempt = payWithSaved ? attemptRef.current : null;
    // Whether the person using the app changed since Give was pressed: then the records are still kept for the person
    // who pressed it (this render's `owner`), but nothing more is shown on this screen, now someone else's.
    const epoch = personEpoch.current;
    const gone = () => personEpoch.current !== epoch;
    // A payment-page tap looks first too: an earlier saved-card attempt kept for this charity holds it (heldBy).
    const keep = payWithSaved ? await keepAttempt(sent, attempt) : heldBy(await loadPendingGift(owner, charity!.slug));
    keptFirst = keep?.kind === "kept";
    // Anything that goes wrong before our server answers (the sign-in token, a bad address) has charged nothing:
    // say so, and free the Give button, instead of leaving it stuck on "Opening the payment page…".
    let r: Awaited<ReturnType<typeof startPayment>>;
    let started: Awaited<ReturnType<typeof startUnlessHeld<Awaited<ReturnType<typeof startPayment>>>>>;
    try {
      // Held by an earlier saved-card attempt still kept on the phone (maybe charged): nothing is sent (startUnlessHeld).
      started = await startUnlessHeld(keep, async () => startPayment(
        site,
        {
          slug: charity!.slug,
          giftCents: gift!,
          // Never a contribution to Givezy from the app (Yehuda, 04/12/2026); the server refuses one on a new gift.
          // Only a held gift from an older version carries its own, so it is asked about as it was sent.
          contributionCents: heldContribution,
          coverCardCharge: cardCharge > 0 || undefined,
          shownTotalCents: total,
          campaignId,
          useSavedId: usingSavedId || undefined,
          saveCard: (offerSave && saveCard) || undefined,
          useSavedCard: payWithSaved || undefined,
          attemptId: attempt ?? undefined,
          details,
        },
        undefined,
        // Always sent while signed in: a gift given with the donor's own email counts as theirs, so next time we can offer
        // "Use my ID ending 1234" (sweep of 18/11/2026). A guest has no token.
        await account.accessToken(),
      ));
    } catch {
      setBusy(false);
      if (payWithSaved) {
        if (!gone()) setHeldAttempt(sent);
        await keepAttempt(sent, attempt);
      }
      if (gone()) return;
      setMessage(
        payWithSaved
          ? "Something went wrong before we could check your card, and we don't know yet whether it was charged. Your gift is held as it was. Hold to give again: we check first, and never charge twice."
          : "Something went wrong before the payment page opened, so nothing was charged. Your details are still here. Hold to give when you're ready to try again.",
        payWithSaved ? "wait" : "error",
        true,
      );
      return;
    }
    // The earlier attempt is put back exactly as it was sent, under its own id, so the next tap asks about it and the
    // card is never charged twice (review 06/12/2026).
    const holdEarlier = (held: PendingGift) => {
      setBusy(false);
      if (gone()) return;
      attemptRef.current = held.attemptId;
      setHeldAttempt(held.summary);
      setAmount(held.summary.amountText ?? centsToInput(held.summary.cents));
      setCoverCharge((held.summary.cardChargeCents ?? 0) > 0);
      if (held.summary.email) setEmail(held.summary.email);
      setMonthly(false);
      setMessage(
        `We're still checking your earlier gift of ${rand(snapshotTotal(held.summary))} from your saved card, so it has been put back as it was. Hold to give again: we check first, and never charge twice.`,
        "wait",
        true,
      );
    };
    if ("held" in started) return holdEarlier(started.held);
    r = started.started;
    // A refusal ends this attempt. No answer keeps its id for the next tap, and so does "already
    // used with other details": the first tap may have charged, so a changed amount keeps hitting
    // the same id (and the server's refusal) until this screen is closed. A saved-card charge keeps
    // its id until we know it was paid or declined (below), so "try again" can never charge twice.
    // With a saved card, only an answer that says plainly nothing was charged ends the attempt (declined, or refused
    // for another reason): any other refusal ("still sending", "couldn't check", sign in again) may come while an
    // earlier charge under this id is still on its way, so the id is kept and the next tap asks about it again
    // (review 18/11/2026: dropping it there could charge twice).
    const sentAttempt = attempt;
    const nothingCharged = !r.ok && (r.savedCardDeclined === true || r.offerPaymentPage === true || (freshAttempt && !("noReply" in r) && !r.stillChecking && !r.attemptMismatch));
    if (gone()) {
      // Someone else is using the app now: only this tap's records, kept for the person who pressed Give, and nothing
      // shown. A saved-card charge is kept under its attempt id whatever the answer, unless plainly nothing was charged.
      setBusy(false);
      if (r.ok && r.charged) {
        await keepPendingGift(owner, startedGift({ slug: charity!.slug, charityName: charity!.nameEn, reference: r.reference, token: r.token, charged: true, attempt, detailsLater, summary: sent, sentAt: new Date().toISOString() }));
      } else if (r.ok && attempt && keptFirst) {
        // A payment page instead of the saved card: nothing was charged to the card and the page is never opened
        // now, so the attempt kept first is not left behind as "from your saved card".
        void dropPendingAttempt(owner, charity!.slug, attempt);
      } else if (payWithSaved && attempt && !r.ok && nothingCharged) void dropPendingAttempt(owner, charity!.slug, attempt);
      else if (payWithSaved && attempt && !r.ok) await keepAttempt(heldAttempt ?? sent, attempt);
      return;
    }
    if (!r.ok && !("noReply" in r) && !r.attemptMismatch && (!payWithSaved || nothingCharged)) attemptRef.current = null;
    if (r.ok && !r.charged) attemptRef.current = null;
    if (attemptRef.current === null && (heldAttempt || keptFirst)) {
      setHeldAttempt(null);
      // The held (or just kept) saved-card attempt is over: refused with nothing charged, or a payment page instead.
      if (!r.ok && sentAttempt) void dropPendingAttempt(owner, charity!.slug, sentAttempt);
    }
    // Kept after a refusal: held exactly as sent, so a changed amount can't start a second charge.
    if (!r.ok && payWithSaved && attemptRef.current !== null && !("noReply" in r) && !r.attemptMismatch) {
      setHeldAttempt(heldAttempt ?? sent);
      if (!keptFirst) await keepAttempt(heldAttempt ?? sent);
    }
    if (!r.ok) {
      setBusy(false);
      // A declined saved card: offer the payment page, where another card can be used.
      // The provider turned the saved card down for another reason (nothing charged): the payment page too.
      if (r.savedCardDeclined || r.offerPaymentPage) setUseSavedCard(false);
      if ("noReply" in r) {
        if (payWithSaved) {
          setHeldAttempt(sent);
          await keepAttempt(sent);
        }
        setMessage(
          payWithSaved
            ? "We couldn't hear back from Givezy, so we don't know yet whether your card was charged. Your gift is held exactly as it was. Hold to give again: we check first, and never charge twice."
            : newCardNoReplyMessage(r.message),
          payWithSaved ? "wait" : "error",
          true,
        );
        return;
      }
      if (r.attemptMismatch) {
        // The amount or email was changed while a saved-card charge is unresolved: put the gift back as it
        // was sent, so the next tap asks about that charge instead of starting a new one.
        const held = heldAttempt ?? sent;
        setHeldAttempt(held);
        await keepAttempt(held);
        setAmount(held.amountText ?? amount);
        setCoverCharge((held.cardChargeCents ?? 0) > 0);
        setEmail(held.email);
        setMonthly(false);
        setMessage(
          `We're still checking your earlier gift of ${rand(snapshotTotal(held))} from your saved card, so it has been put back as it was. Hold to give again: we check first, and never charge twice.`,
          "wait",
          true,
        );
        return;
      }
      if (r.campaignEnded) {
        setCampaignClosed(true);
        setMessage("That campaign has just ended. Nothing was charged. Hold to give again and your gift goes to " + charity!.nameEn + ".", "error", true);
        return;
      }
      if (r.fieldErrors) {
        setErrors(r.fieldErrors);
        // A problem with a detail folded away under "Giving as" opens it, so it can be seen and fixed.
        if (remembered && ["first_name", "last_name", "email", "phone"].some((k) => r.fieldErrors?.[k])) setEditingDetails(true);
        showProblems(r.fieldErrors);
        return;
      }
      setMessage(r.message, r.stillChecking ? "wait" : "error", !r.quote);
      if (r.quote) {
        setAuthorisedTotal(null);
        // The server's total differs from the one shown: ask again for the charity's limits and rates, so the button shows the new total.
        setReadyAttempt((n) => n + 1);
      }
      return;
    }
    // Our server has made the payment: the payment page is next (a saved-card gift has no page, only the check below).
    if (!r.charged) setBusy("opening");
    // Kept on the phone before the payment page opens, so a phone that closes the app meanwhile still asks about it
    // when the donor comes back (Progress, and this screen when it opens again).
    const sentAtNow = new Date().toISOString();
    // A saved-card tap answered with a payment page: nothing was charged to the card, so its attempt kept first is
    // dropped before the page's own record is kept (which may not replace it: mayReplace), as when the person changed.
    if (!r.charged && sentAttempt) await dropPendingAttempt(owner, charity!.slug, sentAttempt);
    const keptNow = await keepPendingGiftResult(
      owner,
      startedGift({ slug: charity!.slug, charityName: charity!.nameEn, reference: r.reference, token: r.token, charged: Boolean(r.charged), attempt, detailsLater, summary: sent, sentAt: sentAtNow }),
    );
    // Refused because an earlier saved-card attempt for this charity is kept (it arrived since the check above): the
    // payment page is not opened, so nothing is paid on it, and the earlier attempt is held as above.
    if (keptNow.kind === "held") return holdEarlier(keptNow.stored);
    // "Add my details after paying": Receipts doesn't count this gift towards an s18A receipt until they are added.
    if (detailsLater) void markDetailsLater(owner, r.reference);
    // The phone number is no longer asked on the give screen (04/11/2026); a number remembered earlier is dropped.
    const mine = { first_name: details.first_name, last_name: details.last_name, email: details.email, phone: "" };
    // Only for the person who pressed Give, still signed in (sameGiver): not for whoever is signed in by now.
    if (sameGiver(startedAs, ownerNow.current)) {
      if (remember) await saveDetails(startedAs, mine);
      else if (remembered) await forgetDetails(startedAs);
    }
    // Someone else now: the gift is kept (above) for the person who gave it, and Progress asks about it for them.
    if (gone()) {
      setBusy(false);
      return;
    }

    // Left while it was being started: kept on the phone (above), so Progress asks about it, but nothing opens now.
    const next = afterPaymentMade(leftRef.current, Boolean(r.charged));
    if (next === "stop") {
      setBusy(false);
      return;
    }
    let shown: "returned" | "closed" = "returned";
    // Paid with the saved card: there is no payment page, only the check below.
    if (next === "open-page" && !r.charged) {
      try {
        shown = await openGivingPage(r.redirectUrl, (u, returnTo) => WebBrowser.openAuthSessionAsync(u, returnTo, { preferEphemeralSession: true }), paymentPageOrigins(site));
      } catch {
        setBusy(false);
        void dropPendingGift(owner, charity!.slug, r.reference);
        if (gone()) return;
        setMessage("We couldn't open the payment page, so nothing was charged. Your details are still here. Hold to give when you're ready to try again.", "error", true);
        return;
      }
    }
    if (gone()) {
      setBusy(false);
      return;
    }
    // Closing the page doesn't say whether the donor paid: ask. Coming back from a finished
    // payment, the provider's confirmation can take a few seconds, so ask once more.
    setBusy("checking");
    let outcome = await paymentStatus(site, r.reference, r.token);
    // A saved-card charge has no payment page to come back from, so "pending" is not an answer:
    // ask a few more times before giving up.
    const asks = r.charged ? 4 : shown === "returned" ? 1 : 0;
    // Ends early once the person has changed: the gift is kept for the person who gave it, and Progress asks for them.
    for (let i = 0; i < asks && !gone() && (outcome === "pending" || outcome === "unknown"); i++) {
      await new Promise((ok) => setTimeout(ok, 3_000));
      outcome = await paymentStatus(site, r.reference, r.token);
    }
    setBusy(false);
    // Someone else now: the gift stays kept for the person who gave it, and Progress settles it for them.
    if (gone()) return;
    // What the answer means (give-after.ts): back from the page with the provider still catching up counts as given;
    // no answer at all ("unknown") never does; a saved-card charge counts only when paid.
    const after = afterReply(outcome, Boolean(r.charged), shown);
    const finished = after.finished;
    // Paid or declined settles a saved-card attempt; anything else keeps its id, so "Give" asks again instead of charging again.
    if (after.attempt === "clear") {
      attemptRef.current = null;
      setHeldAttempt(null);
    }
    // Still unsettled: held exactly as sent, so the amount can't change and the payment page can't replace it.
    else if (after.attempt === "hold") setHeldAttempt(sent);
    if (!finished) {
      haptic.tap();
      const o = after.say;
      const waiting = after.waiting;
      setUnsettled(waiting ? { reference: r.reference, token: r.token, charged: Boolean(r.charged), summary: sent, charityName: charity!.nameEn, sentAt: sentAtNow } : null);
      // Declined or not found: nothing to wait for. Still waiting: kept on the phone (above) until we hear.
      if (after.drop) void dropPendingGift(owner, charity!.slug, r.reference);
      setMessage(afterPaymentMessage(o, Boolean(r.charged), o === "unknown" ? undefined : new Date(), signedIn), afterPaymentTone(o), true, o === "expired" && !signedIn);
      return;
    }
    // The success moment (buzz, tick and burst on the button) is only for a gift the provider confirmed as paid. A gift
    // we only believe went through (back from the page, provider still catching up) opens the thank-you quietly.
    if (celebrates(outcome)) haptic.success();
    else haptic.tap();
    // Paid, or back from a finished payment page: the thank-you shows now and the history catches up. A gift the
    // server still calls pending stays kept on the phone, so Progress keeps checking it until it is paid, didn't go
    // through, or isn't found: a late decline is then still shown (review 12/11/2026).
    if (outcome === "paid") void dropPendingGift(owner, charity!.slug, r.reference);
    void refreshAfterGiving(account.refresh);
    if (celebrates(outcome)) {
      setConfirmed(true);
      await new Promise((ok) => setTimeout(ok, TICK_MS));
      setConfirmed(false);
    }
    if (gone()) return;
    setDone(sentSummary(sent, outcome !== "paid", r.reference));
  }

  /** "Check again": ask the payment provider about the unsettled payment, without starting a new one. */
  async function checkAgain() {
    if (!unsettled || busy || busyRef.current) return;
    busyRef.current = true;
    setBusy("checking");
    const epoch = personEpoch.current;
    try {
      const outcome = await paymentStatus(site, unsettled.reference, unsettled.token);
      setBusy(false);
      // Someone else now: nothing of this check is shown; the gift is still kept for the person who gave it.
      if (personEpoch.current !== epoch) return;
      const after = afterCheckAgain(outcome, unsettled.charged);
      if (after.settled) {
        setUnsettled(null);
        void dropPendingGift(owner, charity!.slug, unsettled.reference);
        if (after.clearAttempt) {
          attemptRef.current = null;
          setHeldAttempt(null);
        }
      }
      if (outcome === "paid") {
        setMessage(null);
        haptic.success();
        void refreshAfterGiving(account.refresh);
        // The thank-you shows what was paid, not what is in the form now; a gift the history already has isn't added twice.
        setDone(sentSummary(unsettled.summary, false, unsettled.reference));
        return;
      }
      const o = after.say;
      setMessage(`${giftOf(waitingGiftLine(unsettled), !signedIn)} ${afterPaymentMessage(o, unsettled.charged, o === "unknown" ? undefined : new Date(), signedIn)}`, afterPaymentTone(o), true, o === "expired" && !signedIn);
    } finally {
      releaseBusy();
    }
  }

  // A quoted character from what the donor typed keeps its own direction next to the full stop (isolateQuoted).
  const err = (k: string): string | undefined => (errors[k] ? isolateQuoted(errors[k]) : undefined);
  // The label used last time at this charity, named (never chosen) for the donor while this gift has none.
  const lastHere = slug ? lastLabel(history, slug) : null;
  // Long amounts step down a size so the whole figure fits the card on one line, "R99 999 999 999" included (04/12/2026).
  const amountFit = amount.length > (width < 340 ? 10 : 12) ? { fontSize: 26, lineHeight: 36 } : amount.length > (width < 340 ? 7 : 9) ? { fontSize: 34, lineHeight: 44 } : amount.length > (width < 340 ? 5 : 6) ? { fontSize: 44, lineHeight: 54 } : null;
  const locked = busy !== false || confirmed || heldAttempt !== null;
  const chosenExtras = [
    label ? `${label} label` : null,
    anonymous ? "Anonymous" : null,
    noNews ? "No news" : null,
    note.trim() ? "Message" : null,
    dedicating ? "Dedication" : null,
    saveCard ? "Save card" : null,
  ].filter((x): x is string => Boolean(x));
  const moreSummary = chosenExtras.length ? `On: ${chosenExtras.join(", ")}` : `label, message, anonymous, dedication`;
  const buttonLabel = busy ? stageLabel(busy, payWithSaved) : total ? `Give ${rand(total)}${isMonthly ? " every month" : ""}` : "Give";
  // The goal question only makes sense when the goal counts some labels: Yes puts its label on the gift.
  const goalLabel = goal?.counts?.[0] ?? null;
  const counting = goal ? counts(goal, cleanLabel(label)) : false;

  return (
    <View style={styles.screen}>
      <TopBar title={`Giving to ${charity.nameEn}`} fallback="/discover" />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView ref={scrollRef} contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: 8, gap: 20, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          {campaign ? <CampaignCard campaign={campaign} compact /> : null}
          {campaignEnded ? (
            <View style={styles.note} accessibilityRole="alert">
              <Text>That campaign has ended. Your gift goes to {charity.nameEn}.</Text>
            </View>
          ) : null}
          {/* The amount, big, on blue, with what a gift does in the charity's own words. */}
          <View style={styles.amountCard} onLayout={at("amount")}>
            {/* The website's blue colour-block card: a lavender ring and an orange dot bleeding off its edges. The ring sits
                in the top corner, above the amount and away from the + button (04/12/2026: it covered both). */}
            <Bubbles
              items={[
                { size: 100, color: colors.lilac, ring: true, at: { right: -50, top: -58 } },
                { size: 16, color: colors.orange, float: true, at: { right: 64, top: 14 } },
                { size: 8, color: colors.lilac, float: true, at: { right: 98, top: 34 } },
              ]}
            />
            <Text style={styles.amountKicker}>Your gift</Text>
            <AmountSwipe cents={gift} min={minGift} max={maxGift} disabled={locked} onChange={(c) => setAmount(shownAmount(c))}>
            <View style={styles.amountRow}>
              {/* Before an amount is chosen: "Choose an amount", never an "R0" that reads like a R0 gift (walk-through, 25/11/2026). */}
              {amount ? <Text style={[styles.amountR, amountFit && amountFit.fontSize < 44 ? amountFit : null]}>R</Text> : null}
              <TextInput
                ref={amountRef}
                editable={!locked}
                value={amount}
                onChangeText={(t) => setAmount((was) => keepAmountLength(t, was))}
                onFocus={() => setOwnAmountOpen(true)}
                // Shown the way amounts are written everywhere else once the donor moves on: "1234.5" becomes "1 234.50".
                onBlur={() => {
                  const c = parseRandToCents(amount);
                  const shown = c !== null && c > 0 ? groupedAmountInput(c) : null;
                  if (shown && shown !== amount) setAmount(shown);
                }}
                keyboardType="decimal-pad"
                maxLength={AMOUNT_BOX_MAX_LENGTH}
                // Lets a sideways slide across the digits nudge the amount (AmountSwipe); iOS otherwise keeps the touch.
                rejectResponderTermination={false}
                placeholder="Choose an amount"
                placeholderTextColor={colors.lilacSoft}
                accessibilityLabel="Amount in Rand"
                accessibilityHint={minGift ? `At least ${rand(minGift)}` : undefined}
                style={[styles.amountInput, !amount ? { fontSize: 28, lineHeight: 64 } : amountFit]}
              />
            </View>
            </AmountSwipe>
            {/* What this amount pays for, by the charity's own figure; otherwise its own impact line. */}
            {amountImpact && charity.impactUnit ? (
              <>
                <Text style={styles.amountImpact} accessibilityLiveRegion="polite">{amountImpact}.</Text>
                <Text variant="label" style={styles.amountSource}>{impactSource(charity.nameEn, charity.impactUnit)}</Text>
              </>
            ) : charity.impact ? <Text style={styles.amountImpact}>{charity.impact}</Text> : null}
          </View>
          {/* A typed amount that can't be given says why at once (22/11/2026), without holding the button first. */}
          {(amount.trim() ? amountError : null) ?? err("amount") ? <Text variant="label" style={{ color: colors.danger }} accessibilityRole="alert" accessibilityLiveRegion="polite">{(amount.trim() ? amountError : null) ?? err("amount")}</Text> : minGift ? <Text variant="label">At least {rand(minGift)}.</Text> : null}
          {lastGift ? (
            <Pressable
              disabled={locked}
              onPress={() => {
                haptic.tap();
                setAmount(shownAmount(lastGift.cents));
              }}
              accessibilityRole="button"
              accessibilityLabel={`Same as last time: ${rand(lastGift.cents)}`}
              accessibilityState={{ selected: gift === lastGift.cents, disabled: locked }}
              style={({ pressed }) => [styles.again, gift === lastGift.cents && styles.againOn, locked && styles.chipOff, pressed && { opacity: 0.8 }]}
            >
              {gift === lastGift.cents ? <CheckIcon size={16} color={colors.onInk} /> : null}
              <Text style={[styles.againText, gift === lastGift.cents && { color: colors.onInk }]}>Same as last time · {rand(lastGift.cents)}</Text>
            </Pressable>
          ) : null}
          <View style={styles.chips} accessibilityLabel={!quick.length ? "Amount" : pastAmounts.length ? "Amounts you gave before" : `Amounts suggested by ${charity.nameEn}`}>
            {/* The last gift leads in its own button above; the rest smallest first (walk-through, 25/11/2026: R1 000 stood before R500). */}
            {quick.filter((c) => c !== lastGift?.cents).sort((a, b) => a - b).map((c) => {
              const on = gift === c;
              return (
                <Pressable key={c} disabled={locked} onPress={() => { haptic.tap(); setAmount(shownAmount(c)); }} accessibilityRole="button" accessibilityLabel={`${rand(c)}, set as the amount`} accessibilityState={{ selected: on, disabled: locked }} style={[styles.chip, styles.chipRow, on && styles.chipOn, locked && styles.chipOff]}>
                  {on ? <CheckIcon size={16} color={colors.onInk} /> : null}
                  <Text style={[styles.chipText, on && { color: colors.onInk }]}>{rand(c)}</Text>
                </Pressable>
              );
            })}
            {/* Your own amount: clears the suggestion and opens the keyboard on the big amount above. */}
            {(() => {
              const own = amount !== "" && (gift === null || !quick.includes(gift));
              return (
                <Pressable
                  disabled={locked}
                  onPress={() => {
                    haptic.tap();
                    if (!own) setAmount("");
                    amountRef.current?.focus();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Type your own amount"
                  accessibilityState={{ selected: own, disabled: locked }}
                  style={[styles.chip, styles.chipRow, own && styles.chipOn, locked && styles.chipOff]}
                >
                  {own ? <CheckIcon size={16} color={colors.onInk} /> : null}
                  <Text style={[styles.chipText, own && { color: colors.onInk }]}>Other amount</Text>
                </Pressable>
              );
            })()}
          </View>

          {/* Once-off or monthly: both options always visible, the chosen one filled, an unavailable one struck through with the reason. */}
          <View style={{ gap: 6 }}>
            <Segmented
              label="How often"
              value={isMonthly ? "monthly" : "once"}
              onChange={(v) => setMonthly(v === "monthly")}
              options={[
                { value: "once", label: "Once-off" },
                { value: "monthly", label: "Every month", disabled: Boolean(campaignId) || heldAttempt !== null },
              ]}
            />
            <Text variant="label">
              {campaignId
                ? "Campaign gifts are once-off."
                : heldAttempt
                  ? "Monthly is available again once your saved-card payment is confirmed."
                  : isMonthly
                    ? "The same amount each month until you cancel."
                    : "A single gift, today."}
            </Text>
          </View>

          {goal && goalLabel ? (
            <View style={{ gap: 10 }}>
              <Text style={styles.question}>Count this gift towards {goalInSentence(goal.name)}?</Text>
              <View style={styles.chips} accessibilityRole="radiogroup">
                {([true, false] as const).map((yes) => {
                  const on = counting === yes;
                  return (
                    <Pressable key={String(yes)} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { haptic.tap(); setLabel(yes ? goalLabel : null); }} style={[styles.chip, styles.chipRow, on && styles.chipOn]}>
                      {on ? <CheckIcon size={16} color={colors.onInk} /> : null}
                      <Text style={[styles.chipText, on && { color: colors.onInk }]}>{yes ? "Yes, count it" : "Not this time"}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : goal ? (
            <Text variant="bodyMuted">Every gift counts towards {goalInSentence(goal.name)}.</Text>
          ) : null}
          {/* Cover the card charge: only once the server sent the provider's rates. */}
          {rates ? (
            <View style={styles.softCard}>
              <SwitchRow
                label="Cover the card charge"
                description={
                  cardCharge
                    ? `Adds ${rand(cardCharge)}, so ${charity.nameEn} gets your full ${rand(gift ?? 0)}.${isMonthly ? " Each month too." : ""}`
                    : `Optional. ${charity.nameEn} then gets your full donation.${isMonthly ? " Each month too." : ""}`
                }
                value={coverCharge}
                onChange={setCoverCharge}
                disabled={locked}
              />
            </View>
          ) : null}

          {showDetailFields ? (
            <View style={[styles.softCard, { gap: 14 }]} onLayout={at("details")}>
              <Text style={styles.sectionTitle} accessibilityRole="header">About you</Text>
              <Field label="First name" value={first} onChangeText={setFirst} maxLength={80} autoComplete="given-name" textContentType="givenName" autoCapitalize="words" returnKeyType="next" error={err("first_name")} />
              <Field label="Surname" value={last} onChangeText={setLast} maxLength={80} autoComplete="family-name" textContentType="familyName" autoCapitalize="words" returnKeyType="next" error={err("last_name")} />
              <Field label="Email" value={email} onChangeText={setEmail} maxLength={254} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" returnKeyType="next" error={err("email")} helper="Your confirmation is sent here." />
              {rememberOffer(account.status) === "sign-in" ? (
                <View style={{ gap: 4 }}>
                  <TextLink label={SIGN_IN_TO_REMEMBER} onPress={() => router.navigate("/account")} />
                  <Text variant="label">{SIGN_IN_TO_REMEMBER_NOTE}</Text>
                </View>
              ) : (
                <SwitchRow label="Remember my details" description="So you don't type them next time." more="Your name and email are kept on this phone only, never your ID number. Switch off if others use this phone." value={remember} onChange={chooseRemember} />
              )}
            </View>
          ) : (
            <View style={styles.giver} onLayout={at("details")}>
              <View style={{ flex: 1 }}>
                <Text variant="label">Giving as · remembered on this phone</Text>
                <Text style={styles.giverName} numberOfLines={1}>{first} {last}</Text>
                <Text variant="label" numberOfLines={1}>{email}</Text>
              </View>
              <Pressable onPress={() => setEditingDetails(true)} accessibilityRole="button" accessibilityLabel="Change, giver details" hitSlop={14} style={styles.changeTap}>
                <Text style={styles.changeText}>Change</Text>
              </Pressable>
            </View>
          )}

          {s18aAvailable ? (
            <View style={[styles.softCard, { gap: 18 }]} onLayout={at("s18a")}>
              <SwitchRow label="I'd like an s18A receipt" description="For your tax return. This charity can issue them." value={want18a} onChange={setWant18a} />
              {/* The website's "What is an s18A receipt?", in the app's own info card (23/11/2026). */}
              <InfoButton terms={["s18a"]} label="an s18A receipt" question />
              {want18a ? (
                <View style={{ gap: 8 }}>
                  <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="When to add your s18A details">
                    {(["later", "now"] as const).map((when) => {
                      const on = (when === "later") === detailsLater;
                      return (
                        <Pressable key={when} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { haptic.tap(); setS18aWhen(when); }} style={[styles.chip, styles.chipRow, on && styles.chipOn]}>
                          {on ? <CheckIcon size={16} color={colors.onInk} /> : null}
                          <Text style={[styles.chipText, on && { color: colors.onInk }]}>{when === "later" ? "Add my details after paying" : "Add them now"}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {detailsLater ? <Text variant="label">After paying, add your SA ID number, income tax number and address from your Givezy account on our website{server?.s18aDetailsBy ? `, by ${server.s18aDetailsBy}` : ""}. Until then this gift can&apos;t go on your s18A receipt.</Text> : null}
                </View>
              ) : null}
              {want18a && !detailsLater && savedLast4 ? (
                <View style={{ gap: 8 }}>
                  <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Your ID number">
                    {([true, false] as const).map((saved) => {
                      const on = useSavedId === saved;
                      return (
                        <Pressable key={String(saved)} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { haptic.tap(); setUseSavedId(saved); }} style={[styles.chip, styles.chipRow, on && styles.chipOn]}>
                          {on ? <CheckIcon size={16} color={colors.onInk} /> : null}
                          <Text style={[styles.chipText, on && { color: colors.onInk }]}>{saved ? `My ID ending ${savedLast4}` : "A different number"}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {useSavedId ? <Text variant="label">From your last s18A gift, with the income tax number you gave then. Kept safely on our server, never on this phone.</Text> : null}
                  {useSavedId && err("id_number") ? <Text variant="label" style={{ color: colors.danger }}>{err("id_number")}</Text> : null}
                </View>
              ) : null}
              {want18a && !detailsLater && !usingSavedId ? <Field label="SA ID number" value={idNumber} onChangeText={setIdNumber} keyboardType="number-pad" maxLength={17} error={err("id_number")} helper="13 digits. Kept safely on our server for your receipt, never on this phone." /> : null}
              {want18a && !detailsLater && !usingSavedId ? <Field label="Income tax number" value={taxNumber} onChangeText={setTaxNumber} keyboardType="number-pad" maxLength={12} error={err("tax_reference")} helper="10 digits, on letters from SARS. It has to be on your s18A receipt. No income tax number? Switch the s18A receipt off and give without one." /> : null}
              {want18a && !detailsLater ? (
                <View style={{ gap: 10 }}>
                  <Text variant="label">
                    Your address. SARS needs it on the receipt.{usingSavedId ? " Leave it empty to use the address from your last s18A gift." : ""}
                  </Text>
                  <Field label="Street address" value={street} onChangeText={setStreet} maxLength={200} autoComplete="street-address" error={err("address_line1")} />
                  <Field label="Suburb (optional)" value={suburb} onChangeText={setSuburb} maxLength={80} error={err("suburb")} />
                  <Field label="City or town" value={town} onChangeText={setTown} maxLength={80} autoComplete="postal-address-locality" error={err("city")} />
                  <Field label="Postal code" value={postal} onChangeText={setPostal} keyboardType="number-pad" autoComplete="postal-code" maxLength={4} error={err("postal_code")} />
                </View>
              ) : null}
            </View>
          ) : null}
          {/* How you pay: the card kept for next time, or a new card on the payment page. */}
          {cardsOpen && savedCard ? (
            <View style={{ gap: 10 }}>
              <Text style={styles.question}>How would you like to pay?</Text>
              {savedCard ? (
                <View style={styles.chips} accessibilityRole="radiogroup">
                  {([true, false] as const).map((saved) => {
                    const on = useSavedCard === saved;
                    return (
                      <Pressable key={String(saved)} accessibilityRole="radio" accessibilityState={{ selected: on, disabled: heldAttempt !== null }} onPress={() => { if (heldAttempt) return; haptic.tap(); setUseSavedCard(saved); }} style={[styles.chip, styles.chipRow, on && styles.chipOn, heldAttempt && !on && { opacity: 0.4 }]}>
                        {on ? <CheckIcon size={16} color={colors.onInk} /> : null}
                        <Text style={[styles.chipText, on && { color: colors.onInk }]}>{saved ? cardLabel(savedCard) : "A different card"}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Save my card, where the donor sees it (13/11/2026). Off until they turn it on: it is their agreement that
              the card may be charged when they tap Give, so it is never chosen for them. */}
          {offerSave ? (
            <View style={styles.softCard}>
              <SwitchRow
                label="Save my card"
                description="Charged only when you tap Give."
                more="Our payment provider keeps your card, not Givezy and not this app. It is only charged when you tap Give, and you can remove it any time in Account."
                value={saveCard}
                onChange={setSaveCard}
              />
            </View>
          ) : null}

          {/* Everything optional lives here, closed by default, so a first gift is: amount, name, email, Give. */}
          <View style={styles.more} onLayout={at("more")}>
            <Pressable
              onPress={() => { haptic.tap(); setMore((m) => !m); }}
              accessibilityRole="button"
              accessibilityState={{ expanded: more }}
              accessibilityLabel={`More options. ${moreSummary}`}
              style={styles.moreHead}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.moreTitle}>More options</Text>
                <Text variant="label" numberOfLines={2}>{moreSummary}</Text>
              </View>
              <View style={[styles.moreChevron, { transform: [{ rotate: more ? "90deg" : "0deg" }] }]}><ChevronIcon color={colors.blue} /></View>
            </Pressable>
            {more ? (
              <View style={{ gap: 18, paddingTop: 10, paddingBottom: 4 }}>
            
            <LabelPicker value={label} onChange={setLabel} suggestions={labelSuggestions} />
            {label === null && lastHere && !locked ? <TextLink label={`Use ${lastHere}, your label last time`} onPress={() => setLabel(lastHere)} /> : null}


            <SwitchRow
              label="Give anonymously"
              description="Hide your name on public pages."
              more={`Your name won't appear on public pages, campaign lists or live totals. ${charity.nameEn} still sees your details, because it needs them to record your donation${s18aAvailable ? " and issue your s18A receipt" : ""}.`}
              value={anonymous}
              onChange={setAnonymous}
            />
            <SwitchRow
              label={`No news or appeals from ${charity.nameEn}`}
              description="Turn on to stop their emails."
              more={`${charity.nameEn} can email you news and appeals through Givezy, at most one a week. Turn this on if you'd rather not. You'll still get your confirmation${s18aAvailable ? " and s18A receipt" : ""}.`}
              value={noNews}
              onChange={setNoNews}
            />

            <View onLayout={at("note")}>
            <Field
              label={`Message to ${charity.nameEn} (optional)`}
              value={note}
              onChangeText={setNote}
              multiline
              maxLength={500}
              error={err("message")}
              helper="The charity sees it with your donation."
            />
            </View>

            {/* Optional: in honour of, or in memory of, someone. */}
            <SwitchRow
              label="Dedicate this donation"
              description="In honour or in memory of someone."
              more="The charity sees the name; it is not on your s18A receipt."
              value={dedicating}
              onChange={(v) => {
                setDedicating(v);
                if (!v) setDedicate(null);
              }}
            />
            {dedicating ? (
              <View style={{ gap: 8 }} onLayout={at("dedication")}>
                <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Dedication">
                  {(["honour", "memory"] as const).map((k) => {
                    const on = dedicate === k;
                    return (
                      <Pressable key={k} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { haptic.tap(); setDedicate(k); }} style={[styles.chip, styles.chipRow, on && styles.chipOn]}>
                        {on ? <CheckIcon size={16} color={colors.onInk} /> : null}
                        <Text style={[styles.chipText, on && { color: colors.onInk }]}>{k === "honour" ? "In honour of" : "In memory of"}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {err("dedication_kind") && !dedicate ? <Text variant="label" style={{ color: colors.danger }}>{err("dedication_kind")}</Text> : null}
                <Field label="Their name" value={dedicationName} onChangeText={setDedicationName} autoCapitalize="words" maxLength={80} error={err("dedication_name")} />
              </View>
            ) : null}



              </View>
            ) : null}
          </View>

          {isMonthly && total ? (
            <View style={{ gap: 8 }} onLayout={at("monthly")}>
              <Text variant="bodyMuted">
                Your first payment is today. After that we collect the same amount on this day of each month (the last day, in shorter months) from the same card, until you cancel. Monthly donations are by card only. You can pause or cancel any time on the Progress tab.
              </Text>
              <CheckRow
                label={`I authorise Givezy to collect ${rand(total)} from my card every month until I cancel.`}
                value={authorised}
                onChange={(v) => setAuthorisedTotal(v ? total : null)}
                error={err("monthly_authorised")}
              />
            </View>
          ) : null}
          {/* The agreement, at the end of the form. Only the total and the Give button stay pinned. */}
          <View style={{ gap: 10 }} onLayout={at("agree")}>
            <CheckRow
              label={`I am 18 or older. I agree to the Terms and the Privacy policy, and that my details are shared with ${charity.nameEn} so they can record my donation.`}
              value={agreed}
              onChange={setAgreed}
              error={err("agreed") ?? err("age_confirmed") ?? err("popia_consent")}
            />
            <View style={styles.links}>
              <Pressable onPress={() => openSite("/terms")} accessibilityRole="link" style={styles.linkTap}>
                <Text style={styles.link}>Read the Terms</Text>
              </Pressable>
              <Pressable onPress={() => openSite("/privacy")} accessibilityRole="link" style={styles.linkTap}>
                <Text style={styles.link}>Read the Privacy policy</Text>
              </Pressable>
            </View>
          </View>
          {/* The first gift: one line on how it is kept safe, at the one moment it matters. */}
          {firstGift ? (
            <View style={styles.safeBox}>
              <View style={styles.safeDot}><CheckIcon size={16} color={colors.onInk} /></View>
              <Text variant="bodyMuted" style={{ flex: 1, fontSize: 15, lineHeight: 22 }}>
                <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 15, color: colors.navy }}>Kept safe. </Text>
                You enter your card on our payment provider&apos;s own secure page. Givezy never sees it, and never holds the money: it goes straight to the charity.
              </Text>
            </View>
          ) : null}
        </ScrollView>
        {/* Pinned: what happened (if anything), the exact total and the Give button. */}
        <View style={[styles.footer, { paddingBottom: insets.bottom + 10 }]}>
          {message ? (
            <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={message.tone === "error" ? styles.errorNote : styles.waitNote}>
              {/* Never taller than a slice of the screen: a long message scrolls inside, the form stays usable. On a small
                  phone it may take a bit more room, and when it doesn't all fit it says so ("Scroll for more"), with the
                  scroll bar always showing (22/11/2026: at 320 by 568 the help line was cut off with no sign). */}
              <ScrollView
                style={{ maxHeight: messageMax }}
                nestedScrollEnabled
                persistentScrollbar
                scrollEventThrottle={100}
                onLayout={(e) => setMessageBox(e.nativeEvent.layout.height)}
                onContentSizeChange={(_w, h) => setMessageContent(h)}
                onScroll={(e) => {
                  const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
                  setMessageAtEnd(contentOffset.y + layoutMeasurement.height >= contentSize.height - 4);
                }}
              >
                <Text style={{ fontSize: 16, lineHeight: 23, color: message.tone === "error" ? colors.danger : colors.ink }}>{inGiveWords(message.text, oneTap)}</Text>
                {message.signIn ? <TextLink label="Sign in to see your gifts" onPress={() => { setMessage(null); router.navigate("/account"); }} /> : null}
                {message.help && !keyboardUp ? <Text variant="label" style={{ marginTop: 4 }}>{helpLine()}</Text> : null}
              </ScrollView>
              {messageContent > messageBox + 4 && !messageAtEnd ? (
                <Text variant="label" style={styles.scrollMore} accessibilityElementsHidden importantForAccessibility="no">Scroll for more ↓</Text>
              ) : null}
            </View>
          ) : null}
          <View style={{ gap: 8 }}>
            {offline && !unsettled ? (
              <View style={styles.waitNote} accessibilityRole="alert" accessibilityLiveRegion="polite">
                <Text style={{ fontSize: 16, lineHeight: 23, color: colors.ink }}>{GIVE_OFFLINE}</Text>
              </View>
            ) : null}
            {unsettled && askingStartAgain ? (
              // Asked on the screen, not in a pop-up, so the gift it is about stays in view above (22/11/2026).
              <View style={styles.askBox} accessibilityRole="alert" accessibilityLiveRegion="polite">
                <Text style={styles.askTitle}>Start again without this gift?</Text>
                <Text variant="label">Only if you closed the payment page without paying. If you did pay, the gift still arrives and you&apos;ll get an email.</Text>
                <Button variant="cta" label="Keep checking" onPress={() => setAskingStartAgain(false)} />
                <TextLink
                  label="Start again"
                  onPress={() => {
                    setAskingStartAgain(false);
                    setUnsettled(null);
                    setMessage(null);
                    void dropPendingGift(owner, charity.slug, unsettled.reference);
                  }}
                />
              </View>
            ) : unsettled ? (
              <>
                <Button variant="cta" label={busy === "checking" ? "Checking your payment…" : "Check again"} disabled={busy !== false} onPress={checkAgain} />
                {unsettled.charged ? null : <TextLink label="I didn't pay: start again" disabled={busy !== false} onPress={() => setAskingStartAgain(true)} />}
              </>
            ) : (
              <HoldToGive label={giveButtonLabel(total ? rand(total) : null, isMonthly, oneTap)} busyLabel={busy ? buttonLabel : "Giving…"} busy={busy !== false} ready={total !== null} confirmed={confirmed} oneTap={oneTap} onConfirm={give} />
            )}
            {keyboardUp || (unsettled && askingStartAgain) ? null : (
            <Text variant="label" style={styles.footerLine} numberOfLines={heldContribution > 0 ? 4 : 3}>
              {/* On a small phone with a message showing, the button already names the total: the amount line gives way. */}
              {total !== null && !unsettled && !(smallScreen && message) ? `${footerAmountLine(gift ?? 0, charity.nameEn, cardCharge)} ${heldContribution > 0 ? `Includes ${rand(heldContribution)} for Givezy from when you first sent this gift. ` : ""}` : ""}
              {payWithSaved && savedCard ? `Charged to your ${cardLabel(savedCard)}. Nothing is typed in the app.` : "You enter your card on a secure payment page, never in the app."}
            </Text>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream },
  safeBox: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 16, borderRadius: radius.card, backgroundColor: colors.peach },
  safeDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.sage, alignItems: "center", justifyContent: "center", marginTop: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  again: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: colors.lilacSoft, borderWidth: 1.5, borderColor: colors.outline },
  againOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  againText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.blue },
  chip: { minHeight: 46, paddingHorizontal: 18, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.outline, justifyContent: "center", backgroundColor: colors.lilacSoft },
  chipOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  chipRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  chipOff: { opacity: 0.4 },
  chipText: { fontFamily: fonts.bodySemibold, fontSize: 16, color: colors.navy },
  footer: { paddingHorizontal: space.gutter, paddingTop: 14, gap: 10, backgroundColor: colors.cream, borderTopWidth: 1.5, borderTopColor: colors.hairline },
  footerLine: { textAlign: "center", fontSize: 14, lineHeight: 20 },
  scrollMore: { textAlign: "right", marginTop: 4, color: colors.blue },
  askBox: { gap: 8 },
  askTitle: { fontFamily: fonts.bodyBold, fontSize: 16, lineHeight: 22, color: colors.navy },
  amountCard: { paddingTop: 20, paddingBottom: 22, paddingHorizontal: 22, gap: 4, borderRadius: radius.card, backgroundColor: colors.blue, overflow: "hidden" },
  amountKicker: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.lilacSoft },
  amountRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  amountR: { fontFamily: fonts.displayBold, fontSize: 44, lineHeight: 56, color: colors.onInk },
  amountInput: { flex: 1, minWidth: 0, fontFamily: fonts.displayBold, fontSize: 56, lineHeight: 64, color: colors.onInk, paddingVertical: 0, outlineStyle: "none" } as object,
  amountImpact: { fontFamily: fonts.bodyMedium, fontSize: 16, lineHeight: 23, color: colors.lilacSoft, paddingRight: 40 },
  amountSource: { color: colors.lilacSoft, paddingRight: 40 },
  question: { fontFamily: fonts.display, fontSize: 19, lineHeight: 24, color: colors.navy },
  softCard: { gap: 6, paddingVertical: 14, paddingHorizontal: 18, borderRadius: radius.card, backgroundColor: colors.lilacSoft },
  sectionTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 27, color: colors.navy },
  more: { gap: 4, paddingVertical: 10, paddingHorizontal: 18, borderRadius: radius.card, backgroundColor: colors.lilacSoft },
  moreHead: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
  moreTitle: { fontFamily: fonts.display, fontSize: 19, lineHeight: 24, color: colors.navy },
  moreChevron: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  giver: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 16, paddingHorizontal: 18, borderRadius: radius.card, backgroundColor: colors.lilacSoft },
  giverName: { fontFamily: fonts.display, fontSize: 18, lineHeight: 24, color: colors.navy },
  changeTap: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.surface, justifyContent: "center" },
  changeText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.blue },
  note: { padding: 16, borderRadius: radius.card, backgroundColor: colors.peach },
  waitNote: { padding: 14, borderRadius: radius.control, backgroundColor: colors.lilacSoft },
  errorNote: { padding: 14, borderRadius: radius.control, backgroundColor: colors.peach },
  links: { flexDirection: "row", gap: 18, marginLeft: 36, flexWrap: "wrap" },
  linkTap: { minHeight: 44, justifyContent: "center" },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14, color: colors.blue, textDecorationLine: "underline" },
  stateCard: { gap: 10, padding: 22, borderRadius: radius.card, backgroundColor: colors.lilacSoft, overflow: "hidden" },
  stateTitle: { fontFamily: fonts.display, fontSize: 24, lineHeight: 29, color: colors.navy },
  key: { color: colors.blue },
});

export { ScreenError as ErrorBoundary } from "@/components/screen-error";
