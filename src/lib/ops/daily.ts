import "server-only";
import { clearExpiredEmails, clearStaleClaims } from "@/lib/charity-requests-notify";
import { logAudit } from "@/lib/audit";
import { hitRateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { confirmPayment } from "@/lib/donations/confirm";
import { deliverDonorConfirmation } from "@/lib/donations/notify";
import { retryDeclinedNotice } from "@/lib/donations/monthly-declined-retry";
import { retryReceiptEmail } from "@/lib/receipts/email-retry";
import { auditRetry, recordFailedConfirmations, runEmailRetries, supabaseRetryStore, type RetryHandler, type RetrySummary } from "@/lib/email/retry";
import { emailIsOn, RETRY_DELAYS_HOURS, retryDigestLines, type RetryKind } from "@/lib/email/retry-plan";
import { heldLabel } from "./held";
import { retryReversalNotices } from "@/lib/donations/reversal-notice";
import { changesOutsideWebsite, outsideWebsiteLines, WEBSITE_SAVE_WINDOW_MS, type AuditRow } from "@/lib/charity/profile-changes";
import { formatRand } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { reconcileWithProvider, RECONCILE_DAYS, type Reconciliation } from "./reconcile";

/**
 * The daily safety net, run after the monthly collection. It never charges anyone and never decides a
 * payment by itself: it asks the payment provider about payments still pending, resends confirmation emails
 * that failed, and lists what needs a person.
 */

import type { MonthlySummary } from "@/lib/donations/monthly-job";
import type { PayoutSyncSummary } from "@/lib/donations/payouts";

/**
 * Collect the monthly donations that are due, run after run, until none are left or the time budget is
 * used. One run handles 50, and a charity can have far more due on the same day. Safe to repeat and to be cut
 * off: a donation is claimed before it is tried, so it is never charged twice, and what is left is picked up by
 * the next call (tomorrow's job, or the hourly one once the host allows it).
 */
export async function collectMonthlyWithin(run: (deadline: number) => Promise<MonthlySummary>, budgetMs: number, now: () => number = Date.now): Promise<MonthlySummary & { runs: number }> {
  const total: MonthlySummary & { runs: number } = { considered: 0, paid: 0, failed: 0, stopped: 0, waiting: [], alreadyPaid: 0, review: [], unconfirmed: [], waitingOnProvider: [], errors: [], runs: 0 };
  const started = now();
  // Each run stops starting new donations at the deadline it is given, so a run can't go past the budget by much.
  while (total.runs === 0 || now() - started < budgetMs - 5_000) {
    const s = await run(started + budgetMs);
    total.runs += 1;
    if (s.cutOff) total.cutOff = true;
    total.considered += s.considered;
    total.paid += s.paid;
    total.failed += s.failed;
    total.stopped += s.stopped;
    total.alreadyPaid += s.alreadyPaid;
    total.waiting.push(...s.waiting);
    total.review.push(...s.review);
    total.unconfirmed!.push(...(s.unconfirmed ?? []));
    total.waitingOnProvider!.push(...(s.waitingOnProvider ?? []));
    total.errors.push(...s.errors);
    // Stop when a run found nothing due, did nothing useful (rows that only error or wait would come back every run), or ran out of time.
    const progress = s.paid + s.failed + s.stopped + s.alreadyPaid + s.review.length;
    if (s.considered === 0 || progress === 0 || s.cutOff) break;
    if (total.runs >= 20) break;
  }
  return total;
}

export type DailyChecks = {
  /** The checks ran out of time and stopped early: the rest is done tomorrow. */
  incomplete: boolean;
  /** New cards that were paid but not yet kept, finished by this run. */
  cardUpdatesFinished: number;
  pending: { checked: number; paid: number; failed: number; still: number; errors: number };
  /** Pending for more than 3 days: the provider still has no answer. */
  stuckPending: number;
  /** Checkouts the donor left unpaid (the provider says abandoned or never received), closed as failed after 48 hours. */
  abandonedClosed?: number;
  /** The older once-a-day resend of confirmations, used only until the email_retries table is there. */
  confirmations: { resent: number; failedAgain: number };
  /** Important emails tried again (gift confirmations, s18A receipts, declined-card notices). */
  emailRetries?: Pick<RetrySummary, "resent" | "skipped" | "gone" | "failedAgain" | "gaveUp" | "expired" | "unknown"> & { broken?: boolean };
  /** Payment messages from the provider not handled after an hour. */
  unhandledEvents: number;
  /** Held items from the last day, by what they are. */
  held: Record<string, number>;
  /**
   * Privacy requests (correct, delete, stop using) still open, and when the oldest came in (13/11/2026: until then
   * nobody was told about a new one). A person must answer each; POPIA sets time limits.
   */
  privacyRequests?: { open: number; oldestAt: string | null };
  /** "Request a charity" (15/11/2026): asks in the last day, and charities still asked for and not yet handled. */
  charityRequests?: { lastDay: number; waiting: number };
  /**
   * Changes to an approved charity's public profile in the last day that no website save accounts for (made straight
   * through the database, 23/11/2026): one plain line per charity, for the reviewer. Charity names only, never donors.
   */
  profileChangesOutsideWebsite?: string[];
  /**
   * Our paid gifts compared with the payment provider's own list of successful payments (payment check, 10/12/2026).
   * `failed` when the list couldn't be read today; left out when the provider can't list its payments yet.
   */
  reconciliation?: Reconciliation | { failed: true };
  /**
   * Issued s18A receipts that no longer match their gifts (a gift refunded or charged back and the receipt not
   * withdrawn), found more than an hour after the change (data audit 10/12/2026). A count only.
   */
  receiptsOutOfStep?: number;
  /** Our own crash reports (10/12/2026): kinds of error seen in the last day, and how many of them were new. */
  errors?: { seen: number; fresh: number; full?: boolean };
};

const HOUR = 3_600_000;
/**
 * A checkout the provider says was abandoned (or never received) is closed as failed once it is this old: well past
 * the time a donor takes to pay, and before the "pending more than 3 days" alert, which then only shows payments the
 * provider is really still working on. A closed checkout can still become paid if the provider says so later.
 */
export const ABANDONED_AFTER_HOURS = 48;
/** Gifts closed as failed in the last week that each daily run asks the provider about again. */
export const RECHECK_FAILED_PER_RUN = 50;

/** What the email retries, run on their own first (see runImportantEmailRetries), hand to the checks. */
export type RetriesDone = Pick<DailyChecks, "confirmations" | "emailRetries"> & { incomplete: boolean };

const emptyChecks = (): DailyChecks => ({ incomplete: false, cardUpdatesFinished: 0, pending: { checked: 0, paid: 0, failed: 0, still: 0, errors: 0 }, stuckPending: 0, abandonedClosed: 0, confirmations: { resent: 0, failedAgain: 0 }, unhandledEvents: 0, held: {} });

/**
 * The important emails that failed (owed confirmations, s18A receipts, declined-card notices), tried again on their
 * own, at the very start of the daily job: a long collection day can then never leave them for tomorrow
 * (review 12/11/2026). The checks are then told it is done (runDailyChecks' `retries`).
 */
export async function runImportantEmailRetries(now = new Date(), deadline = Infinity): Promise<RetriesDone> {
  const out = emptyChecks();
  await retryImportantEmails(createAdminClient(), now, deadline, out);
  return { incomplete: out.incomplete, confirmations: out.confirmations, emailRetries: out.emailRetries };
}

export async function runDailyChecks(now = new Date(), deadline = Infinity, opts: { retries?: RetriesDone; lookBackMs?: number } = {}): Promise<DailyChecks> {
  const db = createAdminClient();
  // "The last day" for the counts since the last run: longer when the run before was skipped for the weekly pause
  // (dailyLookBackMs in ops/rest-window.ts, 06/12/2026), so Sunday's email also covers what Saturday's would have.
  const lookBack = opts.lookBackMs ?? 24 * HOUR;
  const out: DailyChecks = emptyChecks();
  if (opts.retries) {
    out.confirmations = opts.retries.confirmations;
    if (opts.retries.emailRetries) out.emailRetries = opts.retries.emailRetries;
    if (opts.retries.incomplete) out.incomplete = true;
  }
  const closeAbandonedBefore = new Date(now.getTime() - ABANDONED_AFTER_HOURS * HOUR);
  const check = async (ref: string) => {
    // Counted only when the check itself closed an abandoned or never-received checkout, never for a decline.
    const o = await confirmPayment(ref, { closeAbandonedBefore, onClosed: () => (out.abandonedClosed = (out.abandonedClosed ?? 0) + 1) });
    if (o === "paid") out.pending.paid += 1;
    else if (o === "failed") out.pending.failed += 1;
    else out.pending.still += 1;
    return o;
  };

  // 1. Once-off payments still pending (older than 30 minutes, the last week): ask the provider. Monthly
  // collections are the monthly job's own; gifts a charity recorded itself are never pending.
  const { data: pending, error: pErr } = await db
    .from("donations")
    .select("gateway_ref, created_at")
    .eq("status", "pending")
    // Every kind, the first payment of a monthly donation and a new card too: if the provider's message never
    // arrived, this is what settles them. (confirmPayment is safe to repeat.)
    .neq("gateway", "recorded")
    .lt("created_at", new Date(now.getTime() - 0.5 * HOUR).toISOString())
    .gte("created_at", new Date(now.getTime() - 7 * 24 * HOUR).toISOString())
    // Newest first: every payment is checked in its first days, and a week of abandoned checkouts (still
    // "pending" at the provider) can never crowd a real, recent payment out of the 100.
    .order("created_at", { ascending: false })
    .limit(100);
  if (pErr) throw new Error(`Could not list pending payments: ${pErr.message}`);
  for (const p of pending ?? []) {
    if (Date.now() > deadline) {
      out.incomplete = true;
      break;
    }
    out.pending.checked += 1;
    try {
      await check(p.gateway_ref as string);
    } catch {
      // The provider couldn't be reached, or never heard of a recent one (the donor closed the page before paying).
      out.pending.errors += 1;
    }
  }
  // 2. Important emails that failed (owed confirmations, receipts, declined-card notices): right after the recent
  // payments, before the older checkouts, so a long collection day never leaves them for tomorrow (review 12/11/2026).
  if (!opts.retries) await retryImportantEmails(db, now, deadline, out);

  // 1a. Older checkouts (a week to 30 days, the rest of the "pending more than 3 days" window), oldest first: the
  // ones the provider says were abandoned or never received are closed, so they stop lighting that alert.
  const { data: older, error: oErr } = await db
    .from("donations")
    .select("gateway_ref")
    .eq("status", "pending")
    .neq("gateway", "recorded")
    .lt("created_at", new Date(now.getTime() - 7 * 24 * HOUR).toISOString())
    .gte("created_at", new Date(now.getTime() - 30 * 24 * HOUR).toISOString())
    .order("created_at", { ascending: true })
    .limit(50);
  if (oErr) throw new Error(`Could not list older pending payments: ${oErr.message}`);
  for (const p of older ?? []) {
    if (Date.now() > deadline) {
      out.incomplete = true;
      break;
    }
    out.pending.checked += 1;
    try {
      await check(p.gateway_ref as string);
    } catch {
      out.pending.errors += 1;
    }
  }
  // 1c. Gifts closed as failed in the last 7 days: ask the provider once more, newest first and at most 50 a run. A
  // gift can be closed as failed (an abandoned checkout, a try the provider seemed not to have received) and then
  // paid after all; confirmPayment turns failed into paid when the provider says so and changes nothing otherwise.
  const { data: closedFailed, error: fErr } = await db
    .from("donations")
    .select("gateway_ref")
    .eq("status", "failed")
    .neq("gateway", "recorded")
    .gte("failed_at", new Date(now.getTime() - 7 * 24 * HOUR).toISOString())
    .order("failed_at", { ascending: false })
    .limit(RECHECK_FAILED_PER_RUN);
  if (fErr) throw new Error(`Could not list recently failed payments: ${fErr.message}`);
  for (const f of closedFailed ?? []) {
    if (Date.now() > deadline) {
      out.incomplete = true;
      break;
    }
    try {
      if ((await confirmPayment(f.gateway_ref as string)) === "paid") out.pending.paid += 1;
    } catch {
      out.pending.errors += 1;
    }
  }
  const { count: stuck } = await db
    .from("donations")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending")
    .neq("gateway", "recorded")
    .lt("created_at", new Date(now.getTime() - 3 * 24 * HOUR).toISOString())
    .gte("created_at", new Date(now.getTime() - 30 * 24 * HOUR).toISOString());
  out.stuckPending = stuck ?? 0;

  // 1b. A new card that was paid but not kept yet (the call that saved the payment stopped part-way): finishing it
  // is what lets the monthly job go back to collecting, and sends the donor the confirmation they did not get.
  const { data: unsaved } = await db
    .from("monthly_card_updates")
    .select("donations!inner(gateway_ref, status)")
    .is("finished_at", null)
    .eq("donations.status", "paid")
    .limit(50);
  for (const u of unsaved ?? []) {
    if (Date.now() > deadline) {
      out.incomplete = true;
      break;
    }
    const gift = u.donations as unknown as { gateway_ref: string } | { gateway_ref: string }[];
    const ref = (Array.isArray(gift) ? gift[0] : gift)?.gateway_ref;
    if (!ref) continue;
    try {
      await confirmPayment(ref);
      out.cardUpdatesFinished += 1;
    } catch {
      out.pending.errors += 1;
    }
  }

  // 3. Provider messages not handled after an hour.
  const { count: events } = await db
    .from("gateway_events")
    .select("id", { count: "exact", head: true })
    .is("processed_at", null)
    .lt("received_at", new Date(now.getTime() - HOUR).toISOString());
  out.unhandledEvents = events ?? 0;

  // 4. Held items from the last day (the same list as Admin, Payments).
  const { data: held } = await db
    .from("audit_log")
    .select("action")
    .in("action", Object.keys(heldLabel))
    .gte("created_at", new Date(now.getTime() - lookBack).toISOString())
    .limit(500);
  for (const h of held ?? []) out.held[h.action as string] = (out.held[h.action as string] ?? 0) + 1;

  // 5. Privacy requests waiting for a person. Counts and a date only: never who asked or what about.
  const { data: oldest, count: openRequests, error: requestsError } = await db
    .from("data_requests")
    .select("created_at", { count: "exact" })
    .eq("status", "open")
    .order("created_at", { ascending: true })
    .limit(1);
  if (requestsError) console.error("[daily] could not count open privacy requests", requestsError.message);
  else out.privacyRequests = { open: openRequests ?? 0, oldestAt: (oldest?.[0]?.created_at as string | undefined) ?? null };

  // 6. "Request a charity" (15/11/2026): counts only. Skipped quietly until that migration has run. An address whose
  // "it joined" email was claimed but never finished is deleted here too, never kept, and so is an email that waited
  // a month for a charity that hasn't joined.
  await Promise.all([clearStaleClaims(now), clearExpiredEmails(now)]);
  const [lastDay, waiting] = await Promise.all([
    db.from("charity_requests").select("id", { count: "exact", head: true }).gte("created_at", new Date(now.getTime() - lookBack).toISOString()),
    db.from("charity_requests").select("id", { count: "exact", head: true }).eq("status", "new"),
  ]);
  const missing = (code: string | undefined) => code === "PGRST205" || code === "42P01";
  if (lastDay.error || waiting.error) {
    const e = lastDay.error ?? waiting.error;
    if (!missing(e?.code)) console.error("[daily] could not count charity requests", e?.message);
  } else out.charityRequests = { lastDay: lastDay.count ?? 0, waiting: waiting.count ?? 0 };

  // 7. Public profile changes made outside the website (security review 23/11/2026): the database records each one
  // (charity.profile_changed); the website's own saves carry the same fingerprints, so only the others are listed.
  try {
    out.profileChangesOutsideWebsite = await profileChangesOutsideWebsite(db, now, lookBack);
  } catch (e) {
    console.error("[daily] could not check profile changes made outside the website", e instanceof Error ? e.message : e);
  }

  // 8. Givy's draft thank-yous past their few hours (review 24/11/2026): deleted. Never stops the checks.
  await tidyExpiredDrafts(db, now);

  // 9. Our paid gifts against the payment provider's own list (payment check, 10/12/2026). Reads and reports only.
  if (Date.now() > deadline) out.incomplete = true;
  else {
    try {
      const r = await reconcileWithProvider(now, deadline);
      if (!("notChecked" in r)) out.reconciliation = r;
    } catch (e) {
      console.error("[daily] could not compare with the payment provider's list", e instanceof Error ? e.message : e);
      out.reconciliation = { failed: true };
    }
  }

  // 10. Issued s18A receipts that no longer match their gifts (data audit 10/12/2026). Reads and reports only.
  if (Date.now() > deadline) out.incomplete = true;
  else try {
    const { data, error } = await db.rpc("receipts_out_of_step");
    if (error) throw new Error(error.message);
    out.receiptsOutOfStep = Number(data ?? 0);
  } catch (e) {
    console.error("[daily] could not check s18A receipts against their gifts", e instanceof Error ? e.message : e);
  }

  // 11. Our own crash reports (10/12/2026): what broke in the last day, and kinds not seen for 90 days removed.
  try {
    const since = new Date(now.getTime() - 24 * HOUR).toISOString();
    const old = await db.from("error_reports").delete().lt("last_seen_at", new Date(now.getTime() - 90 * 24 * HOUR).toISOString());
    const [seen, fresh, server, outside] = await Promise.all([
      db.from("error_reports").select("id", { count: "exact", head: true }).gte("last_seen_at", since),
      db.from("error_reports").select("id", { count: "exact", head: true }).gte("first_seen_at", since),
      db.from("error_reports").select("id", { count: "exact", head: true }).eq("source", "server"),
      db.from("error_reports").select("id", { count: "exact", head: true }).neq("source", "server"),
    ]);
    const failed = old.error ?? seen.error ?? fresh.error ?? server.error ?? outside.error;
    if (failed) throw new Error(failed.message);
    // The caps in record_error_report: 2 000 kinds from the server, 500 from browsers and the app.
    const full = (server.count ?? 0) >= 2000 || (outside.count ?? 0) >= 500;
    out.errors = { seen: seen.count ?? 0, fresh: fresh.count ?? 0, ...(full ? { full } : {}) };
  } catch (e) {
    console.error("[daily] could not read the error reports", e instanceof Error ? e.message : e);
  }
  return out;
}

/**
 * Deletes every expired Givy draft (assistant_drafts), whoever kept it, with the service role. Skipped quietly before
 * the table's migration has run; any other problem is logged and never stops the daily checks.
 */
export async function tidyExpiredDrafts(db: ReturnType<typeof createAdminClient>, now: Date): Promise<void> {
  try {
    const { error } = await db.from("assistant_drafts").delete().lt("expires_at", now.toISOString());
    if (error && error.code !== "PGRST205" && error.code !== "42P01") console.error("[daily] could not tidy expired Givy drafts", error.message);
  } catch (e) {
    console.error("[daily] could not tidy expired Givy drafts", e instanceof Error ? e.message : e);
  }
}

/** The last day's profile changes no website save accounts for, as lines for the daily email. */
async function profileChangesOutsideWebsite(db: ReturnType<typeof createAdminClient>, now: Date, lookBack = 24 * HOUR): Promise<string[]> {
  const since = new Date(now.getTime() - lookBack).toISOString();
  const cols = "actor_user_id, entity_id, created_at, details";
  const [changes, saves] = await Promise.all([
    db.from("audit_log").select(cols).eq("action", "charity.profile_changed").gte("created_at", since).order("created_at").limit(500),
    db
      .from("audit_log")
      .select(cols)
      .in("action", ["charity.profile_updated", "charity.logo_changed", "charity.cover_changed"])
      .gte("created_at", since)
      .lte("created_at", new Date(now.getTime() + WEBSITE_SAVE_WINDOW_MS).toISOString())
      .order("created_at")
      .limit(2000),
  ]);
  if (changes.error) throw changes.error;
  if (saves.error) throw saves.error;
  return outsideWebsiteLines(changesOutsideWebsite((changes.data ?? []) as AuditRow[], (saves.data ?? []) as AuditRow[]));
}

/** Each kind's sender for a try again. */
const retryHandlers: Record<RetryKind, RetryHandler> = {
  donation_confirmation: (row, signal) => deliverDonorConfirmation(row.refId, { signal }),
  s18a_receipt: (row, signal) => retryReceiptEmail(row.refId, signal),
  monthly_declined: (row, signal) => retryDeclinedNotice(row.refId, row.payload, signal),
};

/** Confirmations noted as failed in the audit log in the last week and not resent: added to the list to try again. */
async function queueAuditOnlyFailures(db: ReturnType<typeof createAdminClient>, since: string) {
  const { data: failedMail } = await db.from("audit_log").select("entity_id").eq("action", "donation.confirmation_email_failed").gte("created_at", since).limit(200);
  const { data: resentMail } = await db.from("audit_log").select("entity_id").eq("action", "donation.confirmation_email_resent").gte("created_at", since).limit(1000);
  const done = new Set((resentMail ?? []).map((r) => r.entity_id as string));
  const ids = [...new Set((failedMail ?? []).map((r) => r.entity_id as string))].filter((id) => id && !done.has(id));
  // One write, and an existing row is kept as it is, so this never resets a row's tries.
  await recordFailedConfirmations(ids);
}

/** Step 2 of the daily checks: important emails that failed, tried again (rules in @/lib/email/retry-plan). */
async function retryImportantEmails(db: ReturnType<typeof createAdminClient>, now: Date, deadline: number, out: DailyChecks): Promise<void> {
  // Important emails that failed: tried again an hour later (the next run), then a day, then three days, then
  // Givezy is told once. Nothing at all while email is off: a "sent" must mean a real email left.
  if (emailIsOn()) {
    const since = new Date(now.getTime() - 7 * 24 * HOUR).toISOString();
    // Its own catch: a problem with the list to try again never stops the checks below or the daily email.
    try {
      const retries = await runEmailRetries({ store: supabaseRetryStore(db), handlers: retryHandlers, now, deadline, audit: auditRetry });
      if (retries.notSetUp) await resendConfirmationsOldWay(db, since, deadline, out);
      else {
        if (retries.incomplete) out.incomplete = true;
        out.emailRetries = {
          resent: retries.resent,
          skipped: retries.skipped,
          gone: retries.gone,
          failedAgain: retries.failedAgain,
          gaveUp: retries.gaveUp,
          expired: retries.expired,
          unknown: retries.unknown,
        };
        // Confirmations that failed before the table existed (only in the audit log): put them on the list once,
        // in one write. Skipped on a run that is out of time: tomorrow's run does it.
        if (!retries.incomplete && Date.now() < deadline) await queueAuditOnlyFailures(db, since);
      }
    } catch (e) {
      console.error("[daily] trying failed emails again did not run", e);
      out.emailRetries = { resent: 0, skipped: 0, gone: 0, failedAgain: 0, gaveUp: 0, expired: 0, unknown: 0, broken: true };
    }
    // Refund and chargeback emails to donors that surely didn't go (10/12/2026): tried again each day for a week. A
    // failure again is in the audit log, so it shows on Admin, Payments and in this email. Never throws.
    if (Date.now() < deadline) await retryReversalNotices(deadline);
  }
}

/**
 * Before the email_retries table exists: confirmations that failed in the last week and haven't gone since are
 * tried once a day, as before. Only a real send counts as resent.
 */
async function resendConfirmationsOldWay(db: ReturnType<typeof createAdminClient>, since: string, deadline: number, out: DailyChecks) {
  const { data: failedMail } = await db.from("audit_log").select("entity_id").eq("action", "donation.confirmation_email_failed").gte("created_at", since).limit(200);
  const { data: resentMail } = await db.from("audit_log").select("entity_id").eq("action", "donation.confirmation_email_resent").gte("created_at", since).limit(1000);
  const done = new Set((resentMail ?? []).map((r) => r.entity_id as string));
  const waiting = [...new Set((failedMail ?? []).map((r) => r.entity_id as string))].filter((id) => id && !done.has(id));
  for (const id of waiting) {
    if (Date.now() > deadline) {
      out.incomplete = true;
      break;
    }
    // Claimed first: the scheduler can call this job twice at once, and the donor must get one email, not two.
    // If two runs claim together, neither sends; tomorrow's run tries again.
    if (await hitRateLimit("confirmation-resend", [`donation:${id}`], 1, 20 * 60)) continue;
    try {
      // Refunded or charged back since: no "thank you for your donation" ("gone").
      const result = await deliverDonorConfirmation(id, { signal: AbortSignal.timeout(8_000) });
      if (result === "sent") {
        out.confirmations.resent += 1;
        await logAudit({ actorUserId: null, action: "donation.confirmation_email_resent", entityType: "donation", entityId: id });
      }
    } catch {
      out.confirmations.failedAgain += 1;
    }
  }
}

/** What the monthly and payouts runs reported that needs a person. */
export type JobProblems = {
  monthlyCutOff?: boolean;
  monthlyErrors: number;
  monthlyReview: number;
  monthlyStopped: number;
  /** Monthly donations held: a try still pending at the payment provider after 48 hours (listed every day until settled). */
  monthlyWaitingOnProvider?: { totalCents: number; charityName: string }[];
  payoutsFailed: boolean;
  monthlyFailed: boolean;
  /**
   * Charities' unfinished emails to donors (thank-yous and news emails) carried on by the job (21/11/2026): how many
   * were left for a person today because the email service kept refusing them, and whether the step itself failed.
   */
  sendsLeftForPerson?: number;
  sendsFailed?: boolean;
};

/**
 * The deposit report's own short email, sent after the day's main email (the payouts run last, in a time budget).
 * None when it ran in full. `started` false: there was no time left to start it at all.
 */
export function payoutsAlertLines(p: PayoutSyncSummary | null, opts: { started: boolean } = { started: true }): string[] {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  if (!opts.started) return ["The deposit report had no time left to run today. Nothing is lost: it carries on at the next daily run."];
  if (p === null) return ["The deposit report could not be updated today (see the job log). It tries again at the next daily run."];
  const lines: string[] = [];
  if (p.outOfTime) {
    lines.push(
      `The deposit report ran out of time today${p.notReached ? ` with ${n(p.notReached, "charity", "charities")} not reached` : ""}. What was read in full is kept; the rest is read at the next daily run.`,
    );
  }
  if (p.failed.length) lines.push(`The deposit report could not be read for ${n(p.failed.length, "charity", "charities")} today (see the job log). It tries again at the next daily run.`);
  return lines;
}

/**
 * Charities' unfinished emails to donors carried on by the job: their own short email, sent after the day's main email
 * and the check-in (21/11/2026: carrying them on runs after both, so it can never hold them up). None when all is well.
 */
export function sendsAlertLines(jobs: Pick<JobProblems, "sendsFailed" | "sendsLeftForPerson">): string[] {
  const lines: string[] = [];
  if (jobs.sendsFailed) lines.push("Charities' unfinished emails to donors could not carry on today (see the job log). Nobody was emailed twice. It tries again at the next daily run.");
  if (jobs.sendsLeftForPerson) {
    const k = jobs.sendsLeftForPerson;
    const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
    // The same rule as src/lib/charity/carry-on-sends (GIVE_UP_AFTER, LEFT_FOR_PERSON), kept here without its imports.
    lines.push(
      `${n(k, "email", "emails")} from a charity to its donors (a thank-you or a news email) stopped carrying on by ${k === 1 ? "itself" : "themselves"}: the email service refused ${k === 1 ? "it" : "them"} ${RETRY_DELAYS_HOURS.length} days in a row. Nobody was emailed twice. Each is in the audit log as charity.send_left_for_person; once email works, press Send the rest on the charity's page or ask the charity to.`,
    );
  }
  return lines;
}

/**
 * Keying email fingerprints (24/11/2026), only while FINGERPRINT_CONVERT=yes: a line when it failed, didn't start, ran
 * out of time or left rows at the plain hash, so nobody drops the old default or forgets the switch while rows are
 * left. `result`: null when it failed, undefined when there was no time to start it, else what it did.
 */
export function fingerprintsAlertLines(result: { converted: number; left: number | null; cutOff: boolean } | null | undefined): string[] {
  const safe = "Opt-outs are still honoured meanwhile: both kinds of fingerprint are looked up.";
  if (result === null) return [`Keying email fingerprints failed today (see the job log). ${safe} It tries again at the next daily run.`];
  if (result === undefined) return [`Keying email fingerprints had no time to start today. ${safe} It tries again at the next daily run.`];
  if (result.cutOff) return [`Keying email fingerprints ran out of time today (${result.converted} keyed). Some are still at the plain hash. ${safe} The rest are keyed on the next runs.`];
  if (result.left) return [`${result.left} email ${result.left === 1 ? "fingerprint is" : "fingerprints are"} still at the plain hash after today's run. ${safe} The next runs try again; if the number doesn't go down, see the job log.`];
  return [];
}

const PROBLEM_WORDS: Record<"missing here" | "different amount" | "missing there" | "different split", string> = {
  "different split": "the payment provider shows a different share for the charity",
  "missing here": "the payment provider took it, but it isn't a paid gift on Givezy",
  "different amount": "a different amount",
  "missing there": "paid on Givezy, but the payment provider doesn't list it as taken",
};

/** An amount in another currency, from whole cents (no floating point): 1234 is "12.34". */
const foreignAmount = (cents: number) => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

/** The comparison with the payment provider, in the daily email: nothing when all matched. */
export function reconcileLines(r: DailyChecks["reconciliation"]): string[] {
  if (!r) return [];
  if ("failed" in r) return ["We couldn't compare today's paid gifts with the payment provider's list. Nothing was changed. It tries again at the next daily run."];
  if ("notChecked" in r || !r.differences.length) return [];
  const shown = r.differences.slice(0, 10).map((d) => {
    const amounts = d.problem === "different split" ? ` (Givezy expected ${formatRand(d.ourCents ?? 0)} for the charity, payment provider says ${formatRand(d.theirCents ?? 0)})`
      : d.problem === "different amount" ? ` (Givezy ${formatRand(d.ourCents ?? 0)}, payment provider ${d.theirCurrency ? `${foreignAmount(d.theirCents ?? 0)} ${d.theirCurrency}` : formatRand(d.theirCents ?? 0)})` : d.theirCents !== null ? ` (${formatRand(d.theirCents)})` : d.ourCents !== null ? ` (${formatRand(d.ourCents)})` : "";
    return `- ${d.reference}: ${PROBLEM_WORDS[d.problem]}${amounts}`;
  });
  const more = r.differences.length > 10 ? [`- and ${r.differences.length - 10} more`] : [];
  const n = r.differences.length;
  return [
    `Comparing the last ${RECONCILE_DAYS} days with the payment provider's list: ${n} ${n === 1 ? "payment doesn't" : "payments don't"} match. Nothing was changed. Check each in Admin, Payments and in the payment provider's dashboard:`,
    ...shown,
    ...more,
  ];
}

/** The lines of the daily email, or none when nothing needs a person. Plain words, one thing per line. */
export function dailyDigest(c: DailyChecks, jobs: JobProblems): string[] {
  const lines: string[] = [];
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  if (jobs.monthlyFailed) lines.push("The monthly collection did not run today. Nothing was charged by it. It runs again within the hour, and at the next daily run.");
  if (jobs.monthlyCutOff) lines.push("The monthly collection ran out of time and stopped early. Nothing was charged twice. The rest is collected on the next runs.");
  if (c.incomplete) lines.push("The daily checks ran out of time and stopped early. The rest is checked at the next daily run.");
  if (jobs.monthlyErrors) lines.push(`Monthly collection: ${n(jobs.monthlyErrors, "monthly donation", "monthly donations")} could not be handled (see the job log).`);
  if (jobs.monthlyReview) lines.push(`Monthly collection: ${n(jobs.monthlyReview, "payment", "payments")} came back with a different amount and wait for a person.`);
  for (const w of jobs.monthlyWaitingOnProvider ?? []) {
    lines.push(`Monthly collection: still waiting for the payment provider about ${formatRand(w.totalCents)} for ${w.charityName}. Nothing more will be charged until it's settled.`);
  }
  if (jobs.monthlyStopped) lines.push(`${n(jobs.monthlyStopped, "monthly donation", "monthly donations")} stopped after three declined tries. The donors were emailed a link to put in a new card.`);
  if (jobs.payoutsFailed) lines.push("The deposit report could not be updated today. It tries again at the next daily run.");
  lines.push(...sendsAlertLines(jobs));
  if (c.stuckPending) lines.push(`${n(c.stuckPending, "payment has", "payments have")} been pending for more than 3 days.`);
  if (c.privacyRequests?.open) {
    const since = c.privacyRequests.oldestAt ? ` (the oldest from ${formatDate(c.privacyRequests.oldestAt)})` : "";
    lines.push(`${n(c.privacyRequests.open, "privacy request is", "privacy requests are")} waiting for an answer${since}. See Admin, Privacy requests.`);
  }
  if (c.charityRequests?.lastDay) {
    lines.push(`${n(c.charityRequests.lastDay, "donor asked", "donors asked")} for a charity that isn't on Givezy yet. ${n(c.charityRequests.waiting, "request waits", "requests wait")} for a look in Admin: Overview, then Charity requests.`);
  }
  lines.push(...(c.profileChangesOutsideWebsite ?? []));
  lines.push(...reconcileLines(c.reconciliation));
  if (c.errors?.seen) {
    const { seen, fresh } = c.errors;
    lines.push(
      `Errors: ${seen} ${seen === 1 ? "kind" : "kinds"} of error in the last day${fresh ? `, ${fresh} of them new` : ""}. See which and how often in Admin, Errors.`,
    );
  }
  if (c.errors?.full) {
    lines.push("The error list is full, so new kinds of error aren't being kept. Known ones are still counted. Check Admin, Errors for junk sent from outside; kinds not seen for 90 days are removed.");
  }
  if (c.receiptsOutOfStep) {
    const k = c.receiptsOutOfStep;
    lines.push(
      `${k} issued s18A ${k === 1 ? "receipt still shows" : "receipts still show"} a gift that was refunded or charged back since. Nothing was changed. Withdraw ${k === 1 ? "it" : "them"} in Admin, s18A receipts, then issue the corrected ${k === 1 ? "receipt" : "receipts"} there.`,
    );
  }
  if (c.unhandledEvents) lines.push(`${n(c.unhandledEvents, "message from the payment provider was", "messages from the payment provider were")} not handled within an hour.`);
  if (c.emailRetries) lines.push(...retryDigestLines(c.emailRetries));
  if (c.confirmations.failedAgain) lines.push(`${n(c.confirmations.failedAgain, "confirmation email", "confirmation emails")} to donors still could not be sent.`);
  for (const [action, count] of Object.entries(c.held)) {
    // Listed above, one line each with the amount and charity, every day until settled.
    if (action === "monthly.waiting_on_provider") continue;
    lines.push(`${heldLabel[action] ?? action}: ${count}`);
  }
  return lines;
}
