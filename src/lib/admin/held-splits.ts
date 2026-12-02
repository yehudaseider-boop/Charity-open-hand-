/**
 * Payments held because the provider didn't say the money went to the charity's own account (25/11/2026). Until a
 * person has checked at the provider, such a payment waits: still pending, or already marked failed (a monthly try the
 * job had counted as turned down before the provider said it went through). It stays waiting until it is marked paid
 * ("It reached the charity") or closed ("Refunded to the donor", logged as `donation.split_closed`).
 * Code review 27/11/2026: a failed one had no buttons, and any of them dropped off Admin, Payments after 30 days.
 */

/**
 * How a person closing a held split payment is logged: `donation.split_closed` since 29/11/2026; before that the
 * same button logged `donation.closed_refunded_before_confirm` (the payment was then always still pending).
 */
export const SPLIT_CLOSED_ACTIONS = ["donation.split_closed", "donation.closed_refunded_before_confirm"];

/** One held item as Admin, Payments reads it from the audit log. */
export type HeldItem = {
  id: string;
  action: string;
  created_at: string;
  entity_type: string | null;
  entity_id: string | null;
  details: unknown;
};

/** A held split payment that still needs a person: waiting (pending or failed) and not closed by one. */
export function splitStillHeld(status: string | undefined, closedByPerson: boolean): boolean {
  return (status === "pending" || status === "failed") && !closedByPerson;
}

/**
 * The "Held for a person" list: everything held in the last 30 days, plus any older split check still waiting, so it
 * never drops off before someone has handled it. Newest first, each item once.
 */
export function heldForPerson(
  recent: readonly HeldItem[],
  splitChecks: readonly HeldItem[],
  statusById: ReadonlyMap<string, string>,
  closed: ReadonlySet<string>,
): HeldItem[] {
  const byId = new Map<string, HeldItem>();
  for (const a of recent) byId.set(a.id, a);
  for (const a of splitChecks) {
    if (byId.has(a.id) || !a.entity_id) continue;
    if (splitStillHeld(statusById.get(a.entity_id), closed.has(a.entity_id))) byId.set(a.id, a);
  }
  return [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * Where one "Held for a person" row stands, which decides what the row shows and whether the count at the top of
 * Admin, Payments includes it (real-person pass 02/12/2026: rows already handled were counted).
 * - paid: a paid gift with the buttons to mark it (refunded, charged back, dispute won, part refunded);
 * - refunded_early: refunded before it was confirmed, still waiting for "Close: nothing owed";
 * - split_open: waiting for the check of where its money landed;
 * - split_closed / closed_unpaid: closed by a person (refunded to the donor, or refunded before it was confirmed);
 * - settled: the gift has moved on (refunded, charged back, failed) and nothing is left to do here;
 * - unmatched: about no donation we hold (a gateway reference to look up), or one we can't find: a person looks.
 */
export type HeldRowState = "paid" | "refunded_early" | "split_open" | "split_closed" | "closed_unpaid" | "settled" | "unmatched";

export function heldRowState(item: HeldItem, status: string | undefined, closedByPerson: boolean): HeldRowState {
  const donationId = item.entity_type === "donation" ? item.entity_id : null;
  if (!donationId || !status) return "unmatched";
  if (status === "paid") return "paid";
  if (status === "pending" && item.action === "donation.refund_review") return "refunded_early";
  if (item.action === "donation.split_mismatch") {
    if (splitStillHeld(status, closedByPerson)) return "split_open";
    if (closedByPerson) return "split_closed";
  }
  // "Close: nothing owed" ends a payment as failed (the only unpaid end the database allows) and logs the close.
  if (status === "failed" && closedByPerson) return "closed_unpaid";
  return "settled";
}

/** Whether a row still needs a person (counted at the top of Admin, Payments). */
export const heldRowNeedsPerson = (state: HeldRowState): boolean => state !== "split_closed" && state !== "closed_unpaid" && state !== "settled";
