import "server-only";
import { legalConfig } from "@/config/legal";
import { platformConfig } from "@/config/platform";
import { logAudit } from "@/lib/audit";
import { getEmailTransport, isErasedAddress } from "@/lib/email";
import { safeErrorText, wasCutOff } from "@/lib/email/retry-plan";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildReversalEmail, type ReversalKind } from "./reversal-email";

/**
 * Telling a donor that a gift of theirs was refunded, partly refunded or charged back (Yehuda, 10/12/2026). One row per
 * gift and event in the server-only table donation_reversal_notices (migration 20261210000008), claimed before the
 * send, so a repeated provider message or two runs at once never send twice.
 *
 * Not sent (and no row made) when it isn't needed: a gift the charity recorded itself (no payment through Givezy); a
 * refund or chargeback that itself withdrew an issued s18A receipt (the withdrawal email already told the donor),
 * unless a chargeback also stopped a monthly donation; a part refund after which the gift was marked refunded (the
 * full refund email goes). A failed send is tried again on a repeat and by the daily job (retryReversalNotices) for a
 * week; a claim left by a run that stopped part-way may have sent, so it becomes unknown and is never sent again.
 *
 * - sent / skipped (no address, the donor's details erased, or email off here) / failed (surely didn't go) /
 *   unknown (cut off part-way: may have gone, never sent again by itself). Each is logged in the audit log.
 * Never throws: an email never undoes or blocks the refund.
 */

const TABLE = "donation_reversal_notices";
const SEND_LIMIT_MS = 8_000;
const STOPPED_BY_CHARGEBACK = "the payment was charged back";
const STALE_CLAIM_MS = 15 * 60_000;

export type ReversalEvent = "refunded" | "charged_back" | `part:${string}`;
export type ReversalResult = "sent" | "skipped" | "failed" | "unknown" | "already" | "not_needed" | "not_set_up";

const isMissingTable = (e: { code?: string } | null | undefined) => e?.code === "PGRST205" || e?.code === "42P01";

type One<T> = T | T[] | null | undefined;
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

type Gift = {
  id: string;
  status: string;
  gateway: string;
  amount_cents: number;
  refunded_cents: number | null;
  paid_at: string | null;
  wants_18a: boolean;
  recurring_id: string | null;
  charity_id: string;
  charities: One<{ name_en: string; slug: string }>;
  donation_checkout_details: One<{ email: string | null; donor_type: "individual" | "company" | "trust"; first_name: string | null; last_name: string | null; organisation_name: string | null }>;
};

/** Tell the donor once about this event on this gift. */
export async function notifyReversal(donationId: string, event: ReversalEvent, opts: { receiptWithdrawn?: boolean } = {}): Promise<ReversalResult> {
  const db = createAdminClient();
  let gift: Gift;
  let kind: ReversalKind;
  let partCents: number | undefined;
  let monthlyStoppedCents: number | null = null;
  try {
    const { data, error } = await db
      .from("donations")
      .select("id, status, gateway, amount_cents, refunded_cents, paid_at, wants_18a, recurring_id, charity_id, charities(name_en, slug), donation_checkout_details(email, donor_type, first_name, last_name, organisation_name)")
      .eq("id", donationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return "not_needed";
    gift = data as unknown as Gift;
    // A gift the charity recorded itself: the money never went through Givezy, so the charity tells its donor.
    if (gift.gateway === "recorded") return "not_needed";
    kind = event === "refunded" ? "refunded" : event === "charged_back" ? "charged_back" : "part";
    if (kind === "part") {
      // Refunded in full by its parts: the full refund email goes instead.
      if (gift.status === "refunded") return "not_needed";
      const { data: part, error: partError } = await db.from("donation_refunds").select("amount_cents").eq("id", event.slice(5)).eq("donation_id", donationId).maybeSingle();
      if (partError) throw new Error(partError.message);
      if (!part) return "not_needed";
      partCents = Number(part.amount_cents);
    } else if (gift.status !== kind) {
      return "not_needed";
    }
    if (kind === "charged_back" && gift.recurring_id) {
      const { data: m, error: mError } = await db.from("recurring_donations").select("amount_cents, status, ended_reason").eq("id", gift.recurring_id).maybeSingle();
      if (mError) throw new Error(mError.message);
      if (m && m.status === "cancelled" && m.ended_reason === STOPPED_BY_CHARGEBACK) monthlyStoppedCents = Number(m.amount_cents);
    }
    // This same refund or chargeback withdrew an issued s18A receipt, and the withdrawal email told the donor (review
    // 10/12/2026: only this event's withdrawal counts, never an earlier one). Only a stopped monthly donation still
    // needs saying.
    // Recorded as skipped, so a repeat of the same message (when the receipt is already withdrawn and nothing says
    // so) finds the row and sends nothing (review 10/12/2026).
    if (opts.receiptWithdrawn && !monthlyStoppedCents) {
      const now = new Date().toISOString();
      const { error: skipError } = await db
        .from(TABLE)
        .upsert({ donation_id: donationId, event, status: "skipped", last_error: "the donor was told by the s18A receipt withdrawal email", updated_at: now }, { onConflict: "donation_id,event", ignoreDuplicates: true });
      if (skipError && !isMissingTable(skipError)) throw new Error(skipError.message);
      return "not_needed";
    }
  } catch (e) {
    console.error(`[refunds] could not prepare the email about donation ${donationId} (${event}): ${safeErrorText(e)}`);
    // In the audit log, so it shows on Admin, Payments and in the daily email even with no row to try again.
    await logAudit({ actorUserId: null, action: "donation.reversal_notice_failed", entityType: "donation", entityId: donationId, details: { event, message: safeErrorText(e).slice(0, 300) } }).catch(() => undefined);
    return "failed";
  }

  const token = new Date().toISOString();
  try {
    const { data, error } = await db
      .from(TABLE)
      .upsert({ donation_id: donationId, event, status: "sending", claimed_at: token, updated_at: token }, { onConflict: "donation_id,event", ignoreDuplicates: true })
      .select("donation_id");
    if (error) {
      if (isMissingTable(error)) {
        // Before the migration nothing can keep it to one email, so nothing is sent.
        console.error(`[refunds] refund emails are not set up (${TABLE} missing); donation ${donationId} (${event}) was not emailed`);
        return "not_set_up";
      }
      throw new Error(error.message);
    }
    if (!data?.length) {
      // Sent again only when it surely didn't go (failed). A claim left behind by a run that stopped may have sent
      // before it stopped, so it is never sent again by itself: the daily job marks it unknown (review 10/12/2026).
      const { data: again, error: againError } = await db
        .from(TABLE)
        .update({ status: "sending", claimed_at: token, updated_at: token })
        .eq("donation_id", donationId)
        .eq("event", event)
        .eq("status", "failed")
        .select("donation_id");
      if (againError) throw new Error(againError.message);
      if (!again?.length) return "already";
    }
  } catch (e) {
    console.error(`[refunds] could not start the email about donation ${donationId} (${event}): ${safeErrorText(e)}`);
    return "failed";
  }

  const finish = async (status: "sent" | "skipped" | "failed" | "unknown", lastError: string | null): Promise<ReversalResult> => {
    const now = new Date().toISOString();
    const { error } = await db
      .from(TABLE)
      .update({ status, claimed_at: null, last_error: lastError ? lastError.slice(0, 300) : null, updated_at: now, ...(status === "sent" ? { sent_at: now } : {}) })
      .eq("donation_id", donationId)
      .eq("event", event)
      .eq("claimed_at", token);
    if (error) console.error(`[refunds] could not record the email about donation ${donationId} (${event}): ${error.message}`);
    await logAudit({ actorUserId: null, action: `donation.reversal_notice_${status}`, entityType: "donation", entityId: donationId, details: lastError ? { event, message: lastError } : { event } }).catch(() => undefined);
    return status;
  };

  let sending = false;
  try {
    const who = one(gift.donation_checkout_details);
    const to = who?.email ?? null;
    if (!to || isErasedAddress(to)) return await finish("skipped", "no email address to send to (none given, or the donor's details were erased)");
    const siteUrl = process.env.SITE_URL;
    if (!siteUrl) return await finish("failed", "SITE_URL is not set, so the email can't link to the donor's account");
    const charity = one(gift.charities);
    if (!charity) return await finish("failed", "the charity was not found");
    // A failed read still sends, with Givezy's help address instead: telling the donor matters more.
    const priv = await Promise.resolve(db.from("charity_private").select("contact_phone, contact_email").eq("charity_id", gift.charity_id).maybeSingle()).catch(
      (e: unknown) => ({ data: null, error: { message: safeErrorText(e) } }),
    );
    if (priv.error) console.error(`[refunds] could not read the charity's contact details for donation ${donationId}: ${priv.error.message}`);
    const contact = { phone: (priv.data?.contact_phone as string | null) ?? null, email: (priv.data?.contact_email as string | null) ?? null };
    const donorName = who?.donor_type === "individual" ? [who.first_name, who.last_name].filter(Boolean).join(" ") : (who?.organisation_name ?? "");
    const giftCents = Number(gift.amount_cents);
    const refundedCents = Number(gift.refunded_cents ?? 0);
    const leftCents = Math.max(0, giftCents - refundedCents);
    // A part that refunded the rest of a gift that stays "paid" (a card charge on top was not refunded) reads as a
    // full refund, never "the other R0 still counts".
    const asFull = kind === "part" && leftCents === 0;
    const mail = buildReversalEmail({
      kind: asFull ? "refunded" : kind,
      afterParts: asFull ? refundedCents > (partCents ?? 0) : kind === "refunded" && refundedCents > 0,
      donorType: who?.donor_type ?? "individual",
      donorName,
      charityName: charity.name_en,
      charitySlug: charity.slug,
      giftCents,
      paidAt: gift.paid_at,
      partCents,
      leftCents,
      wantsS18a: Boolean(gift.wants_18a),
      monthlyStoppedCents,
      contact,
      supportEmail: legalConfig.supportEmail,
      siteUrl,
      platformName: platformConfig.appName,
    });
    sending = true;
    const outcome = await getEmailTransport().send({ to, ...mail, ...(contact.email?.trim() ? { replyTo: contact.email.trim() } : {}), signal: AbortSignal.timeout(SEND_LIMIT_MS) });
    return await finish(outcome === "sent" ? "sent" : "skipped", outcome === "sent" ? null : "email is off here for this address, so nothing was sent");
  } catch (e) {
    // Only a send cut off on its way may have gone; anything before the send, or a refusal, surely didn't.
    return finish(sending && wasCutOff(e) ? "unknown" : "failed", safeErrorText(e)).catch(() => "failed" as const);
  }
}

/**
 * The daily job: refund and chargeback emails that surely didn't go (failed), from the last week, tried again. One
 * found no longer needed (say, a later part refunded the whole gift and that email went) is marked skipped. A claim
 * left by a run that stopped part-way (over 15 minutes old) may have sent, so it is marked unknown and shown to a
 * person, never sent again. Never throws.
 */
export async function retryReversalNotices(deadline = Infinity): Promise<{ tried: number; sent: number }> {
  const out = { tried: 0, sent: 0 };
  try {
    const db = createAdminClient();
    const now = new Date().toISOString();
    const stale = new Date(Date.now() - STALE_CLAIM_MS).toISOString();
    const since = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    const { data: stuck, error: stuckError } = await db
      .from(TABLE)
      .update({ status: "unknown", claimed_at: null, last_error: "the run sending it stopped part-way: it may have gone", updated_at: now })
      .eq("status", "sending")
      .lt("claimed_at", stale)
      .select("donation_id, event");
    if (stuckError) {
      if (!isMissingTable(stuckError)) console.error(`[refunds] could not check refund emails left part-way: ${stuckError.message}`);
      return out;
    }
    for (const r of stuck ?? []) {
      await logAudit({ actorUserId: null, action: "donation.reversal_notice_unknown", entityType: "donation", entityId: r.donation_id as string, details: { event: r.event, stoppedPartWay: true } }).catch(() => undefined);
    }
    // Least recently tried first, so a few that keep failing can't keep newer ones from being tried.
    const { data, error } = await db.from(TABLE).select("donation_id, event").eq("status", "failed").gte("created_at", since).order("updated_at").limit(25);
    if (error) {
      console.error(`[refunds] could not list refund emails to try again: ${error.message}`);
      return out;
    }
    for (const r of data ?? []) {
      if (Date.now() > deadline) break;
      out.tried += 1;
      // A row exists only when the email was needed, so no receipt-withdrawn flag is passed here.
      const result = await notifyReversal(r.donation_id as string, r.event as ReversalEvent);
      if (result === "sent") out.sent += 1;
      else if (result === "not_needed") {
        const { error: skipError } = await db
          .from(TABLE)
          .update({ status: "skipped", last_error: "no longer needed when tried again", updated_at: new Date().toISOString() })
          .eq("donation_id", r.donation_id as string)
          .eq("event", r.event as string)
          .eq("status", "failed");
        if (skipError) console.error(`[refunds] could not close a refund email no longer needed: ${skipError.message}`);
      }
    }
  } catch (e) {
    console.error(`[refunds] trying refund emails again did not run: ${safeErrorText(e)}`);
  }
  return out;
}
