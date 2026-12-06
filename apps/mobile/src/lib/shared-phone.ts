import { withoutGiver, type KeepResult, type PendingGift } from "./pending-gift";

/**
 * A shared phone (06/12/2026): what a screen does when the person using the app changes (signed out, a sign-in that
 * ended, someone else signing in). No imports beyond pending-gift on purpose, so the tests run it as it is.
 */

/**
 * Who is using the app: the signed-in person's id, also while they are asked to agree to new Terms (the same person,
 * not a change: review 06/12/2026), else null.
 */
export function personOf(status: string, userId: string | null): string | null {
  return (status === "signed-in" || status === "agreeing") && userId ? userId : null;
}

/** Who a screen is showing things for, as a key: the person (personOf), or "signed out" for everyone else. */
export function personKey(status: string, userId: string | null): string {
  const who = personOf(status, userId);
  return who ? `u:${who}` : "out";
}

/**
 * Whether a screen must drop what it holds for the last person: someone was signed in, and now it is someone else or
 * nobody. Signing in from signed out keeps what the person typed (it was theirs).
 */
export function personChanged(before: string | null, now: string | null): boolean {
  return before !== null && before !== now;
}

/**
 * What the give screen puts back from a gift kept on the phone. Signed in, all of it (it is their own record). Signed
 * out, only the amount and kind of gift: never the email it was given with or its label (withoutGiver).
 */
export function restoreChoice(kept: PendingGift | null, owner: string | null): { gift: PendingGift; email: string | null; label: string | null; heldAttempt: boolean } | null {
  if (!kept) return null;
  const gift = owner ? kept : withoutGiver(kept);
  return { gift, email: gift.summary.email || null, label: gift.summary.label, heldAttempt: gift.attemptId !== null };
}

/**
 * Whether the give form may remember (or forget) details after paying: only for the person who pressed Give, still
 * signed in. If the sign-in ended or someone else signed in while the payment page was open, nothing is kept.
 */
export function sameGiver(startedAs: string | null, now: string | null): boolean {
  return startedAs !== null && startedAs === now;
}

/**
 * The waiting gift kept once our server has started a payment. `attempt` is the saved-card attempt id as it was when
 * Give was pressed, never read again afterwards: if the person changed while the payment was being started, the screen
 * has already let go of it, and a charged gift kept without it could be charged twice (review 06/12/2026).
 */
export function startedGift(o: {
  slug: string;
  charityName: string;
  reference: string;
  token: string;
  charged: boolean;
  attempt: string | null;
  detailsLater: boolean;
  summary: PendingGift["summary"];
  sentAt: string;
}): PendingGift {
  return {
    slug: o.slug,
    charityName: o.charityName,
    reference: o.reference,
    token: o.token,
    charged: o.charged,
    attemptId: o.charged ? o.attempt : null,
    detailsLater: o.detailsLater,
    summary: o.summary,
    sentAt: o.sentAt,
  };
}

/**
 * A saved-card tap, started only if keeping its attempt first wasn't held by an earlier unanswered one (review
 * 06/12/2026: a refused keep went on to charge under a new id while the earlier, maybe charged, one sat on the phone).
 * Held: `start` is never called, and the stored gift comes back so the screen can hold it. A keep that only failed to
 * save still starts, as before (the server still records the gift).
 */
export async function startUnlessHeld<R>(keep: KeepResult | null, start: () => Promise<R>): Promise<{ held: PendingGift } | { started: R }> {
  if (keep?.kind === "held") return { held: keep.stored };
  return { started: await start() };
}

/**
 * Picking up a kept gift while a tap holds the screen (review 06/12/2026): skipped for now and noted, and looked for
 * again as soon as the screen is free, whichever tap or check frees it. "restore": go ahead; "skip": note it; "none":
 * nothing kept.
 */
export function restoreNow(hasGift: boolean, busy: boolean): "restore" | "skip" | "none" {
  if (!hasGift) return "none";
  return busy ? "skip" : "restore";
}

/** When the screen is freed: look again only if a pick-up was skipped meanwhile. */
export function retryOnRelease(skipped: boolean): boolean {
  return skipped;
}

/**
 * For a payment-page tap: the gift kept for this charity, if it carries a saved-card attempt id, holds the tap just as
 * a refused keep does (review 06/12/2026): that attempt may have charged, so nothing new is started until it is asked
 * about. A kept payment-page gift (no attempt id) doesn't hold anything.
 */
export function heldBy(kept: PendingGift | null): KeepResult | null {
  return kept && kept.attemptId ? { kind: "held", stored: kept } : null;
}
