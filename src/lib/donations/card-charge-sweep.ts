import "server-only";
import { logAudit } from "@/lib/audit";
import { legalConfig } from "@/config/legal";
import { getEmailTransport, isTemporaryRefusal } from "@/lib/email";
import { wasCutOff } from "@/lib/email/retry-plan";
import { isMissingColumnError } from "./agreed-card-charge";
import { cardChargeRates } from "./card-charge";
import { offerFor } from "./card-charge-choice";
import { cardChargeChangedEmail } from "./monthly-email";
import { formatRand } from "@/lib/money";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Finds monthly donations whose card charge has changed since the donor agreed, and tells each donor once (Yehuda,
 * 07/12/2026: "email once"). Runs after the hourly monthly collection (/api/jobs/monthly-giving) in the time left, so
 * a rate change reaches donors within hours, before their next payment, not only on their payment day.
 *
 * - Compares each covering monthly donation's agreed charge with today's (the same rule as the account page, which,
 *   like the app and Admin, Payments, compares live and so asks whether or not the flag is set yet).
 * - Setting the flag (`card_charge_changed_at`) is the claim to email: one guarded update per donor, just before their
 *   email (only where it is not set yet, still covering, with the charge as read; only this sweep sets it, the
 *   collection only clears it), so two runs at once can't both email, and a donor who answered in between isn't
 *   emailed. A paused one is flagged without an email (nothing is being collected; the page and app ask them).
 * - Once per change: the flag stays set until the donor answers or the charge is back to the agreed one (then it is
 *   cleared), so a later change is emailed again. A second change before they answer is not emailed again: the page
 *   and app show the latest amounts. Undo sets the flag itself (they have just seen the question), so no email then.
 * - Email off here (the console stand-in): nobody is claimed or emailed, so once email is on they are. The email
 *   service busy: that donor's flag is given back and the rest wait for the next hour. A send that may have gone (cut
 *   off) counts as sent. Refused for good, or held back for that address (not on the test allowlist, or erased): the
 *   flag stays and the audit log says so (`not_sent`), and it is not tried again.
 * - With no rates known (blank, or another gateway's), nothing is compared, flagged or sent.
 */

export const EMAILED_ACTION = "monthly.card_charge_change_emailed";
/** 100 keeps the donor-email lookup (ids in the web address) well within its length limit. */
const PAGE = 100;
/** Each send's own limit; never past the deadline. */
const SEND_MS = 8_000;

export type ChargeSweepResult = { checked: number; flagged: number; cleared: number; emailed: number; finished: boolean; skipped?: "no rates" | "not set up"; emailOff?: true };

type Row = {
  id: string;
  status: string;
  amount_cents: number | string;
  contribution_cents: number | string | null;
  covers_card_charge: boolean | null;
  card_charge_cents: number | string | null;
  card_charge_changed_at: string | null;
  first_donation_id: string | null;
  charities: { name_en: string } | { name_en: string }[] | null;
};

const COLUMNS = "id, status, amount_cents, contribution_cents, covers_card_charge, card_charge_cents, card_charge_changed_at, first_donation_id, charities(name_en)";
const flagged = (r: Row) => typeof r.card_charge_changed_at === "string" && r.card_charge_changed_at !== "";

export async function sweepCardChargeChanges(deadline: number, now = new Date()): Promise<ChargeSweepResult> {
  const result: ChargeSweepResult = { checked: 0, flagged: 0, cleared: 0, emailed: 0, finished: false };
  const rates = cardChargeRates();
  if (!rates) return { ...result, finished: true, skipped: "no rates" };
  const db = createAdminClient();
  const site = process.env.SITE_URL?.replace(/\/+$/, "");
  const claimedAt = now.toISOString();
  const transport = getEmailTransport();
  // Email off here (the console stand-in that only prints): nobody is claimed, so they are emailed once it is on.
  const emailOff = transport.name === "console";
  /** Give a claim back (not emailed, and sure it didn't go): the next hour claims and tries again. */
  const release = async (ids: string[]) => {
    if (!ids.length) return;
    const { error } = await db.from("recurring_donations").update({ card_charge_changed_at: null }).in("id", ids).eq("card_charge_changed_at", claimedAt);
    if (error) console.error("[card-charge-sweep] could not give back", ids.length, error.message);
  };
  const record = async (id: string, details: Record<string, unknown>) => {
    try {
      await logAudit({ actorUserId: null, action: EMAILED_ACTION, entityType: "recurring_donation", entityId: id, details });
    } catch (e) {
      console.error("[card-charge-sweep] audit not written", id, e instanceof Error ? e.message : e);
    }
  };
  if (emailOff) result.emailOff = true;
  let after = "00000000-0000-0000-0000-000000000000";
  while (Date.now() < deadline - 2_000) {
    const { data, error } = await db
      .from("recurring_donations")
      .select(COLUMNS)
      .eq("covers_card_charge", true)
      .not("card_charge_cents", "is", null)
      .in("status", ["active", "paused"])
      .gt("id", after)
      .order("id")
      .limit(PAGE);
    if (error) {
      // The agreed charge's columns aren't on this database yet (migration 20261207000011): nothing to compare.
      if (isMissingColumnError(error)) return { ...result, finished: true, skipped: "not set up" };
      throw new Error(`Could not read monthly donations: ${error.message}`);
    }
    const rows = (data ?? []) as unknown as Row[];
    result.checked += rows.length;
    const toClear = rows.filter((r) => flagged(r) && !offerFor(r, rates)).map((r) => r.id);
    const changed = rows.filter((r) => !flagged(r) && offerFor(r, rates));
    if (toClear.length) {
      const { data: cleared, error: clearError } = await db.from("recurring_donations").update({ card_charge_changed_at: null }).in("id", toClear).not("card_charge_changed_at", "is", null).select("id");
      if (clearError) console.error("[card-charge-sweep] flags not cleared", clearError.message);
      else result.cleared += cleared?.length ?? 0;
    }
    const paused = changed.filter((r) => r.status === "paused");
    if (paused.length) {
      // Flagged only: nothing is being collected, so no email.
      const { data: won, error: flagError } = await db.from("recurring_donations").update({ card_charge_changed_at: claimedAt }).in("id", paused.map((r) => r.id)).is("card_charge_changed_at", null).eq("covers_card_charge", true).select("id");
      if (flagError) console.error("[card-charge-sweep] paused ones not flagged", flagError.message);
      else result.flagged += won?.length ?? 0;
    }
    const active = changed.filter((r) => r.status === "active");
    if (active.length && !emailOff) {
      if ((await emailEach(active)) === "stop") return result;
    }
    if (rows.length < PAGE) {
      result.finished = true;
      break;
    }
    after = rows[rows.length - 1].id;
  }
  return result;

  /** Claim and email each donor in turn. "stop": out of time, or the email service is busy. */
  async function emailEach(todo: Row[]): Promise<"ok" | "stop"> {
    const firstIds = todo.map((r) => r.first_donation_id).filter((x): x is string => Boolean(x));
    const emails = new Map<string, string>();
    if (firstIds.length) {
      const { data: details, error: detailsError } = await db.from("donation_checkout_details").select("donation_id, email").in("donation_id", firstIds);
      if (detailsError) throw new Error(`Could not read donors' emails: ${detailsError.message}`);
      for (const d of details ?? []) if (d.email) emails.set(d.donation_id as string, d.email as string);
    }
    for (const read of todo) {
      if (Date.now() >= deadline - 1_000) return "stop";
      // The claim, just before the email: only if still active (not just cancelled or paused), unflagged, covering, with
      // the charge as read.
      let claim = db.from("recurring_donations").update({ card_charge_changed_at: claimedAt }).eq("id", read.id).eq("status", "active").is("card_charge_changed_at", null).eq("covers_card_charge", true);
      claim = read.card_charge_cents === null ? claim.is("card_charge_cents", null) : claim.eq("card_charge_cents", read.card_charge_cents);
      const { data: won, error: claimError } = await claim.select(COLUMNS);
      if (claimError) throw new Error(`Could not flag a monthly donation: ${claimError.message}`);
      const r = (won?.[0] ?? null) as unknown as Row | null;
      if (!r) continue;
      const offer = offerFor(r, rates);
      if (!offer) {
        await release([r.id]);
        continue;
      }
      result.flagged++;
      const key = { agreed_cents: offer.agreedChargeCents, today_cents: offer.todayChargeCents };
      const to = r.first_donation_id ? emails.get(r.first_donation_id) : undefined;
      const charity = (Array.isArray(r.charities) ? r.charities[0] : r.charities)?.name_en;
      if (!to || !charity) {
        await record(r.id, { ...key, not_sent: "no email address or charity" });
        continue;
      }
      const contribution = Number(r.contribution_cents ?? 0);
      const m = cardChargeChangedEmail({
        charityName: charity,
        gift: formatRand(Number(r.amount_cents)),
        contribution: contribution > 0 ? formatRand(contribution) : null,
        agreedTotal: formatRand(offer.agreedTotalCents),
        todayCharge: formatRand(offer.todayChargeCents),
        newTotal: formatRand(offer.newTotalCents),
        withoutCoverTotal: formatRand(offer.withoutCoverTotalCents),
        manageUrl: site ? `${site}/account` : undefined,
        helpEmail: legalConfig.supportEmail,
      });
      try {
        const outcome = await transport.send({ to, ...m, signal: AbortSignal.timeout(Math.max(1_000, Math.min(SEND_MS, deadline - Date.now()))) });
        if (outcome === "skipped") {
          // Held back for this address (not on the test allowlist, or erased): that won't change, so not tried again.
          await record(r.id, { ...key, not_sent: "skipped" });
          continue;
        }
        result.emailed++;
        await record(r.id, key);
      } catch (e) {
        if (isTemporaryRefusal(e) && !wasCutOff(e)) {
          // The email service is busy: this one is given back, and the rest wait for the next hour.
          console.error("[card-charge-sweep] email service busy; trying again next hour");
          await release([r.id]);
          return "stop";
        }
        // Cut off: it may have gone, so it is never sent again. Refused for good: recorded, not tried again.
        console.error("[card-charge-sweep] email", r.id, wasCutOff(e) ? "may have gone" : "refused", e instanceof Error ? e.message.replace(/[^\s@]+@[^\s@]+/g, "[email]") : "");
        await record(r.id, { ...key, ...(wasCutOff(e) ? { maybe_sent: true } : { not_sent: "refused" }) });
      }
    }
    return "ok";
  }
}
