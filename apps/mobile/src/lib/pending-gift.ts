/**
 * A gift we haven't heard the end of, kept on the phone so it survives the app being closed (12/11/2026).
 *
 * Two cases. A payment that was started (our server gave it a reference and a check token) but not yet confirmed
 * as paid, declined or not found: the payment page may still be open, or the phone may have closed the app while
 * it was. And a saved-card charge whose answer was lost before our server gave a reference: it is asked about again
 * under the same attempt id, so it can never be charged twice. One per charity, per person (see pending-gift-store).
 *
 * This file has no imports on purpose: the website's tests run it too.
 */

/** Exactly what one tap of Give sent: shown on the thank-you, and put back in the form while a saved-card charge is held. */
export type GiftSnapshot = {
  cents: number;
  contributionCents: number;
  /** The card charge the donor chose to cover (23/11/2026). Missing on gifts saved before then, which read as none. */
  cardChargeCents?: number;
  email: string;
  monthly: boolean;
  label: string | null;
  amountText?: string;
  extraText?: string;
  extraChoice?: number | "other" | "none";
};

export type PendingGift = {
  slug: string;
  charityName: string;
  /** Our donation reference and the token that lets the phone ask about it (api/app/status). Null for a saved-card attempt with no answer yet. */
  reference: string | null;
  token: string | null;
  /** Charged to a saved card (no payment page). */
  charged: boolean;
  /** The saved-card attempt id, kept until the charge is known paid or declined. */
  attemptId: string | null;
  /** Asked for "Add my details after paying": the gift can't go on an s18A receipt until they are added. */
  detailsLater: boolean;
  summary: GiftSnapshot;
  /** When Give was tapped (ISO). */
  sentAt: string;
};

/** A month on, a gift nobody has heard of is dropped: by then it is in the donor's history, or it never happened. */
export const PENDING_KEEP_MS = 31 * 24 * 3_600_000;

const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
const cents = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

function cleanSnapshot(v: unknown): GiftSnapshot | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const c = cents(o.cents);
  const extra = cents(o.contributionCents);
  if (c === null || extra === null || typeof o.email !== "string") return null;
  const choice = o.extraChoice;
  return {
    cents: c,
    contributionCents: extra,
    ...(cents(o.cardChargeCents) ? { cardChargeCents: cents(o.cardChargeCents)! } : {}),
    email: o.email.slice(0, 320),
    monthly: o.monthly === true,
    label: str(o.label, 80),
    ...(typeof o.amountText === "string" ? { amountText: o.amountText.slice(0, 20) } : {}),
    ...(typeof o.extraText === "string" ? { extraText: o.extraText.slice(0, 20) } : {}),
    ...(choice === "other" || choice === "none" || cents(choice) !== null ? { extraChoice: choice as GiftSnapshot["extraChoice"] } : {}),
  };
}

/** One stored gift, or null when it is damaged, half there, or too old to matter. */
export function cleanPendingGift(v: unknown, now = new Date()): PendingGift | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const slug = str(o.slug);
  const summary = cleanSnapshot(o.summary);
  const sentAt = str(o.sentAt, 40);
  const reference = str(o.reference);
  const token = str(o.token);
  const attemptId = str(o.attemptId);
  if (!slug || !summary || !sentAt || Number.isNaN(Date.parse(sentAt))) return null;
  // Nothing to ask about: neither a payment with its token nor a saved-card attempt.
  if (!(reference && token) && !attemptId) return null;
  if (now.getTime() - Date.parse(sentAt) > PENDING_KEEP_MS) return null;
  return {
    slug,
    charityName: str(o.charityName) ?? "the charity",
    reference: reference && token ? reference : null,
    token: reference && token ? token : null,
    charged: o.charged === true,
    attemptId,
    detailsLater: o.detailsLater === true,
    summary,
    sentAt,
  };
}

/** Every gift in the stored record that is still worth asking about, keyed by charity. */
export function cleanPendingGifts(v: unknown, now = new Date()): Record<string, PendingGift> {
  const out: Record<string, PendingGift> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const g of Object.values(v as Record<string, unknown>)) {
    const p = cleanPendingGift(g, now);
    if (p) out[p.slug] = p;
  }
  return out;
}

/** Everything the donor was charged for one gift: the gift, the contribution to Givezy and any card charge (the Give button's total). */
export function snapshotTotal(s: { cents: number; contributionCents: number; cardChargeCents?: number }): number {
  return s.cents + s.contributionCents + (s.cardChargeCents ?? 0);
}

/**
 * Whether forgetting the waiting gift for a charity may remove the one stored: only when it is the payment this
 * attempt made (same reference). A newer or older attempt's record, for the same charity, is never dropped by
 * mistake (review 23/11/2026: a second give whose page failed to open dropped the first gift's record).
 */
export function dropsRecord(stored: { reference: string | null } | undefined, reference: string): boolean {
  return stored !== undefined && stored.reference === reference;
}

/**
 * On sign-in, the gifts waiting in the signed-out record that belong to this person move to their own record
 * (review 23/11/2026: a gift left waiting while signed out vanished after signing in). Only a gift given with the
 * account's own email moves; anyone else's stays where it was, so nothing of someone else's is handed over. A
 * gift the person already has waiting for that charity is kept, not replaced.
 */
export function adoptSignedOut(
  shared: Record<string, PendingGift>,
  own: Record<string, PendingGift>,
  accountEmail: string | null,
): { own: Record<string, PendingGift>; shared: Record<string, PendingGift>; moved: number } {
  const mail = accountEmail?.trim().toLowerCase();
  const nextOwn = { ...own };
  const nextShared: Record<string, PendingGift> = {};
  let moved = 0;
  for (const [slug, g] of Object.entries(shared)) {
    if (mail && g.summary.email.trim().toLowerCase() === mail && !(slug in own)) {
      nextOwn[slug] = g;
      moved++;
    } else nextShared[slug] = g;
  }
  return { own: nextOwn, shared: nextShared, moved };
}

/** What the server's answer does to a stored gift: settled (forget it) or still waiting (keep it). */
export function settles(outcome: string): boolean {
  return outcome === "paid" || outcome === "failed" || outcome === "not_found" || outcome === "reversed" || outcome === "expired";
}

/**
 * Whether the donor's giving history already has this gift (our reference is the donation's id), so a goal ring
 * or a streak never counts it twice. `firstOnly`: it is the only gift there, so it was their first.
 */
export function inHistory(history: readonly { id: string }[], reference: string | null | undefined): { counted: boolean; firstOnly: boolean } {
  const counted = Boolean(reference) && history.some((g) => g.id === reference);
  return { counted, firstOnly: counted && history.every((g) => g.id === reference) };
}

/**
 * A shared phone (06/12/2026). A gift given while signed out is kept in the phone's signed-out record so the person who
 * gave it can still check it (Progress, and the give screen for that charity). It is shown only while nobody is signed
 * in (a different signed-in person never sees it; see adoptSignedOut for the one who gave it), and then only as the
 * charity, the amount and when it was started: never the email it was given with or the giver's own label, since
 * whoever picks up the phone next may not be the giver. The record itself keeps the email, only so the gift can move to
 * the giver's own record when they sign in with it. A saved-card attempt (the one that must never be charged twice) is
 * always a signed-in person's, so it is never in this record and is untouched by this.
 */
export function withoutGiver<T extends { summary: GiftSnapshot }>(g: T): T {
  return { ...g, summary: { ...g.summary, email: "", label: null } };
}

/** The confirmation line on the thank-you, naming the email only when the screen may show it (withoutGiver). */
export function confirmationLine(email: string, confirming: boolean): string {
  const to = email ? email : "the email you gave";
  return confirming ? `Your confirmation goes to ${to} in a minute. Please don't pay again.` : `A confirmation is on its way to ${to}.`;
}

/**
 * How a gift is named on Progress: the amount and the charity, "R500 to Meals Fund". Signed out (Yehuda, 06/12/2026)
 * the phone can't know whose it is, so the signed-out lines never say "your", "on this phone" or "Thank you".
 * `total` is already in words (giftTotalWords). Signed in or out, the lead is the same.
 */
export function giftLead(total: string, charityName: string, signedOut: boolean): string {
  void signedOut;
  return `${total} to ${charityName}`;
}

export type SettledOutcome = "paid" | "failed" | "not_found" | "reversed" | "expired";

/** The title of a gift card once the answer is in (signed in, unchanged; signed out, no "Your"). */
export function settledTitle(outcome: SettledOutcome, signedOut: boolean): string {
  if (!signedOut) return outcome === "paid" ? "Your gift went through" : "Your gift didn't go through";
  return outcome === "paid"
    ? "Gift went through"
    : outcome === "reversed"
      ? "Gift was refunded"
      : outcome === "not_found"
        ? "Gift not found"
        : outcome === "expired"
          ? "We can't check this gift any more"
          : "Gift didn't go through";
}

/** The title of a gift card still waiting for its answer. */
export function checkingTitle(signedOut: boolean): string {
  return signedOut ? "Checking a gift" : "Checking your gift";
}

/**
 * The line once the answer is in, worded for who may be holding the phone (giftLead). Signed out, only the facts the
 * signed-in line already gives and that hold for that answer: nothing was charged (didn't go through, not found),
 * nothing is owed (refunded).
 */
export function settledLine(outcome: SettledOutcome, total: string, charityName: string, signedOut: boolean): string {
  if (signedOut) {
    const lead = giftLead(total, charityName, true);
    return outcome === "paid"
      ? lead
      : outcome === "reversed"
        ? `${lead}. Nothing is owed on it.`
        : outcome === "expired"
          ? lead
          : `${lead}. Nothing was charged.`;
  }
  return outcome === "paid"
    ? `Your gift of ${total} to ${charityName} went through. Thank you.`
    : outcome === "failed"
      ? `Your gift of ${total} to ${charityName} didn't go through, so nothing was charged.`
      : outcome === "reversed"
        ? `Your gift of ${total} to ${charityName} was refunded, so nothing is owed on it.`
        : `We couldn't find a payment for your gift of ${total} to ${charityName}, so nothing was charged.`;
}

/**
 * The give screen's lines for a gift picked up again. `line` is waitingGiftLine's "R500 to Meals Fund, started at
 * 10:15 on 06/12/2026." Signed out, no "your" (Yehuda, 06/12/2026).
 */
export function giftOf(line: string, signedOut: boolean): string {
  return signedOut ? line : `Your gift of ${line}`;
}
export function checkingGift(line: string, signedOut: boolean): string {
  return signedOut ? `Checking a gift: ${line}` : `Checking your gift of ${line}`;
}
export function savedCardStillGoing(line: string, signedOut: boolean): string {
  return `${giftOf(line, signedOut)} It was from ${signedOut ? "a" : "your"} saved card and may still be going through. Hold to give again: we check first, and never charge twice.`;
}

/**
 * Whether a gift kept for a charity may be replaced by another (review 06/12/2026). Never when the stored one carries
 * a saved-card attempt id different from the new one's (answered or not: the phone can't tell from the record alone),
 * because that id is what stops the card being charged twice, so it must never be lost. The same attempt (its answer
 * arriving) and a record with no attempt id may be replaced. The way to clear one is dropPendingAttempt.
 */
export function mayReplace(stored: { attemptId: string | null } | undefined, next: { attemptId: string | null }): boolean {
  return !stored || stored.attemptId === null || stored.attemptId === next.attemptId;
}

/**
 * What keeping a waiting gift came to: kept; held, because an earlier saved-card attempt for that charity is kept and
 * may not be replaced (with that stored gift, so the screen can put it back); or the phone couldn't save it.
 */
export type KeepResult = { kind: "kept" } | { kind: "held"; stored: PendingGift } | { kind: "failed" };
