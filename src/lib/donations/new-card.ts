import "server-only";
import { savedCut } from "./platform-fee";
import { paymentLines } from "@/lib/fees";
import { encrypt, signLink } from "@/lib/crypto";
import { logAudit } from "@/lib/audit";
import { alertGivezy } from "@/lib/ops/alert";
import { getGateway } from "@/lib/gateway";
import type { VerifiedTransaction } from "@/lib/gateway/types";
import { GatewayError } from "@/lib/gateway/types";
import { legalConfig } from "@/config/legal";
import { platformConfig } from "@/config/platform";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadDonatableCharityById } from "./charity";
import { issueConfirmationToken } from "./confirmation-access";
import { createMonthlyGift } from "./monthly-store";
import { DECLINED_REASON, NEW_CARD_NOT_REUSABLE } from "./monthly-reasons";
import { MAX_ATTEMPTS, addMonths, attemptDonationId, chargeTime, periodOf, type Period } from "./schedule";
import { cardChargeRates, monthlyCardCharge } from "./card-charge";
import { isMissingColumnError, monthlyChargeOf } from "./agreed-card-charge";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";

/**
 * "Update my card" for a monthly donation whose card was declined. The donor pays this month's donation
 * with a new card on the payment provider's own page; once the provider confirms it, that card is kept for
 * the same monthly donation, which carries on (or starts again, if it had stopped after three tries).
 *
 * Who may: the signed-in donor it belongs to, or whoever holds the signed link from the "we could not
 * collect" email (it is for that one monthly donation and lasts 30 days). Never a way to change the amount
 * or the charity: those stay as the donor set them up.
 */

const LINK_DAYS = 30;
/** While a new-card payment page may still be paid, the monthly job leaves the old card alone. */
const PENDING_HOLD_MS = 48 * 3_600_000;
/** Two pages opened within this long of each other count as one click: the later one gives way. */
const SIMULTANEOUS_MS = 2 * 60_000;
/**
 * A page is only handed out (sent back to, or offered with "Open the payment page you started") while it stays payable
 * at least this much longer, plus PAGE_EXPIRY_MARGIN_MS: time to type a card and do a bank step before the monthly job
 * stops holding the old card for it.
 */
const REUSE_LEFT_MS = 15 * 60_000;
/** The provider starts a page's expiry a moment after we record it, and clocks differ: a page is taken as open this much longer. */
const PAGE_EXPIRY_MARGIN_MS = 5 * 60_000;
/** A try of the old card takes seconds; two minutes after the job took the row, it has been recorded. */
const JOB_BUSY_MS = 2 * 60_000;
export { DECLINED_REASON, NEW_CARD_NOT_REUSABLE };

const purpose = "monthly-new-card";

/** The donor's own link to "Update my card", on this site (signed, for this monthly donation only). */
export function newCardPath(recurringId: string, now: Date): string {
  const expires = Math.floor(now.getTime() / 1000) + LINK_DAYS * 86_400;
  const sig = signLink(purpose, `${recurringId}.${expires}`);
  return `/monthly/new-card?m=${recurringId}&e=${expires}&s=${sig}`;
}

/** The same link in full, for the email. */
export function newCardLink(site: string, recurringId: string, now: Date): string {
  return `${site.replace(/\/+$/, "")}${newCardPath(recurringId, now)}`;
}

/** Was this gift a card update? Then which monthly donation, and when it is next collected. */
export async function cardUpdateFor(donationId: string): Promise<{ recurringId: string; nextChargeAt: Date | null; active: boolean } | null> {
  const db = createAdminClient();
  const { data, error } = await db.from("monthly_card_updates").select("recurring_id").eq("donation_id", donationId).maybeSingle();
  if (error) throw new Error(`Could not read the card update: ${error.message}`);
  if (!data) return null;
  return { recurringId: data.recurring_id, ...(await monthlyScheduleFor(data.recurring_id)) };
}

/**
 * When a monthly donation is next collected, as saved when it started or was last paid (never worked out here), and
 * whether it is active. The thank-you page shows it for a card update and for a new monthly donation alike.
 */
export async function monthlyScheduleFor(recurringId: string): Promise<{ nextChargeAt: Date | null; active: boolean }> {
  const r = await createAdminClient().from("recurring_donations").select("status, next_charge_at").eq("id", recurringId).maybeSingle();
  return { nextChargeAt: r.data?.next_charge_at ? new Date(r.data.next_charge_at) : null, active: r.data?.status === "active" };
}

/** A link we signed, for this monthly donation, not yet expired. */
export function newCardLinkValid(m: string, e: string, s: string, now: Date): boolean {
  if (!/^[0-9a-f-]{36}$/i.test(m) || !/^[0-9]{1,12}$/.test(e) || !/^[A-Za-z0-9_-]{43}$/.test(s)) return false;
  if (Number(e) * 1000 < now.getTime()) return false;
  const want = signLink(purpose, `${m}.${e}`);
  // Same length always (both are base64url SHA-256), so a plain compare in constant time:
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ s.charCodeAt(i);
  return diff === 0;
}

/** Is this monthly donation the signed-in person's own? */
export async function ownsMonthly(userId: string, recurringId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(recurringId)) return false;
  const { data, error } = await createAdminClient().from("recurring_donations").select("id, donors!inner(user_id)").eq("id", recurringId).eq("donors.user_id", userId).maybeSingle();
  if (error) throw new Error(`Could not read the monthly donation: ${error.message}`);
  return data !== null;
}

export type NewCardOffer =
  | {
      ok: true;
      recurringId: string;
      /** The charity this monthly donation pays, found again by this id before any payment page opens. */
      charityId: string;
      charityName: string;
      charitySlug: string;
      amountCents: number;
      /**
       * The contribution to Givezy on this payment: the monthly donation's own, except when the phone app opened the
       * page (`fromApp`), where it is 0 (Yehuda, 04/12/2026: the app offers no contribution to Givezy, only the card
       * charge cover). The monthly donation's saved contribution is unchanged either way.
       */
      contributionCents: number;
      /** The donor chose to cover the card charge: this payment's cover, from the current rates. */
      cardChargeCents: number;
      /** What this payment charges: the gift, the contribution above and the card charge cover. */
      totalCents: number;
      /** What each later month collects, as the monthly donation is set up (its own contribution included). */
      monthlyTotalCents: number;
      cardLast4: string | null;
      /** It had stopped after three tries (rather than still being tried). */
      stopped: boolean;
      /** The month this payment pays for. */
      period: Period;
      /** When the new card is next charged, if this payment goes through. */
      nextChargeAt: Date;
    }
  | { ok: false; reason: NotOffered; charitySlug?: string };

type Row = {
  id: string;
  status: string;
  amount_cents: number | string;
  contribution_cents: number | string;
  covers_card_charge?: boolean | null;
  /** The card charge agreed when it was set up (07/12/2026); missing before its migration, null for older ones. */
  card_charge_cents?: number | string | null;
  card_last4: string | null;
  charge_day: number;
  last_paid_period: string | null;
  attempt_period: string | null;
  failed_attempts: number;
  last_attempt_at: string | null;
  ended_reason: string | null;
  first_donation_id: string | null;
  gateway: string;
  charities: { id: string; slug: string; name_en: string } | null;
};

async function readMonthly(recurringId: string): Promise<Row | null> {
  const read = (extra: string) =>
    createAdminClient()
      .from("recurring_donations")
      .select(`id, status, amount_cents, contribution_cents, covers_card_charge, card_last4, charge_day, last_paid_period, attempt_period, failed_attempts, last_attempt_at, ended_reason, first_donation_id, gateway, charities(id, slug, name_en)${extra}`)
      .eq("id", recurringId)
      .maybeSingle();
  // The agreed card charge (07/12/2026); before its migration has run, read without it (today's charge, as before).
  let r = await read(", card_charge_cents");
  if (r.error && isMissingColumnError(r.error)) r = await read("");
  const { data, error } = r;
  if (error) throw new Error(`Could not read the monthly donation: ${error.message}`);
  return data as unknown as Row | null;
}

/** A new card is wanted: the card was declined this month (still being tried, or stopped after three tries). */
export function needsNewCard(r: Pick<Row, "status" | "failed_attempts" | "attempt_period" | "last_paid_period" | "ended_reason">, now: Date): boolean {
  const current = periodOf(now);
  if (r.last_paid_period === current) return false;
  if (r.status === "active") return r.failed_attempts > 0 && r.attempt_period !== null && r.attempt_period !== r.last_paid_period;
  return r.status === "failed" && r.ended_reason === DECLINED_REASON;
}

/** Something about this monthly donation's payments is still unsettled (a try in progress, a page not yet paid). */
async function busy(r: Row, now: Date): Promise<boolean> {
  // The monthly job may be trying the old card this very moment (it has taken the row but not yet recorded
  // the try). Only while it is still collecting: a stopped one is never tried again.
  if (r.status === "active" && r.last_attempt_at && now.getTime() - new Date(r.last_attempt_at).getTime() < JOB_BUSY_MS) return true;
  // A try of the old card that the payment provider hasn't settled yet. (An earlier new-card page the donor closed
  // without paying doesn't count: they may simply try again.)
  const db = createAdminClient();
  // A new card that was paid but not yet kept (the confirmation is still saving it) blocks another page too.
  const unsaved = await db.from("monthly_card_updates").select("donations!inner(status)").eq("recurring_id", r.id).is("finished_at", null).eq("donations.status", "paid").limit(1);
  if (unsaved.error) throw new Error(`Could not check the monthly donation's payments: ${unsaved.error.message}`);
  if ((unsaved.data ?? []).length > 0) return true;
  // A try of this month or last month, however old: one the provider is still holding after 48 hours (the monthly job
  // reports it as waiting on the provider) may still be paid, and a new card paid meanwhile would charge the donor
  // twice for that month. Tries of earlier months never block (review 20/11/2026: a try left pending for a person to
  // settle would otherwise block Update my card for good); a new card pays this month or last month only.
  const current = periodOf(now);
  const recentTries = [current, addMonths(current, -1)].flatMap((p) => Array.from({ length: MAX_ATTEMPTS }, (_, n) => attemptDonationId(r.id, p, n)));
  const { data, error } = await db
    .from("donations")
    .select("id")
    .eq("recurring_id", r.id)
    .eq("status", "pending")
    .in("id", recentTries)
    .neq("id", r.first_donation_id ?? "00000000-0000-0000-0000-000000000000");
  if (error) throw new Error(`Could not check the monthly donation's payments: ${error.message}`);
  const pending = (data ?? []).map((d) => d.id as string);
  if (pending.length === 0) return false;
  const updates = await db.from("monthly_card_updates").select("donation_id").in("donation_id", pending);
  if (updates.error) throw new Error(`Could not check the monthly donation's payments: ${updates.error.message}`);
  const ours = new Set((updates.data ?? []).map((u) => u.donation_id as string));
  // Only a try of the old card counts. A new-card page is settled in startNewCardPayment: the donor is sent back to it,
  // or told to finish on it or wait until it expires ("page_open").
  return pending.some((id) => !ours.has(id));
}

/**
 * The notes confirm.ts writes when it holds a paid (or refused) gift for a person to settle: the gift stays pending
 * however long that takes. Kept in step with confirm.ts by a test (confirm.ts imports this file, so not imported here).
 */
export const HELD_FOR_PERSON_ACTIONS = ["donation.amount_mismatch", "donation.split_mismatch", "donation.refund_review", "donation.provider_refused", "donation.gateway_mismatch"] as const;

/**
 * A new-card payment of this month or last month that a person at Givezy is checking: still pending, with one of the
 * notes above, whatever its age. It may yet count as paid, so another page would risk charging the month twice
 * (review 04/12/2026: the half-hour page window and the "busy" wait both lapse long before a person settles it).
 * Once the person settles it (paid, failed or refunded), it no longer holds anything up.
 */
async function heldForPerson(r: Row, now: Date): Promise<boolean> {
  const db = createAdminClient();
  const current = periodOf(now);
  const { data, error } = await db
    .from("monthly_card_updates")
    .select("donation_id, donations!inner(status)")
    .eq("recurring_id", r.id)
    .in("period", [current, addMonths(current, -1)])
    .eq("donations.status", "pending");
  if (error) throw new Error(`Could not check the monthly donation's payments: ${error.message}`);
  const ids = (data ?? []).map((u) => u.donation_id as string);
  if (ids.length === 0) return false;
  const notes = await db.from("audit_log").select("id").in("action", [...HELD_FOR_PERSON_ACTIONS]).in("entity_id", ids).limit(1);
  if (notes.error) throw new Error(`Could not check the monthly donation's payments: ${notes.error.message}`);
  return (notes.data ?? []).length > 0;
}

/**
 * What "Update my card" would do for this monthly donation now, or why it isn't offered. `fromApp`: the phone app
 * opened the page, so this payment carries no contribution to Givezy (Yehuda, 04/12/2026; see contributionAllowed).
 */
export async function loadNewCardOffer(recurringId: string, now: Date, opts: { fromApp?: boolean } = {}): Promise<NewCardOffer> {
  const r = await readMonthly(recurringId);
  // On a payment provider we no longer use, the card could not be charged or confirmed: a person decides.
  if (!r || !r.charities || !r.first_donation_id || r.status === "cancelled" || r.gateway !== getGateway().name) return { ok: false, reason: "gone" };
  // The new card could not be used for monthly payments: this month is paid, the monthly donation has stopped, and a
  // new monthly donation (a different card) is the way on. Never another payment for the month already paid.
  if (r.status === "failed" && r.ended_reason === NEW_CARD_NOT_REUSABLE) return { ok: false, reason: "start_again", charitySlug: r.charities.slug };
  if (!needsNewCard(r, now)) return { ok: false, reason: "not_needed" };
  const charity = await loadDonatableCharityById(r.charities.id);
  if (!charity?.acceptingPayments) return { ok: false, reason: "charity_closed" };
  if (await heldForPerson(r, now)) return { ok: false, reason: "held" };
  if (await busy(r, now)) return { ok: false, reason: "busy" };
  // This month, always: a month that was skipped is never collected late (as in the monthly job).
  const period = periodOf(now);
  const amountCents = Number(r.amount_cents);
  const savedContributionCents = Number(r.contribution_cents ?? 0);
  const contributionCents = opts.fromApp ? 0 : savedContributionCents;
  // What later months collect: the card charge the donor agreed to (07/12/2026), or today's for an older one.
  const rates = cardChargeRates();
  const agreed = monthlyChargeOf(r, rates);
  // The agreed charge is what is collected (07/12/2026). This payment carries it when it is the payment they agreed to:
  // the same contribution, or a charge on the gift alone (`coverGiftOnly`), which leaving out the contribution doesn't
  // change. When the app leaves out a contribution the charge may have been worked out on, this payment holds less, so
  // it carries today's charge on what it holds, but never more than the agreed one; with no rates known, the agreed one
  // (never none when a charge was agreed). `coverGiftOnly` is today's rule, not necessarily the one when they agreed:
  // either way this stays at or below the agreed charge, never above it and never 0.
  const sameCharge = contributionCents === savedContributionCents || rates?.coverGiftOnly === true;
  const cardChargeCents =
    sameCharge || !rates ? agreed.cents : Math.min(agreed.cents, monthlyCardCharge(amountCents, contributionCents, r.covers_card_charge === true, rates));
  const monthlyTotalCents = amountCents + savedContributionCents + agreed.cents;
  return {
    ok: true,
    recurringId: r.id,
    charityId: r.charities.id,
    charityName: r.charities.name_en,
    charitySlug: r.charities.slug,
    amountCents,
    contributionCents,
    cardChargeCents,
    totalCents: amountCents + contributionCents + cardChargeCents,
    monthlyTotalCents,
    cardLast4: r.card_last4,
    stopped: r.status === "failed",
    period,
    nextChargeAt: chargeTime(addMonths(period, 1), r.charge_day),
  };
}

/** Why "Update my card" didn't open a payment page: one of the reasons above, or a page already open (with until when). */
export type NewCardStart =
  | { ok: true; redirectUrl: string }
  | { ok: false; reason: NotOffered | "gateway" }
  | { ok: false; reason: "page_open"; until: Date };

/**
 * Until when a new-card page opened at `openedAt` may still be paid at the payment provider. A gateway that puts an
 * expiry on its pages says how long (`paymentPageMinutes`, kept in the adapter), plus a margin: the provider starts its
 * clock a moment after we record the page, and clocks differ. A gateway whose pages have no expiry we know of: the
 * same 48 hours the monthly job holds the old card for a new-card page (and the daily check waits before closing it).
 * Rounded up to the whole minute, so the time the donor is shown is never early.
 */
export function pagePayableUntil(openedAt: Date, pageMinutes: number | undefined): Date {
  const span = pageMinutes ? pageMinutes * 60_000 + PAGE_EXPIRY_MARGIN_MS : PENDING_HOLD_MS;
  return new Date(Math.ceil((openedAt.getTime() + span) / 60_000) * 60_000);
}

/**
 * Until when a page the donor opened is handed out again (sent back to with the same amounts, or offered with "Open the
 * payment page you started"). One rule for every gateway: until 20 minutes (REUSE_LEFT_MS plus PAGE_EXPIRY_MARGIN_MS)
 * before pagePayableUntil, when the monthly job stops holding the old card for it (newCardPendingFor). So a donor sent to
 * the page always has that long to pay on it while the old card is still held, and a page past its provider's expiry
 * (Stitch's two hours) is never offered. Review 07/12/2026: it used to be half an hour where the gateway gives its pages
 * no expiry, so a donor whose card was declined, or who closed the tab, and came back 40 minutes later was refused a page
 * with no way to find theirs; and with no cushion, a page handed out minutes before the hold ended could be paid after
 * the old card had been charged. A card declined on the page can be followed by another card on it.
 */
export function pageReusableUntil(openedAt: Date, pageMinutes: number | undefined): Date {
  return new Date(pagePayableUntil(openedAt, pageMinutes).getTime() - REUSE_LEFT_MS - PAGE_EXPIRY_MARGIN_MS);
}

/**
 * The newest new-card page for this monthly donation that may still be paid, if any: what it charges (and its
 * contribution to Givezy) and until when it can be paid, with its address only while it may still be handed out
 * (pageReusableUntil); after that `url` is null. The "Update your card" page offers it when a second page was refused
 * ("page_open"), so the donor can finish on the page they opened. Read on the server for a viewer already allowed on that
 * page, never taken from the address bar (a link passed in the address could point anywhere).
 */
export async function openNewCardPage(recurringId: string, now: Date): Promise<{ url: string | null; totalCents: number; contributionCents: number; until: Date } | null> {
  const pageMinutes = getGateway().paymentPageMinutes;
  const newest = (await payablePages(recurringId, now, pageMinutes))[0];
  if (!newest) return null;
  const url = now.getTime() < pageReusableUntil(newest.openedAt, pageMinutes).getTime() ? newest.url : null;
  return { url, totalCents: newest.totalCents, contributionCents: newest.contributionCents, until: pagePayableUntil(newest.openedAt, pageMinutes) };
}

/**
 * Start the payment with a new card: a pending gift for this month, marked as a card update, and the payment
 * provider's page. Nothing is charged and nothing changes until the provider confirms the payment.
 */
export async function startNewCardPayment(recurringId: string, now: Date, opts: { fromApp?: boolean } = {}): Promise<NewCardStart> {
  const offer = await loadNewCardOffer(recurringId, now, { fromApp: opts.fromApp });
  if (!offer.ok) return { ok: false, reason: offer.reason };
  const db = createAdminClient();
  const r = await readMonthly(recurringId);
  const first = r?.first_donation_id ? await db.from("donation_checkout_details").select("email").eq("donation_id", r.first_donation_id).maybeSingle() : null;
  const email = first?.data?.email as string | undefined;
  if (!email) return { ok: false, reason: "gone" };
  const charity = await loadDonatableCharityById(offer.charityId);
  if (!charity?.acceptingPayments) return { ok: false, reason: "charity_closed" };

  // One payable page at a time (code review 07/12/2026). A page already handed to the donor stays payable at the
  // payment provider until it expires, whatever we mark it in our own records: marking it failed here (as was done
  // when a page for a different amount was replaced) closed it only on our side, so a donor who opened it on the
  // website and then in the app could pay both, and the month was collected twice. Neither provider's adapter can
  // cancel a page, so no second page is opened while an earlier one can still be paid.
  const pageMinutes = getGateway().paymentPageMinutes;
  const earlier = await payablePages(recurringId, now, pageMinutes);
  // The same amounts, and still time to pay on it: back to that same page (closed by mistake, a card declined on it, a
  // second tab, the app after the website for a monthly donation with no contribution). One page means one payment.
  // Only when that page charges exactly what this offer shows (review 04/12/2026): a page opened from the website
  // carries the monthly donation's contribution to Givezy and one opened from the app doesn't, and the card charge can
  // change with the provider's rates, so the donor is never shown one amount and sent to a page for another.
  const newest = earlier[0];
  if (newest && newest.totalCents === offer.totalCents && newest.contributionCents === offer.contributionCents && now.getTime() < pageReusableUntil(newest.openedAt, pageMinutes).getTime()) {
    return { ok: true, redirectUrl: newest.url };
  }
  if (earlier.length > 0) {
    // It may have been paid a moment ago: ask the provider first. Paid: the month is done. Held for a person (paid but
    // not as expected, or refused for a reason other than the card) or paid and then reversed: it may yet count, so
    // "held" (review 04/12/2026). (Loaded here, not at the top: confirm.ts itself imports this file.)
    const { confirmPayment } = await import("./confirm");
    for (const page of earlier) {
      const was = await confirmPayment(page.donationId).catch((e: unknown) => {
        // The provider couldn't say (unreachable, or no try on the page yet): the page may still be paid, so it waits.
        console.error(e);
        return "pending" as const;
      });
      if (was === "paid") return { ok: false, reason: "not_needed" };
      if (was !== "pending" && was !== "failed" && was !== "not_found") return { ok: false, reason: "held" };
    }
    // Not paid yet, but it still could be (a declined card on it can be followed by another card on the same page),
    // and it is for different amounts (or about to expire): the donor finishes on that page (the "Update your card"
    // page offers it, openNewCardPage), tries again once it has expired, or contacts us.
    const until = new Date(Math.max(...earlier.map((p) => pagePayableUntil(p.openedAt, pageMinutes).getTime())));
    return { ok: false, reason: "page_open", until };
  }

  const donationId = crypto.randomUUID();
  await createMonthlyGift(recurringId, donationId, { amountCents: offer.amountCents, contributionCents: offer.contributionCents, cardChargeCents: offer.cardChargeCents, totalCents: offer.totalCents });
  // From here, anything that goes wrong closes this gift as failed (nothing was charged), so it never holds
  // the monthly donation up.
  try {
    const marked = await db.from("monthly_card_updates").insert({ donation_id: donationId, recurring_id: recurringId, period: offer.period });
    if (marked.error) throw new Error(`Could not record the card update: ${marked.error.message}`);
    // Two pages opened at the same moment (two tabs) both passed the check above: the later one gives way, so
    // only one can be paid.
    if (await anotherPageOpenBefore(recurringId, donationId, now)) {
      await db.from("donations").update({ status: "failed", failed_at: new Date().toISOString() }).eq("id", donationId).eq("status", "pending");
      return { ok: false, reason: "busy" };
    }
    // What the donor agrees to by paying with the new card: the same amount every month until they cancel.
    const consent = await db.from("consents").insert({ kind: "monthly_authorisation", policy_version: legalConfig.policyVersion, donation_id: donationId });
    if (consent.error) throw new Error(`Could not record the authorisation: ${consent.error.message}`);
    const token = await issueConfirmationToken(donationId);
    const site = process.env.SITE_URL ?? "";
    // Givezy's cut as saved with this month's gift (0 while the platform fee is off).
    const cutCents = await savedCut(donationId);
    const { redirectUrl } = await getGateway().createCheckout({
      reference: donationId,
      totalCents: offer.totalCents,
      lines: paymentLines({ ...offer, cutCents }),
      charityAccountRef: charity.splitAccountRef,
      feeBearer: platformConfig.fees.gatewayChargePaidBy,
      email,
      saveCard: true,
      returnUrl: `${site}/donate/return?reference=${donationId}&t=${token}${opts.fromApp ? "&from=app" : ""}`,
      description: `Monthly donation to ${offer.charityName}`,
    });
    // Kept before the donor is sent there: the kept address is what stops a second page while this one can be paid
    // (payablePages), and lets the same page be opened again. Not kept: the donor is never given it (nothing charged).
    const kept = await db.from("monthly_card_updates").update({ checkout_url: redirectUrl }).eq("donation_id", donationId);
    if (kept.error) throw new Error(`Could not keep the payment page: ${kept.error.message}`);
    return { ok: true, redirectUrl };
  } catch (e) {
    await db.from("donations").update({ status: "failed", failed_at: new Date().toISOString() }).eq("id", donationId).eq("status", "pending");
    if (e instanceof GatewayError) {
      console.error(e);
      return { ok: false, reason: "gateway" };
    }
    throw e;
  }
}

type PayablePage = { url: string; donationId: string; openedAt: Date; totalCents: number; contributionCents: number };

/**
 * The new-card pages for this monthly donation that the donor was given and that may still be paid at the payment
 * provider, newest first, with what each one's gift charges (so a page is only reused for the same amounts). Not
 * paid yet: pending, or marked failed by us (a card declined on the page, or an earlier page this code closed on our
 * side only), since the page itself stays open until it expires.
 */
async function payablePages(recurringId: string, now: Date, pageMinutes: number | undefined): Promise<PayablePage[]> {
  const since = new Date(now.getTime() - (pagePayableUntil(new Date(0), pageMinutes).getTime() + 60_000));
  const { data, error } = await createAdminClient()
    .from("monthly_card_updates")
    .select("donation_id, checkout_url, created_at, donations!inner(status, total_charged_cents, contribution_cents)")
    .eq("recurring_id", recurringId)
    .is("finished_at", null)
    .in("donations.status", ["pending", "failed"])
    .not("checkout_url", "is", null)
    .gte("created_at", since.toISOString())
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw new Error(`Could not check for an open payment page: ${error.message}`);
  const pages: PayablePage[] = [];
  for (const row of (data ?? []) as { donation_id: string; checkout_url: string | null; created_at: string; donations: unknown }[]) {
    const openedAt = new Date(row.created_at);
    if (!row.checkout_url || Number.isNaN(openedAt.getTime()) || pagePayableUntil(openedAt, pageMinutes).getTime() <= now.getTime()) continue;
    const gift = (Array.isArray(row.donations) ? row.donations[0] : row.donations) as { total_charged_cents?: number | string | null; contribution_cents?: number | string | null } | null;
    // Amounts that can't be read never match an offer, so the page is not reused (it still blocks a second one).
    pages.push({ url: row.checkout_url, donationId: row.donation_id, openedAt, totalCents: Number(gift?.total_charged_cents ?? NaN), contributionCents: Number(gift?.contribution_cents ?? NaN) });
  }
  return pages;
}

/** Another new-card page for this monthly donation, still pending and opened a moment before this one. */
async function anotherPageOpenBefore(recurringId: string, ownId: string, now: Date): Promise<boolean> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("monthly_card_updates")
    .select("donation_id, created_at, donations!inner(status)")
    .eq("recurring_id", recurringId)
    .is("finished_at", null)
    .eq("donations.status", "pending")
    .neq("donation_id", ownId)
    // Only a page opened at this very moment (two tabs, a double click): a longer-ago one without a kept address is
    // an old, abandoned attempt and must never lock the donor out.
    .gte("created_at", new Date(now.getTime() - SIMULTANEOUS_MS).toISOString());
  if (error) throw new Error(`Could not check for another card update: ${error.message}`);
  const mine = await db.from("monthly_card_updates").select("created_at").eq("donation_id", ownId).maybeSingle();
  if (mine.error || !mine.data) throw new Error("Could not read this card update");
  const mineAt = new Date(mine.data.created_at as string).getTime();
  // Equal times: the smaller id goes first, so the two never both give way (or both go ahead).
  return (data ?? []).some((o) => {
    const at = new Date(o.created_at as string).getTime();
    return at < mineAt || (at === mineAt && (o.donation_id as string) < ownId);
  });
}

export type NotOffered = "not_needed" | "busy" | "held" | "charity_closed" | "gone" | "start_again";

/** A time in Johannesburg, hh:mm (24-hour clock), with the date (dd/mm/yyyy) when it isn't today. */
function jhbClock(at: Date, now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  const time = `${parts.hour}:${parts.minute}`;
  return formatDate(at) === formatDate(now) ? time : `${time} on ${formatDate(at)}`;
}

/**
 * Plain words for each reason "Update my card" isn't offered or couldn't start. For "page_open", `until` is when the
 * page already open can no longer be paid (shown in Johannesburg time); without it, the words say "later", and once it
 * has passed, "now". `openPage`: that page was found (openNewCardPage), so the words name what it charges and point to
 * the button that opens it.
 */
export function offerMessage(reason: NotOffered | "gateway" | "page_open", until?: Date | null, now: Date = new Date(), openPage?: { totalCents: number } | null): string {
  switch (reason) {
    case "page_open": {
      const when = !until ? "later" : until.getTime() <= now.getTime() ? "now" : `after ${jhbClock(until, now)}`;
      const amount = openPage && Number.isSafeInteger(openPage.totalCents) && openPage.totalCents > 0 ? `, for ${formatRand(openPage.totalCents)},` : "";
      const finish = openPage ? `Finish paying on that page with the button below, or try again ${when}. If it won't open, contact us and a person will help.` : `Finish paying on the page you opened, or try again ${when}. If you can't find it, contact us and a person will help.`;
      return `You already have a payment page open for this monthly donation${amount} from the website or the app, and it can still be paid. To make sure this month is never paid twice, we can't open a second one until it closes. Nothing more was charged. ${finish}`;
    }
    case "gateway":
      return "The payment page could not be opened just now. Nothing was charged and your monthly donation is unchanged. Please try again in a few minutes.";
    case "not_needed":
      return "Your monthly donation is up to date, so there is no card to update right now.";
    case "busy":
      return "A payment for this monthly donation is still going through with the payment provider, so another one can't be started yet. Nothing more was charged. Please check again in an hour. If you still see this tomorrow, contact us and a person will look at it.";
    case "held":
      return "Someone at Givezy is checking your last payment, so we can't take a new card for this month yet. Nothing more was charged. We'll be in touch, or you can contact us.";
    case "charity_closed":
      return "Giving is paused or this charity can't take online donations right now, so nothing can be charged. Your monthly donation is unchanged.";
    case "gone":
      return "We couldn't find this monthly donation. It may have been cancelled.";
    case "start_again":
      return "This month's donation is paid. The card you used can't be used for monthly payments, so the monthly donation has stopped and nothing more will be charged. To carry on giving monthly, start a new monthly donation on the charity's page with a different card.";
  }
}

/** Is this paid gift a card update whose card hasn't been kept yet? */
export async function newCardWaitingFor(donationId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from("monthly_card_updates").select("donation_id").eq("donation_id", donationId).is("finished_at", null).maybeSingle();
  if (error) throw new Error(`Could not read the card update: ${error.message}`);
  return data !== null;
}

/**
 * A new-card payment for this monthly donation is open: it was paid and the card is not kept yet (any age); it is
 * pending (opened in the last 48 hours); or it was marked failed (a card declined on the page) while the page the donor
 * was given can still be paid, by the same rule that stops a second page (pagePayableUntil). The monthly job must not
 * try the old card then. Review 07/12/2026: a declined page used to free the old card at once, so the job could collect
 * the month with it and the donor then pay on the still-open page: the month collected twice.
 */
export async function newCardPendingFor(recurringId: string, now: Date): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("monthly_card_updates")
    .select("created_at, checkout_url, donations!inner(status)")
    .eq("recurring_id", recurringId)
    .is("finished_at", null)
    .in("donations.status", ["pending", "paid", "failed"]);
  if (error) throw new Error(`Could not check for a card update: ${error.message}`);
  const pageMinutes = getGateway().paymentPageMinutes;
  return (data ?? []).some((u) => {
    const gift = u.donations as unknown as { status: string } | { status: string }[];
    const status = (Array.isArray(gift) ? gift[0] : gift)?.status;
    const openedAt = new Date(u.created_at as string);
    if (status === "paid") return true;
    // Both end at pagePayableUntil (one rule, rounded to the minute like the time the donor is shown). Pending: never
    // sooner than the 48 hours it always held (a payment in progress at a provider whose pages expire sooner, such as a
    // bank step, still settles; the daily check closes it only after 48 hours), which is pagePayableUntil with no expiry.
    if (status === "pending") return now.getTime() < Math.max(pagePayableUntil(openedAt, undefined).getTime(), pagePayableUntil(openedAt, pageMinutes).getTime());
    // Failed: only a page the donor was given (its address kept) can still be paid. One never handed out (the provider
    // didn't open it, or it gave way to another tab) holds nothing.
    return status === "failed" && Boolean(u.checkout_url) && now.getTime() < pagePayableUntil(openedAt, pageMinutes).getTime();
  });
}

/** What a paid new card does to the monthly donation. Pure, so it can be checked on its own. */
export function newCardPatch(r: Pick<Row, "charge_day" | "last_paid_period"> & { status?: string }, period: string, auth: VerifiedTransaction["authorization"] | undefined, encryptCode: (code: string) => string) {
  // A later month already paid (the page was opened before midnight and paid after it): never move it backwards.
  const keepPeriod = r.last_paid_period !== null && r.last_paid_period > period;
  const periodFields = keepPeriod ? {} : { last_paid_period: period, attempt_period: null, failed_attempts: 0, next_charge_at: chargeTime(addMonths(period, 1), r.charge_day).toISOString() };
  // A paused monthly donation stays paused (23/11/2026): the payment still counts for the month and the new card is
  // kept, but pausing is the donor's (or Givezy's) choice and a card update never undoes it.
  const paused = r.status === "paused";
  if (paused && !(auth && auth.reusable)) {
    return { reusable: false as const, patch: keepPeriod ? {} : { last_paid_period: period } };
  }
  if (auth && auth.reusable) {
    return {
      reusable: true as const,
      patch: { ...(paused ? {} : { status: "active" as const, ended_reason: null, cancelled_at: null }), authorization_encrypted: encryptCode(auth.code), card_brand: auth.brand, card_last4: auth.last4, card_exp: auth.expires, ...periodFields },
    };
  }
  // The month is paid, but this card can't be charged again, and the old one was declined: stop, so nothing more
  // is tried. The donation then says plainly that a new monthly donation is needed (it is never charged again now).
  return {
    reusable: false as const,
    patch: { status: "failed" as const, ended_reason: NEW_CARD_NOT_REUSABLE, authorization_encrypted: null, ...(keepPeriod ? {} : { last_paid_period: period }) },
  };
}

/**
 * The new-card payment went through: keep the card for the monthly donation, count this month as paid and
 * carry on from next month. Safe to run again and to run twice at once: the changes are the same each time, the
 * update is marked finished last, and only the call that marks it says `finishedHere` (so only that one may
 * email the donor). A donor who cancelled since keeps their cancellation: the gift stands, the card is not kept.
 */
export async function finishNewCard(donationId: string, tx: VerifiedTransaction): Promise<{ result: "updated" | "not_reusable" | "none"; finishedHere: boolean }> {
  const db = createAdminClient();
  const { data: upd, error } = await db.from("monthly_card_updates").select("recurring_id, period").eq("donation_id", donationId).is("finished_at", null).maybeSingle();
  if (error) throw new Error(`Could not read the card update: ${error.message}`);
  if (!upd) return { result: "none", finishedHere: false };
  const r = await readMonthly(upd.recurring_id);
  let result: "updated" | "not_reusable" | "none" = "none";
  if (r && (r.status === "active" || r.status === "failed" || r.status === "paused")) {
    // Paid twice for one month: another paid payment FOR this month of this monthly donation (a try of the old card,
    // or another "Update my card" page), matched by the month it paid for, never by its payment date: January's try
    // retried and paid on 1 February is January's, not a second February (review 30/11/2026: the date check raised a
    // false alarm for charge days 27 to 31, and a person following it would have refunded a real gift).
    const [y, m] = upd.period.split("-").map(Number);
    const alsoPaid = await otherPaymentsForMonth(db, r.id, upd.period as Period, donationId);
    if (alsoPaid.length > 0) {
      await logAudit({ actorUserId: null, action: "monthly.paid_twice", entityType: "donation", entityId: donationId, details: { recurring: r.id, period: upd.period, alsoPaid } });
      await alertGivezy("a monthly donation was paid twice", [
        `A monthly donation was paid twice for ${upd.period} (${String(m).padStart(2, "0")}/${y}): once with the old card and once with the new one, or with two new-card pages.`,
        "Refund one of the two payments in the payment provider's dashboard, then mark it refunded in Admin, Payments.",
      ]);
    }
    const { reusable, patch } = newCardPatch(r, upd.period, tx.authorization, encrypt);
    const saved = await db.from("recurring_donations").update(patch).eq("id", r.id).in("status", ["active", "failed", "paused"]);
    if (saved.error) throw new Error(`Could not keep the new card: ${saved.error.message}`);
    result = reusable ? "updated" : "not_reusable";
  }
  const done = await db.from("monthly_card_updates").update({ finished_at: new Date().toISOString() }).eq("donation_id", donationId).is("finished_at", null).select("donation_id");
  if (done.error) throw new Error(`Could not close the card update: ${done.error.message}`);
  return { result, finishedHere: (done.data ?? []).length > 0 };
}

/** The parts of the database client otherPaymentsForMonth uses (so a test can stand in for it). */
type PaidReader = Pick<ReturnType<typeof createAdminClient>, "from">;

/**
 * Other paid payments for one month of a monthly donation, besides `exceptDonationId`: the month's tries of the saved
 * card (their ids are fixed per month, attemptDonationId) and any other paid "Update my card" payment recorded for the
 * same month. By the month paid for, never by payment date (review 30/11/2026), the same rule as flagMonthPaidTwice.
 */
export async function otherPaymentsForMonth(db: PaidReader, recurringId: string, period: Period, exceptDonationId: string): Promise<string[]> {
  const tryIds = Array.from({ length: MAX_ATTEMPTS }, (_, n) => attemptDonationId(recurringId, period, n)).filter((id) => id !== exceptDonationId);
  const tries = await db.from("donations").select("id").in("id", tryIds).eq("status", "paid");
  if (tries.error) throw new Error(`Could not check for a second payment: ${tries.error.message}`);
  const cards = await db
    .from("monthly_card_updates")
    .select("donation_id, donations!inner(status)")
    .eq("recurring_id", recurringId)
    .eq("period", period)
    .eq("donations.status", "paid");
  if (cards.error) throw new Error(`Could not check for a second payment: ${cards.error.message}`);
  const paidTries = (tries.data ?? []).map((d) => String((d as { id: string }).id));
  const paidCards = (cards.data ?? []).map((u) => String((u as { donation_id: string }).donation_id)).filter((id) => id !== exceptDonationId);
  return [...new Set([...paidTries, ...paidCards])];
}
