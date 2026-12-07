"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth";
import { clearReceiptHold, closeHeldSplit, closeRefundedBeforeConfirm, recordPartialRefund, releaseDisputeHold, releaseMonthlyHold, reverseDonation, refundsOnGift, sameAmountRefunds, type ReverseKind } from "@/lib/donations/reverse";
import type { FormState } from "@/lib/form";
import { isUuid } from "@/lib/ids";
import { COMMA_THOUSANDS_MESSAGE, formatRand, looksLikeAmount, parseRandToCents, usesCommaThousands } from "@/lib/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { confirmPayment } from "@/lib/donations/confirm";
import { splitStillHeld, SPLIT_CLOSED_ACTIONS } from "@/lib/admin/held-splits";
import type { PaymentActionKey } from "@/lib/admin/payment-action-notice";
import type { ConfirmOutcome } from "@/lib/donations/confirm";

/**
 * Every button here ends on the page with what happened (code review 02/12/2026): the outcome's key and the donation's
 * short id go in the address, and the page shows the matching words (lib/admin/payment-action-notice.ts). A failure on
 * our side says so too, instead of a silent reload or the error page. Next's redirect is called outside the try.
 */
async function finish(donationId: string, work: () => Promise<PaymentActionKey>): Promise<never> {
  let key: PaymentActionKey;
  try {
    key = isUuid(donationId) ? await work() : "out_of_date";
  } catch (e) {
    console.error("[admin payments] action failed", e);
    key = "error";
  }
  revalidatePath("/admin/payments");
  const d = isUuid(donationId) ? `&d=${donationId.slice(0, 8)}` : "";
  redirect(`/admin/payments?done=${key}${d}`);
}

const SPLIT_OUTCOME: Record<ConfirmOutcome, PaymentActionKey> = {
  paid: "split_paid",
  pending: "split_pending",
  failed: "split_failed",
  review: "split_review",
  reversed: "split_reversed",
  not_found: "not_found",
};

/** A platform admin marks a paid donation refunded or charged back, after checking it in the gateway's dashboard. Logged. */
export async function markDonation(donationId: string, kind: ReverseKind): Promise<void> {
  const viewer = await requirePlatformAdmin();
  await finish(donationId, async () => {
    if (kind !== "refunded" && kind !== "charged_back") return "out_of_date";
    const outcome = await reverseDonation(donationId, kind, viewer.userId, "marked by a platform admin");
    if (outcome === "done") return kind;
    if (outcome === "already") return kind === "refunded" ? "refunded_already" : "charged_back_already";
    return outcome;
  });
}

/** A dispute was won: the donor may resume the monthly donation it paused, and the gift may be receipted. Checked in the gateway first. Logged. */
export async function releaseHold(donationId: string): Promise<void> {
  const viewer = await requirePlatformAdmin();
  await finish(donationId, async () => ((await releaseDisputeHold(donationId, viewer.userId)) ? "hold_released" : "no_dispute_hold"));
}

/**
 * A monthly donation held for a dispute, released on its own once a person has checked the dispute at the payment
 * provider (Yehuda, 07/12/2026). It stays paused; the donor may resume it. Asked first on the page. Logged.
 */
export async function releaseMonthly(recurringId: string): Promise<void> {
  const viewer = await requirePlatformAdmin();
  await finish(recurringId, async () => ((await releaseMonthlyHold(recurringId, viewer.userId)) ? "monthly_released" : "no_monthly_hold"));
}

/** A payment refunded before it was confirmed, checked in the gateway: closed unpaid, never as a declined card. Logged. */
export async function closeRefundedEarly(donationId: string): Promise<void> {
  const viewer = await requirePlatformAdmin();
  await finish(donationId, async () => ((await closeRefundedBeforeConfirm(donationId, viewer.userId)) === "done" ? "closed_unpaid" : "not_waiting"));
}

/** A held gift was checked: it may go on an s18A receipt again. Logged. */
export async function clearHold(donationId: string): Promise<void> {
  const viewer = await requirePlatformAdmin();
  await finish(donationId, async () => ((await clearReceiptHold(donationId, viewer.userId)) ? "hold_cleared" : "no_hold"));
}

/**
 * A platform admin records the part of a paid gift that was refunded, in Rand, after checking it in the gateway's
 * dashboard. Never more than what is left of the gift. `entry` is fresh each time the page is shown, so pressing
 * the button twice records it once. Logged.
 */
export async function recordPartRefund(donationId: string, entry: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requirePlatformAdmin();
  if (!isUuid(donationId) || !isUuid(entry)) return { ok: false, message: "This form is out of date. Refresh the page and try again." };
  const typed = String(formData.get("amount") ?? "").trim();
  const wrong = (message: string): FormState => ({ ok: false, message: "Please fix the amount.", fieldErrors: { amount: message } });
  if (!typed) return wrong("Type the part of the gift that was refunded, for example 400 or 400.50");
  if (usesCommaThousands(typed)) return wrong(COMMA_THOUSANDS_MESSAGE);
  const cents = parseRandToCents(typed);
  if (cents === null) return wrong(looksLikeAmount(typed) ? "That amount is too big" : "Type an amount in Rand, for example 400 or 400.50");
  if (cents <= 0) return wrong("The amount must be more than R0");

  const { data: d, error } = await createAdminClient().from("donations").select("status, amount_cents, refunded_cents").eq("id", donationId).maybeSingle();
  if (error) throw error;
  if (!d) return { ok: false, message: "We couldn't find this donation. Nothing was recorded." };
  if (d.status !== "paid") return { ok: false, message: `This donation is now ${String(d.status).replace("_", " ")}, so nothing was recorded.` };
  const left = Number(d.amount_cents) - Number(d.refunded_cents);
  if (cents > left) return wrong(`That is more than what is left of the gift (${formatRand(left)})`);
  // A refund of this same amount may already be recorded on the gift, by the payment provider or by hand (also when
  // the provider's report was held because it matched a hand entry): never counted twice unless a person says it is
  // a second, separate one. The database decides while the gift is held (code review 27/11/2026: checking first let a
  // provider report saved at the same moment through).
  const separate = formData.get("separate") === "on";
  const outcome = await recordPartialRefund(donationId, cents, `admin:${entry}`, viewer.userId, "recorded by a platform admin", separate ? "allow" : "refuse");
  revalidatePath("/admin/payments");
  if (outcome === "same_amount") {
    // Only for the words: who recorded the one already there.
    const same = await sameAmountRefunds(donationId, cents);
    const by = same.provider > 0 ? "the payment provider told us about it" : "it was recorded here by hand";
    return {
      ok: false,
      message: `A refund of ${formatRand(cents)} is already recorded on this gift (${by}). If it's the same refund, there's nothing more to record. If it's a second, separate refund, tick the box and save again.`,
    };
  }
  if (outcome === "other_amount") {
    // Another amount is already on the gift (01/12/2026): it may be this same refund, so a person says which.
    const already = (await refundsOnGift(donationId)).map((r) => `${formatRand(r.cents)} (${r.by === "provider" ? "the payment provider told us" : "recorded here by hand"})`).join(", ");
    return {
      ok: false,
      message: `This gift already has a refund recorded: ${already}. If yours is that same refund, don't record it again: check the amount at the payment provider first. If it's a second, separate refund, tick the box and save again.`,
    };
  }
  if (outcome === "done") return { ok: true, message: `Recorded. ${formatRand(left - cents)} of the gift is left for the s18A receipt.` };
  if (outcome === "already") return { ok: true, message: "This was already recorded. Nothing more was changed." };
  if (outcome === "too_much") return wrong("That is more than what is left of the gift. Refresh the page to see the latest amount");
  if (outcome === "not_paid") return { ok: false, message: "This donation is no longer paid, so nothing was recorded." };
  return { ok: false, message: "We couldn't find this donation. Nothing was recorded." };
}

/**
 * A payment held because the provider didn't say it went to the charity's own account: a platform admin checked at the
 * provider that it did, so it is confirmed as normal (paid, the donor's email, a monthly donation set up, the s18A
 * receipt later), with the split check skipped for this one call. Logged with who did it.
 */
export async function acceptSplit(donationId: string): Promise<void> {
  const viewer = await requirePlatformAdmin();
  await finish(donationId, async () => {
    const db = createAdminClient();
    const { data, error: readError } = await db.from("donations").select("gateway_ref, status").eq("id", donationId).maybeSingle();
    if (readError) throw readError;
    if (!data?.gateway_ref) return "not_found";
    // Waiting (pending, or a monthly try already marked failed) and not closed as refunded by a person (review 27/11/2026).
    const { count, error } = await db.from("audit_log").select("id", { count: "exact", head: true }).in("action", SPLIT_CLOSED_ACTIONS).eq("entity_id", donationId);
    if (error) throw error;
    if (!splitStillHeld(data.status as string, (count ?? 0) > 0)) return "split_handled";
    return SPLIT_OUTCOME[await confirmPayment(data.gateway_ref as string, { splitCheckedBy: viewer.userId })];
  });
}

/** A held split payment the person refunded to the donor at the provider: closed unpaid, never a declined card. Logged. */
export async function closeSplit(donationId: string): Promise<void> {
  const viewer = await requirePlatformAdmin();
  await finish(donationId, async () => ((await closeHeldSplit(donationId, viewer.userId)) === "done" ? "split_closed" : "split_handled"));
}
