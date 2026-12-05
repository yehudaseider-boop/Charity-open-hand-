import "server-only";
import { platformConfig } from "@/config/platform";
import { logAudit } from "@/lib/audit";
import { getEmailTransport, isErasedAddress } from "@/lib/email";
import { safeErrorText, wasCutOff } from "@/lib/email/retry-plan";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ReceiptDetails } from "./details";
import { buildWithdrawalEmail, type WithdrawnWhy } from "./withdrawal-email";

/**
 * Telling a donor that an s18A receipt they were sent has been withdrawn (code review 02/12/2026). One row per
 * withdrawn receipt in the server-only table s18a_receipt_withdrawal_notices (migration
 * 20261202000001_receipt_withdrawal_notices.sql) keeps it to one email: the row is claimed before the send, so two
 * calls at once, or a repeat of the refund message, never send twice.
 *
 * - sent: it went. skipped: nothing to send (no address, or the donor's details were erased), not needed (the receipt
 *   itself was never emailed, so the donor was never told they had one: review 05/12/2026), or email is switched off
 *   here. Only the last can be sent again later, from Admin, once email is on (review 05/12/2026: it said "This email
 *   has already gone", which wasn't true).
 * - failed: the email service said no, so it surely didn't go. Admin, s18A receipts shows it with "Send the email
 *   again" (and it is a held item on Admin, Payments and in the daily email).
 * - unknown: the send was cut off part-way, so it may have gone. Never sent again by itself; a person asks the donor,
 *   then may send it again.
 * Never throws: a failed email never undoes or blocks the withdrawal.
 */

const TABLE = "s18a_receipt_withdrawal_notices";
/** A send takes seconds; one claimed longer ago than this stopped part-way (it may have gone). */
const CLAIM_MINUTES = 15;
const SEND_LIMIT_MS = 8_000;

/** Why a notice was skipped while email is switched off here: the one skip that can be sent again later. */
export const EMAIL_SWITCHED_OFF = "email is switched off here, so nothing was sent";
/** Why no notice is needed: the receipt's own email never went (nor started), so the donor was never sent it. */
export const RECEIPT_NEVER_EMAILED = "not needed, because the s18A receipt itself was never emailed to the donor";

/** May "Send the email again" be used on this notice? A failed one, one that may have gone, or one skipped while email was off. */
export function noticeCanBeSentAgain(n: Pick<WithdrawalNotice, "status" | "lastError" | "stuck">): boolean {
  if (n.status === "failed" || n.status === "unknown") return true;
  if (n.status === "sending") return n.stuck;
  return n.status === "skipped" && n.lastError === EMAIL_SWITCHED_OFF;
}

export type NoticeStatus = "sending" | "sent" | "skipped" | "failed" | "unknown";
export type NoticeResult = "sent" | "skipped" | "failed" | "unknown" | "already" | "not_set_up";
export type WithdrawalNotice = { receiptId: string; status: NoticeStatus; sentAt: string | null; lastError: string | null; stuck: boolean };

const isMissingTable = (e: { code?: string } | null | undefined) => e?.code === "PGRST205" || e?.code === "42P01";

/** Tell the donor once, straight after the receipt was withdrawn. A receipt already told (or being told) is left alone. */
export async function notifyReceiptWithdrawn(receiptId: string, why: WithdrawnWhy): Promise<NoticeResult> {
  return attempt(receiptId, async (db, token) => {
    const { data, error } = await db
      .from(TABLE)
      .upsert({ receipt_id: receiptId, why, status: "sending", claimed_at: token, updated_at: token }, { onConflict: "receipt_id", ignoreDuplicates: true })
      .select("receipt_id");
    if (error) return error;
    return data?.length ? { why } : null;
  });
}

/**
 * A person on Admin, s18A receipts sends it again: only one that failed, one that may have gone (after asking the
 * donor), or one whose send stopped part-way. A notice already sent, or being sent right now, is never sent again.
 */
export async function sendWithdrawalNoticeAgain(receiptId: string): Promise<NoticeResult> {
  return attempt(receiptId, async (db, token) => {
    const retake = { status: "sending", claimed_at: token, last_error: null, updated_at: token };
    const first = await db.from(TABLE).update(retake).eq("receipt_id", receiptId).in("status", ["failed", "unknown"]).select("receipt_id");
    if (first.error) return first.error;
    let got = Boolean(first.data?.length);
    if (!got) {
      // Skipped only because email was switched off then: it never went, so it may go now.
      const off = await db.from(TABLE).update(retake).eq("receipt_id", receiptId).eq("status", "skipped").eq("last_error", EMAIL_SWITCHED_OFF).select("receipt_id");
      if (off.error) return off.error;
      got = Boolean(off.data?.length);
    }
    if (!got) {
      const stale = new Date(Date.now() - CLAIM_MINUTES * 60_000).toISOString();
      const second = await db.from(TABLE).update(retake).eq("receipt_id", receiptId).eq("status", "sending").lt("claimed_at", stale).select("receipt_id");
      if (second.error) return second.error;
      got = Boolean(second.data?.length);
    }
    if (!got) {
      // No row at all: the withdrawal stopped before its email was claimed (a crash, or the claim itself failed), so
      // nothing was ever sent (every send claims its row first). Claimed now, once, for a receipt withdrawn since
      // withdrawal emails exist (code review 02/12/2026); an existing row of any state is never claimed here.
      const { data: existing, error: existingError } = await db.from(TABLE).select("receipt_id").eq("receipt_id", receiptId).maybeSingle();
      if (existingError) return existingError;
      if (existing) return null;
      const { data: r, error: receiptError } = await db.from("s18a_receipts").select("status, voided_at, void_reason").eq("id", receiptId).maybeSingle();
      if (receiptError) return receiptError;
      if (!r || r.status !== "void" || missingNotice((r.voided_at as string | null) ?? null) !== "not_sent") return null;
      const why = whyFromVoidReason((r.void_reason as string | null) ?? null);
      const { data: made, error: makeError } = await db
        .from(TABLE)
        .upsert({ receipt_id: receiptId, why, status: "sending", claimed_at: token, updated_at: token }, { onConflict: "receipt_id", ignoreDuplicates: true })
        .select("receipt_id");
      if (makeError) return makeError;
      return made?.length ? { why } : null;
    }
    const { data: row, error } = await db.from(TABLE).select("why").eq("receipt_id", receiptId).maybeSingle();
    if (error) return error;
    return { why: ((row?.why as WithdrawnWhy | undefined) ?? "by_hand") };
  });
}

/**
 * When withdrawal emails started (02/12/2026, the day migration 20261202000001 was written; 00:00 Johannesburg). A
 * receipt withdrawn before then was never emailed about, on purpose; one withdrawn since with no notice row stopped
 * before its email was claimed, so it shows as not emailed, with "Send the email again" (code review 02/12/2026).
 */
export const WITHDRAWAL_EMAILS_FROM = "2026-12-01T22:00:00Z";

/** What a withdrawn receipt with no notice row means, from when it was withdrawn. */
export function missingNotice(voidedAt: string | null): "before_emails" | "not_sent" {
  if (!voidedAt) return "before_emails";
  return new Date(voidedAt).getTime() >= new Date(WITHDRAWAL_EMAILS_FROM).getTime() ? "not_sent" : "before_emails";
}

/** Why a receipt was withdrawn, from its void reason: the automatic ones are worded by withdrawReceiptsFor; anything else was by hand. */
export function whyFromVoidReason(reason: string | null): WithdrawnWhy {
  if (!reason?.startsWith("Withdrawn automatically:")) return "by_hand";
  if (reason.includes("charged back")) return "charged_back";
  if (reason.includes("part of a donation")) return "partly_refunded";
  if (reason.includes("refunded")) return "refunded";
  return "by_hand";
}

type Db = ReturnType<typeof createAdminClient>;

async function attempt(receiptId: string, claim: (db: Db, token: string) => Promise<{ why: WithdrawnWhy } | null | { code?: string; message: string }>): Promise<NoticeResult> {
  const db = createAdminClient();
  const token = new Date().toISOString();
  let claimed: { why: WithdrawnWhy } | null;
  try {
    const c = await claim(db, token);
    if (c && "message" in c) {
      if (isMissingTable(c)) {
        // Before the migration, nothing can keep it to one email: nothing is sent.
        console.error(`[receipts] withdrawal emails are not set up (${TABLE} missing); receipt ${receiptId} was withdrawn without telling the donor`);
        return "not_set_up";
      }
      throw new Error(c.message);
    }
    claimed = c;
  } catch (e) {
    console.error(`[receipts] could not start the withdrawal email for receipt ${receiptId}`, e);
    return "failed";
  }
  if (!claimed) return "already";

  const finish = async (status: Exclude<NoticeStatus, "sending">, lastError: string | null): Promise<NoticeResult> => {
    const now = new Date().toISOString();
    const { error } = await db
      .from(TABLE)
      .update({ status, claimed_at: null, last_error: lastError, updated_at: now, ...(status === "sent" ? { sent_at: now } : {}) })
      .eq("receipt_id", receiptId)
      .eq("claimed_at", token);
    // The claim stays on the row: after 15 minutes the page shows it as stopped part-way, and nothing sends it by itself.
    if (error) console.error(`[receipts] could not record the withdrawal email for receipt ${receiptId}: ${error.message}`);
    if (status !== "skipped") {
      await logAudit({ actorUserId: null, action: `receipt.withdrawal_notice_${status}`, entityType: "s18a_receipt", entityId: receiptId, details: lastError ? { why: claimed!.why, message: lastError } : { why: claimed!.why } }).catch(() => undefined);
    }
    return status;
  };

  let sending = false;
  try {
    const { data: r, error } = await db
      .from("s18a_receipts")
      .select("details, emailed_at, email_claimed_at, s18a_receipt_donations(donations(paid_at, donation_checkout_details(email)))")
      .eq("id", receiptId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!r) return await finish("failed", "The receipt was not found");
    // Its own email never went and was never started (a start cut off may have gone): the donor was never sent this
    // receipt, so there is nothing to take back by email. Recorded as not needed, never sent (review 05/12/2026).
    if (!r.emailed_at && !r.email_claimed_at) return await finish("skipped", RECEIPT_NEVER_EMAILED);
    const details = r.details as ReceiptDetails & { receipt_reference: string };
    // The donor's email as typed with their most recent gift on the receipt (as the receipt email itself).
    type Link = { donations: { paid_at: string; donation_checkout_details: { email: string } | { email: string }[] | null } | null };
    const gifts = ((r.s18a_receipt_donations ?? []) as unknown as Link[]).map((l) => l.donations).filter((d): d is NonNullable<typeof d> => d !== null);
    gifts.sort((a, b) => new Date(b.paid_at).getTime() - new Date(a.paid_at).getTime());
    const raw = gifts[0]?.donation_checkout_details;
    const to = (Array.isArray(raw) ? raw[0] : raw)?.email;
    if (!to || isErasedAddress(to)) return await finish("skipped", "no email address to send to (none given, or the donor's details were erased)");
    const siteUrl = process.env.SITE_URL;
    if (!siteUrl) return await finish("failed", "SITE_URL is not set, so the email can't link to the donor's account");
    const mail = buildWithdrawalEmail({ details, reference: details.receipt_reference, why: claimed.why, siteUrl, platformName: platformConfig.appName });
    sending = true;
    const outcome = await getEmailTransport().send({ to, ...mail, signal: AbortSignal.timeout(SEND_LIMIT_MS) });
    return await finish(outcome === "sent" ? "sent" : "skipped", outcome === "sent" ? null : EMAIL_SWITCHED_OFF);
  } catch (e) {
    // Only a send cut off on its way may have gone; anything before the send, or a refusal, surely didn't.
    return finish(sending && wasCutOff(e) ? "unknown" : "failed", safeErrorText(e)).catch(() => "failed" as const);
  }
}

/** The notices of these receipts (Admin, s18A receipts, Withdrawn). Empty before the migration. Service role: admins only. */
export async function withdrawalNotices(receiptIds: string[]): Promise<Map<string, WithdrawalNotice>> {
  const out = new Map<string, WithdrawalNotice>();
  if (!receiptIds.length) return out;
  const { data, error } = await createAdminClient().from(TABLE).select("receipt_id, status, claimed_at, sent_at, last_error").in("receipt_id", receiptIds);
  if (isMissingTable(error)) return out;
  if (error) throw new Error(error.message);
  const stale = Date.now() - CLAIM_MINUTES * 60_000;
  for (const r of data ?? []) {
    const status = r.status as NoticeStatus;
    out.set(r.receipt_id as string, {
      receiptId: r.receipt_id as string,
      status,
      sentAt: (r.sent_at as string | null) ?? null,
      lastError: (r.last_error as string | null) ?? null,
      stuck: status === "sending" && r.claimed_at !== null && new Date(r.claimed_at as string).getTime() < stale,
    });
  }
  return out;
}
