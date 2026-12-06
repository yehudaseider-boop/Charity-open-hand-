import { withoutGiver, type PendingGift } from "./pending-gift";

/**
 * A shared phone (06/12/2026): what a screen does when the person using the app changes (signed out, a sign-in that
 * ended, someone else signing in). No imports beyond pending-gift on purpose, so the tests run it as it is.
 */

/** Who a screen is showing things for: a signed-in person's id, or "signed out" for everyone else. */
export function personKey(status: string, userId: string | null): string {
  return status === "signed-in" && userId ? `u:${userId}` : "out";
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
