import "server-only";
import { logAudit } from "@/lib/audit";
import { confirmPayment } from "@/lib/donations/confirm";
import { GatewayError, gatewayForEvents } from "@/lib/gateway";
import type { DisputeFinding } from "@/lib/gateway/types";
import { alertGivezy } from "@/lib/ops/alert";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyReceiptWithdrawn } from "@/lib/receipts/withdrawal-notice";
import { notifyReversal } from "./reversal-notice";
import { DISPUTE_HELD_REASON } from "./monthly-reasons";

/**
 * Refunds and chargebacks (16/10/2026). A paid donation that is refunded or charged back stops counting:
 * charity totals, campaign progress and s18A receipts only count paid donations. The database allows only
 * paid -> refunded and paid -> charged_back. Anything the system can't be sure of is held for a person on
 * Admin, Payments, with buttons to mark the donation refunded or charged back.
 */

export type ReverseKind = "refunded" | "charged_back";
/** "wrong_gateway": the message came from another payment provider than the gift's (code review 02/12/2026): refused, logged. */
export type ReverseOutcome = "done" | "already" | "not_paid" | "not_found" | "wrong_gateway";
/** What recording a partial refund did: see record_partial_refund (migration 20261127000001). */
/** "other_amount": the gift already has a refund at a different amount (01/12/2026): maybe the same refund, held for a person. */
export type PartialRefundOutcome = "done" | "already" | "not_paid" | "not_found" | "too_much" | "same_amount" | "other_amount";

/**
 * What to do when a refund of the same amount is already on the gift, decided by the database while the gift is held
 * (code review 27/11/2026): "refuse" (an admin entry: say so), "allow" (an admin ticked "a second, separate refund"),
 * "hold_if_by_hand" (the provider's report: held for a person when someone recorded that amount by hand).
 */
export type SameAmountRule = "refuse" | "allow" | "hold_if_by_hand";

/**
 * Why a gift is kept off s18A receipts until a person has looked (donations.receipt_hold, 20/11/2026). The
 * receipt run and issue_s18a_receipt both skip a held gift.
 */
export const RECEIPT_HOLD = { dispute: "dispute open", refundReview: "refund being reviewed" } as const;

type Found = { id: string; status: string; amount_cents: number; total_charged_cents: number; refunded_cents: number; gateway: string };

/**
 * The gift a provider's message is about: matched on the provider AND its reference (the database keeps references
 * unique per provider only), so a message from one provider never touches a gift paid through another (code review
 * 02/12/2026). A reference found only on another provider's gift comes back as `elsewhere`: refused and logged.
 */
async function findByReference(gateway: string, reference: string): Promise<Found | { elsewhere: { id: string; gateway: string } } | null> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("donations")
    .select("id, status, amount_cents, total_charged_cents, refunded_cents, gateway")
    .eq("gateway", gateway)
    .eq("gateway_ref", reference)
    .maybeSingle();
  if (error) throw error;
  if (data) {
    return { id: data.id as string, status: data.status as string, amount_cents: Number(data.amount_cents), total_charged_cents: Number(data.total_charged_cents), refunded_cents: Number(data.refunded_cents ?? 0), gateway: String(data.gateway) };
  }
  const { data: other, error: otherError } = await db.from("donations").select("id, gateway").eq("gateway_ref", reference).limit(1).maybeSingle();
  if (otherError) throw otherError;
  return other ? { elsewhere: { id: other.id as string, gateway: String(other.gateway) } } : null;
}

const isFound = (x: Awaited<ReturnType<typeof findByReference>>): x is Found => x !== null && !("elsewhere" in x);

/**
 * Move one paid donation to refunded or charged back. Safe to repeat. `from.gateway`: the payment provider whose
 * message this is. The gift changes only when it was paid through that same provider; otherwise nothing changes,
 * "wrong_gateway" is returned and it is logged for a person (code review 02/12/2026). Left out only when a person
 * marks the gift in Admin, Payments.
 */
export async function reverseDonation(donationId: string, kind: ReverseKind, actorUserId: string | null, how: string, from?: { gateway: string }, opts: { receiptJustWithdrawn?: boolean } = {}): Promise<ReverseOutcome> {
  const db = createAdminClient();
  const now = new Date().toISOString();
  const q = db
    .from("donations")
    .update(kind === "refunded" ? { status: "refunded", refunded_at: now } : { status: "charged_back", charged_back_at: now })
    .eq("id", donationId);
  // Checked in the same write, so the provider can't differ between a check and the change.
  const { data, error } = await (from ? q.eq("gateway", from.gateway) : q).eq("status", "paid").select("id");
  if (error) throw error;
  let outcome: ReverseOutcome = "done";
  if (!data?.length) {
    const { data: row, error: readError } = await db.from("donations").select("status, gateway").eq("id", donationId).maybeSingle();
    if (readError) throw readError;
    if (!row) return "not_found";
    if (from && String(row.gateway) !== from.gateway) {
      await logAudit({ actorUserId, action: "donation.reverse_wrong_gateway", entityType: "donation", entityId: donationId, details: { kind, how, messageGateway: from.gateway, giftGateway: String(row.gateway) } });
      return "wrong_gateway";
    }
    // Already moved by an earlier try that failed before it finished: finish the follow-up below again,
    // so a receipt that needs re-issuing is never missed.
    if (row.status !== kind) return "not_paid";
    outcome = "already";
  }
  await logAudit({ actorUserId, action: kind === "refunded" ? "donation.refunded" : "donation.charged_back", entityType: "donation", entityId: donationId, details: { how } });
  // A chargeback disputes the authority to charge the card, so a monthly donation paid with it stops
  // and the card is dropped: every further collection would be another chargeback.
  if (kind === "charged_back") await stopMonthlyFor(donationId, actorUserId, "the payment was charged back");
  const withdrew = await withdrawReceiptsFor(donationId, actorUserId, kind, `a donation on it was ${kind === "refunded" ? "refunded" : "charged back"}`);
  // The donor is told once (10/12/2026), after the receipt and monthly follow-up so the email can say what happened to
  // them. Also on a repeat: an earlier try may have stopped before it. Never throws.
  await notifyReversal(donationId, kind, { receiptWithdrawn: withdrew || Boolean(opts.receiptJustWithdrawn) });
  return outcome;
}

/**
 * An s18A receipt already issued with this donation on it is now wrong. It is withdrawn straight away, so
 * it can no longer be downloaded, emailed or shown as valid; a person then issues the corrected one (the
 * donor's other gifts go back on the charity's receipts list, as after any withdrawal). Safe to repeat.
 */
/** Returns whether this call withdrew a receipt (its donor was then sent the withdrawal email). */
async function withdrawReceiptsFor(donationId: string, actorUserId: string | null, kind: ReverseKind | "partly_refunded", what: string, issuedBefore?: string): Promise<boolean> {
  const db = createAdminClient();
  const { data: links, error: linkError } = await db.from("s18a_receipt_donations").select("receipt_id, s18a_receipts!inner(status, issued_at)").eq("donation_id", donationId).eq("s18a_receipts.status", "issued");
  if (linkError) throw linkError;
  let withdrew = false;
  for (const l of links ?? []) {
    // A receipt issued after the refund was recorded already shows what is left of the gift: it stays (review
    // 20/11/2026: a repeated refund event, or a receipt issued in between, would otherwise void a correct receipt).
    const issuedAt = (Array.isArray(l.s18a_receipts) ? l.s18a_receipts[0] : l.s18a_receipts) as { issued_at?: string | null } | null;
    if (issuedBefore && issuedAt?.issued_at && new Date(issuedAt.issued_at).getTime() >= new Date(issuedBefore).getTime()) continue;
    const reason = `Withdrawn automatically: ${what}. A corrected receipt follows.`;
    const { data: voided, error: voidError } = await db
      .from("s18a_receipts")
      .update({ status: "void", voided_at: new Date().toISOString(), void_reason: reason })
      .eq("id", l.receipt_id as string)
      .eq("status", "issued")
      .select("id");
    if (voidError) throw voidError;
    // The donor is told once, by the call that withdrew it (02/12/2026). Never throws: a failed email is recorded and
    // shown on Admin, s18A receipts with "Send the email again"; it never undoes the withdrawal. Straight after the
    // void, before the audit writes (code review 02/12/2026): a failed audit write would otherwise lose it, since a
    // retry finds the receipt already withdrawn. A crash in between shows on the Withdrawn tab as "not emailed".
    if (voided?.length) {
      withdrew = true;
      await notifyReceiptWithdrawn(l.receipt_id as string, kind);
    }
    await logAudit({ actorUserId, action: "receipt.voided", entityType: "s18a_receipt", entityId: l.receipt_id as string, details: { reason, donationId, kind } });
    await logAudit({ actorUserId, action: "receipt.needs_reissue", entityType: "s18a_receipt", entityId: l.receipt_id as string, details: { donationId, kind } });
  }
  return withdrew;
}

/**
 * Part of a paid gift was refunded: `amountCents` of the gift itself (never Givezy's contribution or the card
 * charge) stops counting on s18A receipts. Recorded once per `source` (the payment provider's event, or one admin
 * entry), so a repeat delivery never counts it twice, and never past what is left of the gift. An issued receipt
 * with the gift on it is withdrawn for re-issue. A gift refunded in full this way (and with nothing else charged)
 * is marked refunded. Safe to repeat.
 */
export async function recordPartialRefund(donationId: string, amountCents: number, source: string, actorUserId: string | null, how: string, sameAmount: SameAmountRule = "refuse"): Promise<PartialRefundOutcome> {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error("A refund must be a whole number of cents above 0");
  const db = createAdminClient();
  const { data, error } = await db.rpc("record_partial_refund", { p_donation_id: donationId, p_amount_cents: amountCents, p_source: source, p_actor: actorUserId, p_same_amount: sameAmount });
  if (error) throw error;
  const outcome = data as PartialRefundOutcome;
  if (outcome !== "done" && outcome !== "already") return outcome;
  if (outcome === "done") {
    await logAudit({ actorUserId, action: "donation.partly_refunded", entityType: "donation", entityId: donationId, details: { amountCents, source, how } });
  }
  // Also on a repeat: an earlier try may have stopped before the receipt was withdrawn. Only receipts issued before
  // this refund was recorded are withdrawn: one issued since already counts what is left.
  const { data: refundRow, error: refundError } = await db.from("donation_refunds").select("id, created_at").eq("source", source).maybeSingle();
  if (refundError) throw refundError;
  const withdrew = await withdrawReceiptsFor(donationId, actorUserId, "partly_refunded", "part of a donation on it was refunded", (refundRow?.created_at as string | undefined) ?? new Date().toISOString());
  const { data: row, error: readError } = await db.from("donations").select("status, amount_cents, refunded_cents, total_charged_cents").eq("id", donationId).maybeSingle();
  if (readError) throw readError;
  const wholeByParts = row && Number(row.refunded_cents) === Number(row.amount_cents) && Number(row.total_charged_cents) === Number(row.amount_cents);
  if (wholeByParts && row.status === "paid") {
    await reverseDonation(donationId, "refunded", actorUserId, "the whole gift was refunded in parts", undefined, { receiptJustWithdrawn: withdrew });
  } else if (wholeByParts && row.status === "refunded") {
    // A repeat after an earlier try marked the gift refunded but stopped before the email (review 10/12/2026): the
    // full refund email still goes, once.
    await notifyReversal(donationId, "refunded", { receiptWithdrawn: withdrew });
  }
  // The donor is told about this part (10/12/2026); skipped by itself when it refunded the whole gift. Never throws.
  if (refundRow?.id) await notifyReversal(donationId, `part:${refundRow.id as string}`, { receiptWithdrawn: withdrew });
  return outcome;
}

/**
 * Refunds of exactly this amount already recorded on a gift, by who recorded them: the payment provider's own refund
 * events ("gateway_event:…") and people in Admin ("admin:…"). The same part refund can arrive both ways (fresh review,
 * 25/11/2026: a person following the page's advice recorded one the provider had already reported, and the s18A
 * receipt lost it twice), so each way checks the other before recording.
 */
/** Every part refund already on a gift, oldest first: its amount, and whether the provider told us or a person typed it. */
export async function refundsOnGift(donationId: string): Promise<{ cents: number; by: "provider" | "person" }[]> {
  const { data, error } = await createAdminClient().from("donation_refunds").select("amount_cents, source").eq("donation_id", donationId).order("created_at");
  if (error) throw error;
  return (data ?? []).map((r) => ({ cents: Number(r.amount_cents), by: String(r.source).startsWith("admin:") ? "person" : "provider" }));
}

export async function sameAmountRefunds(donationId: string, amountCents: number): Promise<{ provider: number; person: number }> {
  const { data, error } = await createAdminClient().from("donation_refunds").select("source").eq("donation_id", donationId).eq("amount_cents", amountCents);
  if (error) throw error;
  const sources = (data ?? []).map((r) => String(r.source));
  return { provider: sources.filter((x) => x.startsWith("gateway_event:")).length, person: sources.filter((x) => x.startsWith("admin:")).length };
}

/** A gift's hold reasons, as stored in receipt_hold ("dispute open; refund being reviewed"). */
export const holdReasons = (hold: string | null | undefined): string[] =>
  (hold ?? "").split(";").map((r) => r.trim()).filter(Boolean);
const joinReasons = (reasons: string[]): string | null => (reasons.length ? reasons.join("; ") : null);

/**
 * Change a gift's hold reasons without losing one written at the same moment: the change is saved only if the hold
 * is still what was read, and is read again otherwise (a few tries). Returns the reasons before and after.
 */
async function changeHold(donationId: string, change: (reasons: string[]) => string[]): Promise<{ before: string[]; after: string[] } | null> {
  const db = createAdminClient();
  for (let i = 0; i < 5; i++) {
    const { data: row, error } = await db.from("donations").select("receipt_hold").eq("id", donationId).maybeSingle();
    if (error) throw error;
    if (!row) return null;
    const current = (row.receipt_hold as string | null) ?? null;
    const before = holdReasons(current);
    const after = change(before);
    if (joinReasons(after) === joinReasons(before)) return { before, after };
    const q = db.from("donations").update({ receipt_hold: joinReasons(after) }).eq("id", donationId);
    const { data: saved, error: saveError } = await (current === null ? q.is("receipt_hold", null) : q.eq("receipt_hold", current)).select("id");
    if (saveError) throw saveError;
    if (saved?.length) return { before, after };
  }
  throw new Error("The receipt hold kept changing; try again");
}

/**
 * Keep a gift off s18A receipts until a person has looked. Each reason is kept on its own (review 20/11/2026: a
 * refund to check that arrived during an open dispute was lost, so releasing the won dispute receipted the gift).
 */
async function holdReceipt(donationId: string, reason: string): Promise<void> {
  await changeHold(donationId, (reasons) => (reasons.includes(reason) ? reasons : [...reasons, reason]));
}

/**
 * A platform admin has checked a held gift: it may go on an s18A receipt again. Returns false when it was not
 * held. Logged.
 */
export async function clearReceiptHold(donationId: string, actorUserId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from("donations").update({ receipt_hold: null }).eq("id", donationId).not("receipt_hold", "is", null).select("id");
  if (error) throw error;
  if (!data?.length) return false;
  await logAudit({ actorUserId, action: "donation.receipt_hold_cleared", entityType: "donation", entityId: donationId, details: {} });
  return true;
}

/** End the monthly donation a reversed payment belongs to (if any), keeping its history. Safe to repeat. */
async function stopMonthlyFor(donationId: string, actorUserId: string | null, reason: string): Promise<void> {
  const db = createAdminClient();
  const { data: d, error } = await db.from("donations").select("recurring_id").eq("id", donationId).maybeSingle();
  if (error) throw error;
  if (!d?.recurring_id) return;
  const { data: stopped, error: stopError } = await db
    .from("recurring_donations")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), ended_reason: reason, authorization_encrypted: null })
    .eq("id", d.recurring_id)
    .in("status", ["pending", "active", "paused"])
    .select("id");
  if (stopError) throw stopError;
  if (stopped?.length) {
    await logAudit({ actorUserId, action: "recurring.cancelled", entityType: "recurring_donation", entityId: d.recurring_id as string, details: { reason, donationId } });
  }
}

/** Pause the monthly donation a disputed payment belongs to (if any) until a person has looked. */
async function pauseMonthlyFor(donationId: string): Promise<void> {
  const db = createAdminClient();
  const { data: d, error } = await db.from("donations").select("recurring_id").eq("id", donationId).maybeSingle();
  if (error) throw error;
  if (!d?.recurring_id) return;
  // Held, not just paused: the donor cannot resume it until a person has looked (releaseDisputeHold).
  // One the donor had already paused keeps its own paused_at; only a running one is paused now.
  const { data: paused, error: pauseError } = await db
    .from("recurring_donations")
    .update({ status: "paused", paused_at: new Date().toISOString(), held_reason: DISPUTE_HELD_REASON })
    .eq("id", d.recurring_id)
    .eq("status", "active")
    .select("id");
  if (pauseError) throw pauseError;
  const { data: held, error: holdError } = await db
    .from("recurring_donations")
    .update({ held_reason: DISPUTE_HELD_REASON })
    .eq("id", d.recurring_id)
    .eq("status", "paused")
    .select("id");
  if (holdError) throw holdError;
  if (paused?.length || held?.length) {
    await logAudit({ actorUserId: null, action: "recurring.paused", entityType: "recurring_donation", entityId: d.recurring_id as string, details: { reason: DISPUTE_HELD_REASON, donationId } });
  }
}

/**
 * A refund from the gateway. Only a refund in rand can be matched to what the donor paid. A refund of the whole amount the donor paid marks the donation refunded.
 * A partial refund of a gift that was charged on its own (no contribution or card charge on top, so the refund can
 * only have come off the gift) is recorded against the gift, once per gateway event (20/11/2026). Anything else (a
 * partial refund of a payment with more than the gift on it, an unknown amount or currency, too much) is held for
 * a person, and the gift is kept off s18A receipts until they have looked. A refund for a payment not yet
 * recorded as paid is first checked with the provider (confirmPayment); one the provider doesn't confirm is held too.
 */
export async function handleRefund(gateway: string, reference: string | null, amountCents: number | null, eventRowId: string, currency: string | null = "ZAR"): Promise<void> {
  const found = reference ? await findByReference(gateway, reference) : null;
  if (found && "elsewhere" in found) {
    // Signed by one provider, about a gift paid through another: never applied, held for a person (Admin, Payments).
    await logAudit({ actorUserId: null, action: "refund.gateway_mismatch", entityType: "gateway_event", entityId: eventRowId, details: { reference, amountCents, currency, messageGateway: gateway, giftGateway: found.elsewhere.gateway, donationId: found.elsewhere.id } });
    return;
  }
  let d = isFound(found) ? found : null;
  if (!d || !reference) {
    await logAudit({ actorUserId: null, action: "refund.unmatched", entityType: "gateway_event", entityId: eventRowId, details: { reference, amountCents } });
    return;
  }
  // The refund can arrive before we have recorded the payment as paid (its success event is still being
  // retried). Ask the provider first, as the success event would: once it is recorded paid, the refund below
  // applies as usual. If the provider doesn't say it was paid, the refund is held for a person as before.
  // confirmPayment never handles refunds, so this can't loop, and both steps are safe to repeat.
  if (d.status === "pending" || d.status === "failed") {
    // Ask the provider plainly first. A payment already refunded there answers "reversed", which confirmPayment
    // would record as a declined card (and cancel a monthly donation as "first payment failed"), so confirmPayment
    // runs only when the provider says the payment succeeded. A provider that answers "no such payment" or turns
    // the check down won't answer differently on a repeat: held for a person. Anything else that fails (an
    // outage, our database) is thrown, so the event is sent again.
    const seen = await gatewayForEvents(d.gateway).verifyTransaction(reference).catch((e) => {
      if (e instanceof GatewayError && (e.notFound || e.refused)) return null;
      throw e;
    });
    if (seen?.status === "success") {
      const outcome = await confirmPayment(reference);
      if (outcome === "paid") {
        const again = await findByReference(gateway, reference);
        if (isFound(again)) d = again;
      }
    }
  }
  if (currency === "ZAR" && amountCents !== null && amountCents === d.total_charged_cents) {
    const outcome = await reverseDonation(d.id, "refunded", null, "the payment provider refunded the full amount", { gateway });
    if (outcome === "done" || outcome === "already") return;
  }
  // The gateway event row is the refund's own: the adapter keys each refund event by the refund itself, so two
  // partial refunds are two rows and a repeat delivery of one finds the same row.
  if (currency === "ZAR" && amountCents !== null && amountCents > 0 && amountCents < d.total_charged_cents && d.total_charged_cents === d.amount_cents) {
    const source = `gateway_event:${eventRowId}`;
    // A person may already have recorded a refund of this amount by hand (Admin, Payments): then it is not counted
    // again, but held for a person to check (two equal refunds are possible). The database decides while the gift is
    // held, so a hand entry saved at the same moment is seen (code review 27/11/2026). A repeat delivery records nothing.
    const outcome = await recordPartialRefund(d.id, amountCents, source, null, "the payment provider refunded part of the payment", "hold_if_by_hand");
    if (outcome === "done" || outcome === "already") return;
    if (outcome === "same_amount") {
      await holdReceipt(d.id, RECEIPT_HOLD.refundReview);
      await logAudit({ actorUserId: null, action: "donation.refund_review", entityType: "donation", entityId: d.id, details: { amountCents, currency, paidCents: d.total_charged_cents, status: d.status, matchesRecordedByHand: true } });
      return;
    }
    // A refund recorded by hand at a different amount (01/12/2026, Yehuda: "b"): it may be this same refund typed in
    // at the wrong amount, so this one is not counted either; a person checks, with both amounts in front of them.
    if (outcome === "other_amount") {
      const byHand = (await refundsOnGift(d.id)).filter((r) => r.by === "person").map((r) => r.cents);
      await holdReceipt(d.id, RECEIPT_HOLD.refundReview);
      await logAudit({ actorUserId: null, action: "donation.refund_review", entityType: "donation", entityId: d.id, details: { amountCents, currency, paidCents: d.total_charged_cents, status: d.status, differsFromRecordedByHand: true, recordedByHandCents: byHand } });
      return;
    }
  }
  await holdReceipt(d.id, RECEIPT_HOLD.refundReview);
  await logAudit({ actorUserId: null, action: "donation.refund_review", entityType: "donation", entityId: d.id, details: { amountCents, currency, paidCents: d.total_charged_cents, status: d.status } });
}

/**
 * Why a closed dispute may (or may not) be marked charged back without a person. "ok" only when the provider, asked
 * directly, says lost, about this same payment, for the whole amount charged in rand, and the gift is still paid (or
 * already marked charged back by an earlier try) with nothing refunded on it. A part chargeback, another amount or currency, or a gift already changed stays with a person.
 */
export function lostDisputeGuards(d: Pick<Found, "status" | "total_charged_cents" | "refunded_cents">, reference: string, finding: DisputeFinding | null):
  "ok" | "not_looked_up" | "not_lost" | "other_payment" | "not_whole_amount" | "not_rand" | "gift_not_paid" | "part_refunded" {
  if (!finding) return "not_looked_up";
  if (finding.outcome !== "lost") return "not_lost";
  if (finding.reference !== reference) return "other_payment";
  if (finding.currency !== "ZAR") return "not_rand";
  if (finding.amountCents === null || finding.amountCents !== d.total_charged_cents) return "not_whole_amount";
  // "charged_back": an earlier try marked it and failed before it finished; the repeat finishes the follow-up.
  if (d.status !== "paid" && d.status !== "charged_back") return "gift_not_paid";
  if (d.refunded_cents !== 0) return "part_refunded";
  return "ok";
}

/**
 * A dispute (chargeback) opened or resolved: held for a person, except a lost one the provider confirms directly
 * (see lostDisputeGuards), which is marked charged back by itself (10/12/2026). An
 * opened dispute keeps the gift off s18A receipts until a person marks it charged back or releases the hold after
 * the dispute was won (each payment provider words the outcome its own way, so a person reads it).
 */
export async function handleDispute(gateway: string, reference: string | null, stage: "opened" | "resolved", detail: string | null, eventRowId: string, finding: DisputeFinding | null = null): Promise<void> {
  const found = reference ? await findByReference(gateway, reference) : null;
  if (found && "elsewhere" in found) {
    // Never holds a gift paid through another provider: logged for a person, and alerted below as unmatched.
    await logAudit({ actorUserId: null, action: "dispute.gateway_mismatch", entityType: "gateway_event", entityId: eventRowId, details: { reference, stage, messageGateway: gateway, giftGateway: found.elsewhere.gateway, donationId: found.elsewhere.id } });
  }
  const d = isFound(found) ? found : null;
  if (d && stage === "opened") {
    await holdReceipt(d.id, RECEIPT_HOLD.dispute);
    await pauseMonthlyFor(d.id);
  }
  await logAudit({
    actorUserId: null,
    action: stage === "opened" ? "donation.dispute_opened" : "donation.dispute_resolved",
    entityType: d ? "donation" : "gateway_event",
    entityId: d ? d.id : eventRowId,
    details: { reference, outcome: detail },
  });
  // A chargeback has a deadline for sending the provider evidence: tell the team now, not in tomorrow's list.
  if (stage === "opened") {
    await alertGivezy("a donor disputed a payment (chargeback)", [
      `The payment provider opened a dispute on payment ${reference ?? "(no reference)"}.${d ? " Any monthly donation it belongs to is paused." : " We could not match it to a donation."}`,
      "Answer it in the payment provider's dashboard before its deadline, with the charity's help if needed.",
    ]);
  }
  // A lost dispute is marked charged back by itself (Yehuda, 10/12/2026: "I don't see why not"), but only when every
  // guard holds: the provider, asked directly, says it was lost; its record names this same payment; it took back the
  // whole amount charged, in rand; and the gift is still paid with nothing refunded on it. Anything else is left with
  // a person, as before. The team is told either way.
  if (stage === "resolved" && d && reference) {
    const why = lostDisputeGuards(d, reference, finding);
    // Already charged back (an earlier try that failed part-way, or a person): the follow-up is finished again whatever
    // this lookup says, so a withdrawn receipt or a stopped monthly donation is never left half done (review 10/12/2026:
    // Admin's button only shows for a paid gift, so nobody could finish it by hand). Safe to repeat.
    const alreadyMarked = d.status === "charged_back";
    if (why === "ok" || alreadyMarked) {
      const outcome = await reverseDonation(d.id, "charged_back", null, why === "ok" ? "the payment provider confirmed the dispute was lost" : "finishing the follow-up of a gift already marked charged back", { gateway });
      if (why === "ok" && (outcome === "done" || outcome === "already")) {
        // The team hears before the audit write, so a failed write and its retry can't lose it. A retry after a failure,
        // or a second closing message for the same dispute, can send this a second time: harmless, and never lost.
        await alertGivezy("a payment dispute (chargeback) was lost", [
          `The payment provider confirmed the dispute on payment ${reference} was lost: the whole payment went back to the donor.`,
          outcome === "done"
            ? "We marked the gift charged back, so it no longer counts for the charity or the donor; any s18A receipt with it was withdrawn and the donor told, and any monthly donation it belongs to was stopped."
            : "The gift was already marked charged back. We made sure any s18A receipt with it was withdrawn and the donor told, and any monthly donation it belongs to was stopped.",
          "Nothing more to do here. If that looks wrong, check the dispute in the payment provider's dashboard.",
        ]);
        await logAudit({ actorUserId: null, action: "donation.dispute_lost_marked", entityType: "donation", entityId: d.id, details: { reference, outcome, amountCents: finding?.amountCents ?? null, word: finding?.word ?? null } });
        return;
      }
      if (why === "ok") {
        // The provider says lost, but the gift couldn't be changed (paid through another provider, or no longer paid).
        await logAudit({ actorUserId: null, action: "donation.dispute_left_for_person", entityType: "donation", entityId: d.id, details: { reference, why: `not marked: ${outcome}`, word: finding?.word ?? null } });
      } else if (outcome === "done" || outcome === "already") {
        // Already charged back, and the provider didn't confirm a loss (it said won, or couldn't be asked): a person
        // checks, since a chargeback marked by mistake can't be undone from Admin (review 10/12/2026).
        await alertGivezy("a payment dispute (chargeback) was closed", [
          `The payment provider closed the dispute on payment ${reference}. Its outcome: ${detail ?? finding?.word ?? "not given"}. The gift is already marked charged back here.`,
          "If the dispute was lost, nothing more to do. If it was won, the charity kept the money and the gift was marked charged back by mistake: it can't be changed back in Admin, Payments, so reply to this email to have it corrected.",
        ]);
        await logAudit({ actorUserId: null, action: "donation.dispute_left_for_person", entityType: "donation", entityId: d.id, details: { reference, why: `already charged back, ${why}`, word: finding?.word ?? detail } });
        return;
      }
    } else if (finding) {
      // Looked up but not marked: kept for the person who checks it, with the reason.
      await logAudit({ actorUserId: null, action: "donation.dispute_left_for_person", entityType: "donation", entityId: d.id, details: { reference, why, outcome: finding.outcome, word: finding.word, amountCents: finding.amountCents, currency: finding.currency } });
    }
  }
  // A closed dispute needs a person too (payment check, 10/12/2026): until someone acts, a lost one still counts as paid
  // in the charity's totals and the donor's, and its gift stays off s18A receipts. The provider's own words are passed on.
  if (stage === "resolved") {
    await alertGivezy("a payment dispute (chargeback) was closed", [
      `The payment provider closed the dispute on payment ${reference ?? "(no reference)"}. Its outcome: ${detail ?? "not given"}.${d ? "" : " We could not match it to a donation."}`,
      "If it was lost, mark the gift charged back in Admin, Payments, so it stops counting and its s18A receipt is withdrawn. If it was won, release the hold there so the gift can go on an s18A receipt again.",
    ]);
  }
}

/**
 * A platform admin, after the dispute was won: the gift may go on an s18A receipt again, and the monthly donation
 * stays paused while the donor may resume it again. Returns false when there was no hold to release. Logged.
 */
export async function releaseDisputeHold(donationId: string, actorUserId: string): Promise<boolean> {
  const db = createAdminClient();
  // Only the dispute's own reason is released: a refund still to check keeps the gift off receipts.
  const change = await changeHold(donationId, (reasons) => reasons.filter((r) => r !== RECEIPT_HOLD.dispute));
  const cleared = change && change.before.includes(RECEIPT_HOLD.dispute) ? [{ id: donationId }] : [];
  if (cleared.length) {
    await logAudit({ actorUserId, action: "donation.receipt_hold_cleared", entityType: "donation", entityId: donationId, details: { reason: RECEIPT_HOLD.dispute, stillHeldFor: change?.after ?? [] } });
  }
  const { data: d, error } = await db.from("donations").select("recurring_id").eq("id", donationId).maybeSingle();
  if (error) throw error;
  if (!d?.recurring_id) return Boolean(cleared?.length);
  const { data: released, error: releaseError } = await db
    .from("recurring_donations")
    .update({ held_reason: null })
    .eq("id", d.recurring_id)
    .not("held_reason", "is", null)
    .select("id");
  if (releaseError) throw releaseError;
  if (!released?.length) return Boolean(cleared?.length);
  await logAudit({ actorUserId, action: "recurring.hold_released", entityType: "recurring_donation", entityId: d.recurring_id as string, details: { donationId } });
  return true;
}

/**
 * A platform admin releases a monthly donation held for a dispute, on its own (Yehuda, 07/12/2026): Admin, Payments
 * lists every held one, however old its dispute. It stays paused: the donor may now resume it from their account, and
 * nothing is charged until they do. The gift's s18A receipt hold is not touched (that is "Dispute won" or "Release the
 * hold"). Returns false when it wasn't held any more. Logged with who did it.
 */
export async function releaseMonthlyHold(recurringId: string, actorUserId: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("recurring_donations")
    .update({ held_reason: null })
    .eq("id", recurringId)
    .not("held_reason", "is", null)
    .select("id");
  if (error) throw error;
  if (!data?.length) return false;
  await logAudit({ actorUserId, action: "recurring.hold_released", entityType: "recurring_donation", entityId: recurringId, details: { how: "released by a platform admin from the list of held monthly donations" } });
  return true;
}

/**
 * A payment the provider took and gave back before Givezy confirmed it (held for a person by confirmPayment, review
 * 20/11/2026). A person checks the provider's dashboard, then closes it: the gift ends unpaid, nothing is owed, and it
 * is never counted as a declined card (no decline is recorded). The database only lets a waiting payment end as paid
 * or failed, so it is closed as failed, and the log says why. Only a payment still waiting is closed.
 */
export async function closeRefundedBeforeConfirm(donationId: string, actorUserId: string): Promise<"done" | "not_pending"> {
  const { data, error } = await createAdminClient()
    .from("donations")
    .update({ status: "failed", failed_at: new Date().toISOString() })
    .eq("id", donationId)
    .eq("status", "pending")
    .select("id");
  if (error) throw error;
  if (!data?.length) return "not_pending";
  await logAudit({ actorUserId, action: "donation.closed_refunded_before_confirm", entityType: "donation", entityId: donationId, details: { how: "closed by a platform admin: refunded before it was confirmed, nothing owed" } });
  return "done";
}

/**
 * A payment held because the provider didn't say it went to the charity's own account (confirmPayment's split check,
 * 25/11/2026), which a person has refunded to the donor at the provider. Closed unpaid, never as a declined card,
 * and logged, so Admin, Payments stops showing it as waiting. A payment still waiting ends as failed (the only unpaid
 * end the database allows); one already marked failed (a monthly try the job had counted as turned down before the
 * provider said it went through) keeps its status, and only the log changes (code review 27/11/2026: such a payment
 * had no button at all). A paid, refunded or charged-back gift is never touched here.
 */
export async function closeHeldSplit(donationId: string, actorUserId: string): Promise<"done" | "not_held"> {
  const db = createAdminClient();
  const { data: before, error: readError } = await db.from("donations").select("status").eq("id", donationId).maybeSingle();
  if (readError) throw readError;
  const status = before?.status as string | undefined;
  if (status !== "pending" && status !== "failed") return "not_held";
  // The close is logged before the row changes, and the row always changes (its updated_at moves, even when it was
  // already failed): "It reached the charity" checks the log after reading the row and saves "paid" only if the row
  // is unchanged, so the two buttons pressed at the same moment can never both win (review 29/11/2026).
  await logAudit({ actorUserId, action: "donation.split_closed", entityType: "donation", entityId: donationId, details: { how: "closed by a platform admin: refunded to the donor after the split check, nothing owed" } });
  const { data, error } = await db
    .from("donations")
    .update(status === "pending" ? { status: "failed", failed_at: new Date().toISOString() } : { status: "failed" })
    .eq("id", donationId)
    .eq("status", status)
    .select("id");
  if (error) throw error;
  // Marked paid a moment earlier by "It reached the charity": the paid gift stands, and Admin shows it as paid, with
  // Mark refunded if the money did go back.
  return data?.length ? "done" : "not_held";
}
