import "server-only";
import { cutColumns, cutForGift, savedCut } from "./platform-fee";
import { paymentLines } from "@/lib/fees";
import { decrypt } from "@/lib/crypto";
import { withCarriedId, withCarriedTaxNumber } from "./monthly-id-nudge";
import { confirmPayment } from "./confirm";
import { loadDonatableCharityById } from "./charity";
import { getEmailTransport } from "@/lib/email";
import { getGateway } from "@/lib/gateway";
import { isGatewayDecline, isGatewayNotFound } from "@/lib/gateway/types";
import { logAudit } from "@/lib/audit";
import { platformConfig } from "@/config/platform";
import { createAdminClient } from "@/lib/supabase/admin";
import { runMonthlyCharges, type DueMonthly, type MonthlyDeps, type MonthlyStore, type MonthlySummary } from "./monthly-job";
import { declinedNotice } from "./monthly-declined-retry";
import { markRetryGone, markRetryUnknown, recordFailedEmail } from "@/lib/email/retry";
import { wasCutOff } from "@/lib/email/retry-plan";
import { newCardPendingFor } from "./new-card";
import { DECLINED_REASON } from "./monthly-reasons";
import { AGREED_CHARGE_COLUMNS, chargeFlagPatch, isMissingColumnError, monthlyChargeOf } from "./agreed-card-charge";
import { canIssue18a } from "@/lib/charities";

type DueRow = {
  id: string;
  amount_cents: number;
  contribution_cents: number;
  covers_card_charge: boolean | null;
  /** The card charge agreed when it was set up (07/12/2026); missing before its migration, null for older ones. */
  card_charge_cents?: number | string | null;
  /** Set while today's rates give another card charge than the one agreed (the donor is to be asked again). */
  card_charge_changed_at?: string | null;
  charge_day: number;
  authorization_encrypted: string;
  card_last4: string | null;
  last_paid_period: string | null;
  attempt_period: string | null;
  failed_attempts: number;
  next_charge_at: string;
  first_donation_id: string;
  charities: { id: string; name_en: string } | null;
};

function must<T>(r: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (r.error || r.data === null || r.data === undefined) throw new Error(`Could not ${what}${r.error ? `: ${r.error.message}` : ""}`);
  return r.data as NonNullable<T>;
}

/**
 * Active monthly donations whose card belongs to a payment provider that is no longer the active one cannot be
 * collected (the saved card only works at its own provider). They are listed for a person in Admin, Payments
 * (once a day each) instead of silently never being collected.
 */
export async function holdOtherGateway(db: ReturnType<typeof createAdminClient>, activeName: string, now: Date): Promise<void> {
  const { data: other, error } = await db
    .from("recurring_donations")
    .select("id, gateway")
    .eq("status", "active")
    .neq("gateway", activeName)
    .lte("next_charge_at", now.toISOString())
    .limit(100);
  if (error || !other?.length) return;
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const { data: noted } = await db
    .from("audit_log")
    .select("entity_id")
    .eq("action", "monthly.other_gateway")
    .in("entity_id", other.map((r) => r.id as string))
    .gte("created_at", since);
  const done = new Set((noted ?? []).map((r) => r.entity_id as string));
  for (const r of other) {
    if (done.has(r.id as string)) continue;
    await logAudit({ actorUserId: null, action: "monthly.other_gateway", entityType: "recurring_donation", entityId: r.id as string, details: { gateway: r.gateway, active: activeName } });
  }
}

export function supabaseMonthlyStore(): MonthlyStore {
  const db = createAdminClient();
  // The card charge choice each due monthly donation was listed with (07/12/2026): it is charged with the amount worked
  // out from these, so the claim takes it only if they are still the same. A donor who agreed to a new card charge, or
  // stopped covering it, after it was listed is collected on the next run with the amount as it now stands.
  const listedAs = new Map<string, { covers: boolean; cents: string | null }>();
  return {
    async due(now, limit) {
      const gateway = getGateway();
      const read = (extra: string) =>
        db
          .from("recurring_donations")
          .select(`id, amount_cents, contribution_cents, covers_card_charge, charge_day, authorization_encrypted, card_last4, last_paid_period, attempt_period, failed_attempts, next_charge_at, first_donation_id, charities(id, name_en)${extra}`)
          .eq("status", "active")
          .eq("gateway", gateway.name)
          .not("authorization_encrypted", "is", null)
          .lte("next_charge_at", now.toISOString())
          // Not one a run took in the last ten minutes, and the least recently tried first, so rows that
          // keep waiting (charity paused, card unreadable) cannot crowd out everyone else.
          .or(`last_attempt_at.is.null,last_attempt_at.lt.${new Date(now.getTime() - 10 * 60_000).toISOString()}`)
          .order("last_attempt_at", { ascending: true, nullsFirst: true })
          .order("next_charge_at")
          .limit(limit);
      // The agreed card charge (07/12/2026). Before its migration has run the columns aren't there: read without them,
      // and every monthly donation is collected with today's charge, as before.
      let withAgreed = await read(`, ${AGREED_CHARGE_COLUMNS}`);
      const agreedColumns = !(withAgreed.error && isMissingColumnError(withAgreed.error));
      if (!agreedColumns) withAgreed = await read("");
      const rows = must(withAgreed, "list the monthly donations that are due") as unknown as DueRow[];
      await holdOtherGateway(db, gateway.name, now);
      const out: DueMonthly[] = [];
      const unreadable: { id: string; message: string }[] = [];
      for (const r of rows) {
        const details = await db.from("donation_checkout_details").select("email").eq("donation_id", r.first_donation_id).maybeSingle();
        if (!r.charities || !details.data?.email) {
          unreadable.push({ id: r.id, message: "the donor's email or the charity could not be found" });
          await db.from("recurring_donations").update({ last_attempt_at: now.toISOString() }).eq("id", r.id);
          continue;
        }
        let authorizationCode: string;
        try {
          authorizationCode = decrypt(r.authorization_encrypted);
        } catch {
          unreadable.push({ id: r.id, message: "the stored card could not be read" });
          await db.from("recurring_donations").update({ last_attempt_at: now.toISOString() }).eq("id", r.id);
          continue;
        }
        // The card charge the donor agreed to, the same every month; today's for one set up before it was saved.
        const charge = monthlyChargeOf(r);
        if (agreedColumns) listedAs.set(r.id, { covers: r.covers_card_charge === true, cents: r.card_charge_cents === null || r.card_charge_cents === undefined ? null : String(r.card_charge_cents) });
        if (agreedColumns) {
          // The rates changed since they agreed: still the agreed amount. Setting the flag is left to the hourly card
          // charge check (card-charge-sweep.ts), which emails the donor when it sets it; here it is only cleared once
          // the charge is back to the agreed one.
          const flag = chargeFlagPatch(charge.rateChanged, r.card_charge_changed_at, now, charge.ratesKnown);
          if (flag && flag.card_charge_changed_at === null) {
            const flagged = await db.from("recurring_donations").update(flag).eq("id", r.id);
            if (flagged.error) console.error("[monthly] could not record that the card charge changed", r.id, flagged.error);
          }
        }
        out.push({
          id: r.id,
          charityId: r.charities.id,
          charityName: r.charities.name_en,
          amountCents: Number(r.amount_cents),
          contributionCents: Number(r.contribution_cents),
          cardChargeCents: charge.cents,
          chargeDay: r.charge_day,
          authorizationCode,
          email: details.data.email as string,
          cardLast4: r.card_last4,
          lastPaidPeriod: r.last_paid_period,
          attemptPeriod: r.attempt_period,
          failedAttempts: r.failed_attempts,
          nextChargeAt: new Date(r.next_charge_at),
        });
      }
      return { rows: out, unreadable };
    },

    async claim(id, now) {
      // Only one run at a time takes a donation: ten minutes between claims.
      const cutoff = new Date(now.getTime() - 10 * 60_000).toISOString();
      let claim = db
        .from("recurring_donations")
        .update({ last_attempt_at: now.toISOString() })
        .eq("id", id)
        .eq("status", "active")
        .or(`last_attempt_at.is.null,last_attempt_at.lt.${cutoff}`);
      // Only with the card charge choice it was listed with (the amount was worked out from it): a donor's answer in
      // between leaves it for the next run, which lists it again as it now stands.
      const as = listedAs.get(id);
      if (as) {
        claim = claim.eq("covers_card_charge", as.covers);
        claim = as.cents === null ? claim.is("card_charge_cents", null) : claim.eq("card_charge_cents", as.cents);
      }
      const { data, error } = await claim.select("id");
      if (error) throw new Error(`Could not claim a monthly donation: ${error.message}`);
      return (data ?? []).length > 0;
    },

    async attemptStatus(donationId) {
      const { data, error } = await db.from("donations").select("status, created_at, recurring_id, amount_cents, contribution_cents, processing_charge_cents, total_charged_cents").eq("id", donationId).maybeSingle();
      if (error) throw new Error(`Could not read a collection attempt: ${error.message}`);
      if (!data) return null;
      return {
        status: data.status as string,
        createdAt: new Date(data.created_at as string),
        recurringId: (data.recurring_id as string | null) ?? null,
        saved: {
          amountCents: Number(data.amount_cents),
          contributionCents: Number(data.contribution_cents ?? 0),
          cardChargeCents: Number(data.processing_charge_cents ?? 0),
          totalCents: Number(data.total_charged_cents),
        },
      };
    },

    async dropUnsent(donationId) {
      // Only an attempt still pending, and never one the gateway saw: called only when nothing was sent.
      await db.from("donation_giving_kinds").delete().eq("donation_id", donationId);
      await db.from("donation_checkout_details").delete().eq("donation_id", donationId);
      const { error } = await db.from("donations").delete().eq("id", donationId).eq("status", "pending");
      if (error) throw new Error(`Could not remove an unsent attempt: ${error.message}`);
    },

    async stillActive(id) {
      const { data, error } = await db.from("recurring_donations").select("status, authorization_encrypted").eq("id", id).maybeSingle();
      if (error) throw new Error(`Could not re-check a monthly donation: ${error.message}`);
      return data?.status === "active" && data.authorization_encrypted !== null;
    },

    async createAttempt(r, donationId, totalCents) {
      await createMonthlyGift(r.id, donationId, { amountCents: r.amountCents, contributionCents: r.contributionCents, cardChargeCents: r.cardChargeCents ?? 0, totalCents });
    },

    async newCardPending(id, now) {
      return newCardPendingFor(id, now);
    },

    async reschedule(id, nextChargeAt) {
      const { error } = await db.from("recurring_donations").update({ next_charge_at: nextChargeAt.toISOString() }).eq("id", id).eq("status", "active");
      if (error) throw new Error(`Could not reschedule: ${error.message}`);
    },

    async recordPaid(id, period, nextChargeAt) {
      const { error } = await db
        .from("recurring_donations")
        .update({ last_paid_period: period, attempt_period: null, failed_attempts: 0, next_charge_at: nextChargeAt.toISOString() })
        .eq("id", id)
        .eq("status", "active");
      if (error) throw new Error(`Could not record a collected month: ${error.message}`);
    },

    async failAttempt(donationId) {
      const { error } = await db
        .from("donations")
        .update({ status: "failed", failed_at: new Date().toISOString() })
        .eq("id", donationId)
        .eq("status", "pending");
      if (error) throw new Error(`Could not record a refused attempt: ${error.message}`);
    },

    async recordFailure(id, period, failedAttempts, retryAt) {
      const patch = retryAt
        ? { attempt_period: period, failed_attempts: failedAttempts, next_charge_at: retryAt.toISOString() }
        : { attempt_period: period, failed_attempts: failedAttempts, status: "failed" as const, ended_reason: DECLINED_REASON, authorization_encrypted: null };
      // Never over a month that was paid meanwhile (a new card paid for it): a late failure must not stop the donation.
      const { error } = await db.from("recurring_donations").update(patch).eq("id", id).eq("status", "active").or(`last_paid_period.is.null,last_paid_period.neq.${period}`);
      if (error) throw new Error(`Could not record a failed attempt: ${error.message}`);
    },
  };
}

/**
 * One month's gift of a monthly donation, pending, with the donor's details, consent times and label
 * copied from its first gift. Used by the monthly job and by "Update my card".
 */
export async function createMonthlyGift(recurringId: string, donationId: string, m: { amountCents: number; contributionCents: number; cardChargeCents?: number; totalCents: number }): Promise<{ cutCents: number }> {
  const db = createAdminClient();
  const rec = must(await db.from("recurring_donations").select("donor_id, charity_id, campaign_id, wants_18a, is_anonymous, message, dedication_kind, dedication_name, gateway, first_donation_id, id_number_carry_encrypted, id_number_carry_last4, receipt_identity_carry").eq("id", recurringId).maybeSingle(), "read the monthly donation");
  const first = must(await db.from("donations").select("popia_consent_at, age_confirmed_at, came_from").eq("id", rec.first_donation_id).maybeSingle(), "read the first donation");
  // A month counts towards an s18A receipt only if the charity can issue them now (23/11/2026): a monthly donation set
  // up while it could keeps asking, but a month given while its s18A status is removed never goes on a receipt, so the
  // donor is never told it does. The month after it is approved again asks again.
  const charity = must(await db.from("charities").select("is_s18a, mandate_signed_at").eq("id", rec.charity_id).maybeSingle(), "read the charity");
  const wants18a = Boolean(rec.wants_18a) && canIssue18a({ is_verified: true, ...charity });
  // Givezy's cut on this month's gift, worked out on the day (0 while switched off, or for a founding charity).
  const cutCents = await cutForGift(rec.charity_id, m.amountCents);
  const ins = await db.from("donations").insert({
    id: donationId,
    donor_id: rec.donor_id,
    charity_id: rec.charity_id,
    campaign_id: rec.campaign_id,
    recurring_id: recurringId,
    amount_cents: m.amountCents,
    contribution_cents: m.contributionCents,
    platform_fee_cents: 0,
    fee_vat_cents: 0,
    ...cutColumns(cutCents),
    processing_charge_cents: m.cardChargeCents ?? 0,
    total_charged_cents: m.totalCents,
    status: "pending",
    gateway: rec.gateway,
    gateway_ref: donationId,
    wants_18a: wants18a,
    is_anonymous: rec.is_anonymous,
    message: rec.message,
    // Each month carries the dedication the donor chose when they set it up.
    dedication_kind: rec.dedication_kind,
    dedication_name: rec.dedication_name,
    // Each month counts where the monthly donation was first set up (website, app, a shared link).
    came_from: first.came_from ?? null,
    popia_consent_at: first.popia_consent_at,
    age_confirmed_at: first.age_confirmed_at,
  });
  if (ins.error) throw new Error(`Could not create a collection attempt: ${ins.error.message}`);
  // The donor's details for the s18A receipt and their own record travel with each monthly gift. If
  // copying them fails, the attempt (not yet sent to the gateway) is removed again, so the next run
  // makes it afresh instead of charging a gift with no donor details.
  try {
    const details = withCarriedId(must(await db.from("donation_checkout_details").select("*").eq("donation_id", rec.first_donation_id).maybeSingle(), "read the donor's details"), rec);
    // No income tax number on the first gift: this donation's newest gift that has one passes it on (03/12/2026).
    let source: Record<string, unknown> | null = null;
    if (!details.tax_reference_encrypted && details.receipt_identity && !details.erased_at) {
      const { data, error } = await db
        .from("donations")
        .select("id, donation_checkout_details!inner(donor_type, receipt_identity, tax_reference_encrypted, tax_reference_last4, erased_at)")
        .eq("recurring_id", recurringId)
        .eq("donor_id", rec.donor_id)
        .eq("donation_checkout_details.receipt_identity", details.receipt_identity)
        .not("donation_checkout_details.tax_reference_encrypted", "is", null)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) throw new Error(`Could not read the donor's income tax number: ${error.message}`);
      const d = data?.[0]?.donation_checkout_details as Record<string, unknown> | Record<string, unknown>[] | undefined;
      source = (Array.isArray(d) ? d[0] : d) ?? null;
    }
    const copy = await db.from("donation_checkout_details").insert({ ...withCarriedTaxNumber(details, source), donation_id: donationId });
    if (copy.error) throw new Error(`Could not copy the donor's details: ${copy.error.message}`);
    const kind = await db.from("donation_giving_kinds").select("kind, label").eq("donation_id", rec.first_donation_id).maybeSingle();
    if (kind.data) {
      const k = await db.from("donation_giving_kinds").insert({ donation_id: donationId, kind: kind.data.kind, label: kind.data.label });
      if (k.error) throw new Error(`Could not copy the donor's label: ${k.error.message}`);
    }
  } catch (e) {
    await db.from("donation_giving_kinds").delete().eq("donation_id", donationId);
    await db.from("donation_checkout_details").delete().eq("donation_id", donationId);
    await db.from("donations").delete().eq("id", donationId).eq("status", "pending");
    throw e;
  }
  return { cutCents };
}

/** The real job: Supabase store, the active gateway, the confirmation check and email. */
export async function runMonthlyGiving(now = new Date(), deadline?: number): Promise<MonthlySummary> {
  const gateway = getGateway();
  const deps: MonthlyDeps = {
    deadline,
    store: supabaseMonthlyStore(),
    now,
    async charge({ reference, r, totalCents }) {
      // Checked again right before charging: the charity may have stopped taking donations since this run began.
      const charity = await loadDonatableCharityById(r.charityId);
      if (!charity?.acceptingPayments) return "not_accepting";
      // Givezy's cut as saved with this month's gift when it was set up (0 while the platform fee is off).
      const cutCents = await savedCut(reference);
      await gateway.chargeAuthorization({
        reference,
        authorizationCode: r.authorizationCode,
        email: r.email,
        totalCents,
        lines: paymentLines({ amountCents: r.amountCents, contributionCents: r.contributionCents, cardChargeCents: r.cardChargeCents ?? 0, cutCents }),
        charityAccountRef: charity?.splitAccountRef ?? null,
        feeBearer: platformConfig.fees.gatewayChargePaidBy,
        description: `Monthly donation to ${r.charityName}`,
      });
    },
    async confirm(reference, opts) {
      let closed = false;
      const outcome = await confirmPayment(reference, {
        closeAbandonedBefore: opts?.closeUnpaidBefore,
        includeCollections: true,
        onClosed: () => {
          closed = true;
        },
      });
      return closed ? "closed_unpaid" : outcome;
    },
    isNotFound: isGatewayNotFound,
    // Only an answer that says the card was declined: any other error is never told to the donor as a decline.
    isDeclined: isGatewayDecline,
    async audit(action, recurringId, details) {
      if (action === "monthly.waiting_on_provider") {
        // One row per held try (Admin, Payments), however many runs find it still waiting; the daily email lists it every day.
        const donationId = String(details.donationId);
        const db = createAdminClient();
        const { data, error } = await db.from("audit_log").select("id").eq("action", action).eq("entity_id", donationId).limit(1);
        if (!error && (data ?? []).length) return;
        await logAudit({ actorUserId: null, action, entityType: "donation", entityId: donationId, details: { ...details, recurring: recurringId } });
        return;
      }
      await logAudit({ actorUserId: null, action, entityType: "recurring_donation", entityId: recurringId, details });
    },
    async charityState(charityId) {
      return { accepting: Boolean((await loadDonatableCharityById(charityId))?.acceptingPayments) };
    },
    async notifyFailed(r, info) {
      const m = declinedNotice(r, info, now);
      try {
        // A time limit (review 20/11/2026), so a stuck send cannot use up the daily job's minute; cut off counts as "may have gone".
        await getEmailTransport().send({ to: r.email, ...m, signal: AbortSignal.timeout(8_000) });
      } catch (e) {
        // A send cut off or a dropped connection may have gone (13/11/2026): never sent again by itself, flagged for a
        // person instead. A refusal (sure not to have gone) is tried again by the daily job (an hour later, then a
        // day, then three days), as the donation is then.
        if (wasCutOff(e)) await markRetryUnknown("monthly_declined", r.id, e, now);
        else {
          const payload = { totalCents: info.totalCents, final: info.final, failedAt: now.toISOString(), failedAttempts: info.failedAttempts };
          await recordFailedEmail("monthly_declined", r.id, { payload, error: e });
        }
        throw e;
      }
      // This notice says it now: an older one still waiting to be tried again would be a second "card declined".
      await markRetryGone("monthly_declined", r.id, now);
    },
  };
  return runMonthlyCharges(deps);
}

