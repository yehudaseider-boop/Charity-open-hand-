import "server-only";
import { logAudit } from "@/lib/audit";
import { cardChargeOffer, savedCardChargeCents, type CardChargeOffer } from "@/lib/fees";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayChargeOf } from "./agreed-card-charge";
import { cardChargeRates } from "./card-charge";

/**
 * A monthly donor's answer when the card charge has changed since they agreed (Yehuda, 07/12/2026, "go with 1"). They
 * covered the card charge and agreed to an amount such as R206.37 a month; the rates have since changed. Until they
 * choose, the agreed amount is still collected (nothing changes without their yes, and there is no end date). They can:
 *
 * - agree to the new amount (today's charge is saved as the agreed one), and Undo that straight after;
 * - stop covering the card charge (they pay the gift and contribution; the charity pays the card charge). The page asks
 *   first.
 *
 * Used by the website's account page and the app (/api/app/monthly-charge). Only the signed-in donor's own monthly
 * donation (read with the service role, checked against their user id). The amount they saw is sent with the choice and
 * checked again here, so a rate change between seeing it and pressing never charges an amount they weren't shown.
 * Every change is written to the audit log (Undo reads it back).
 */

export const AGREED_ACTION = "monthly.card_charge_agreed";
export const UNDONE_ACTION = "monthly.card_charge_agreed_undone";
export const STOPPED_ACTION = "monthly.card_charge_cover_stopped";
/** Undo is offered straight after agreeing; after this long it is no longer taken back. */
export const UNDO_WINDOW_MS = 60 * 60_000;

export type ChoiceVia = "website" | "app";

export type ChoiceOutcome =
  /** `undoable`: an agreement that Undo can take back (false when its audit entry, which Undo reads, wasn't written). */
  | { ok: true; kind: "agreed" | "stopped" | "undone"; totalCents: number; charityName: string | null; status: string; nextChargeAt: string | null; undoable: boolean }
  /**
   * gone: not theirs, or not active or paused. nothing: there is nothing to choose (the charge is the one they agreed
   * to, or no rates are known). moved: the amount changed since they saw it (or since a moment ago): nothing was
   * changed, they look again. busy: a payment on it is being collected right now (claimed in the last ten minutes),
   * so nothing is changed until it has gone through. too_late: Undo after its hour, or with no agreement on record to
   * take back. error: it couldn't be saved; nothing was changed.
   */
  | { ok: false; reason: "gone" | "nothing" | "moved" | "busy" | "too_late" | "error" };

type Row = {
  id: string;
  status: string;
  amount_cents: number | string;
  contribution_cents: number | string | null;
  covers_card_charge: boolean | null;
  card_charge_cents: number | string | null;
  card_charge_changed_at: string | null;
  next_charge_at: string | null;
  last_attempt_at: string | null;
  charities: { name_en: string } | { name_en: string }[] | null;
};

const COLUMNS =
  "id, status, amount_cents, contribution_cents, covers_card_charge, card_charge_cents, card_charge_changed_at, next_charge_at, last_attempt_at, charities(name_en), donors!inner(user_id)";

type Db = ReturnType<typeof createAdminClient>;

async function ownRow(db: Db, userId: string, id: string): Promise<Row | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await db.from("recurring_donations").select(COLUMNS).eq("id", id).eq("donors.user_id", userId).maybeSingle();
  if (error) throw new Error(`Could not read the monthly donation: ${error.message}`);
  const row = data as unknown as Row | null;
  return row && (row.status === "active" || row.status === "paused") ? row : null;
}

const charityOf = (r: Row) => (Array.isArray(r.charities) ? r.charities[0] : r.charities)?.name_en ?? null;

/** The question to ask for this monthly donation at today's rates, or null when there is none. Pure. */
export function offerFor(r: { amount_cents: number | string; contribution_cents?: number | string | null; covers_card_charge?: boolean | null; card_charge_cents?: number | string | null }, rates = cardChargeRates()): CardChargeOffer | null {
  const today = todayChargeOf(r, rates);
  return cardChargeOffer({ amountCents: Number(r.amount_cents), contributionCents: Number(r.contribution_cents ?? 0), covers: r.covers_card_charge === true, savedRaw: r.card_charge_cents }, r.covers_card_charge === true ? today : null);
}

function done(kind: "agreed" | "stopped" | "undone", r: Row, totalCents: number, undoable = false): ChoiceOutcome {
  return { ok: true, kind, totalCents, charityName: charityOf(r), status: r.status, nextChargeAt: r.next_charge_at, undoable };
}

/**
 * A payment on it is being collected right now: the collection claims a monthly donation (last_attempt_at) for ten
 * minutes, only if its card charge choice is still the one it was listed with (monthly-store.ts claim), and then charges
 * it. A change now could land after the claim and before the charge, so the donor would pay the old amount after being
 * told the new one. Checked on the read and again in the update itself (`notBeingCollected`), so either the claim or
 * the change comes first, never both.
 */
const COLLECTING_MS = 10 * 60_000;
function beingCollected(r: Row, now: Date): boolean {
  return r.last_attempt_at !== null && Date.parse(r.last_attempt_at) > now.getTime() - COLLECTING_MS;
}
const notBeingCollected = (now: Date) => `last_attempt_at.is.null,last_attempt_at.lt.${new Date(now.getTime() - COLLECTING_MS).toISOString()}`;

/** The guarded update matched nothing: a collection that started after the read ("busy"), or the row changed. */
async function lostTo(db: Db, userId: string, id: string, now: Date): Promise<"busy" | "moved"> {
  const r = await ownRow(db, userId, id).catch(() => null);
  return r && beingCollected(r, now) ? "busy" : "moved";
}

async function audit(userId: string, action: string, id: string, details: Record<string, unknown>): Promise<boolean> {
  try {
    await logAudit({ actorUserId: userId, action, entityType: "recurring_donation", entityId: id, details });
    return true;
  } catch (e) {
    console.error("[card-charge-choice] audit not written", action, id, e instanceof Error ? e.message : e);
    return false;
  }
}

/** Agree to today's card charge: `seenTotalCents` is the new monthly amount the donor was shown. */
export async function agreeToNewCardCharge(userId: string, id: string, seenTotalCents: number, via: ChoiceVia, now = new Date()): Promise<ChoiceOutcome> {
  try {
    const db = createAdminClient();
    const r = await ownRow(db, userId, id);
    if (!r) return { ok: false, reason: "gone" };
    const offer = offerFor(r);
    if (!offer) return { ok: false, reason: "nothing" };
    if (offer.newTotalCents !== seenTotalCents) return { ok: false, reason: "moved" };
    if (beingCollected(r, now)) return { ok: false, reason: "busy" };
    // Only if it is still exactly as read: covering, with the charge they agreed to before.
    const { data, error } = await db
      .from("recurring_donations")
      .update({ card_charge_cents: offer.todayChargeCents, card_charge_changed_at: null })
      .eq("id", id)
      .eq("covers_card_charge", true)
      .or(notBeingCollected(now))
      .eq("card_charge_cents", offer.agreedChargeCents)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return { ok: false, reason: await lostTo(db, userId, id, now) };
    const logged = await audit(userId, AGREED_ACTION, id, { from_cents: offer.agreedChargeCents, to_cents: offer.todayChargeCents, monthly_total_cents: offer.newTotalCents, via });
    return done("agreed", r, offer.newTotalCents, logged);
  } catch (e) {
    console.error("[card-charge-choice] agree", e instanceof Error ? e.message : e);
    return { ok: false, reason: "error" };
  }
}

/**
 * Stop covering the card charge: from the next payment the donor pays the gift and contribution, and the charity pays
 * the card charge. `seenTotalCents` is that amount, as the question showed it. Only offered while the charge has
 * changed (the question above), so it is refused otherwise.
 */
export async function stopCoveringCardCharge(userId: string, id: string, seenTotalCents: number, via: ChoiceVia, now = new Date()): Promise<ChoiceOutcome> {
  try {
    const db = createAdminClient();
    const r = await ownRow(db, userId, id);
    if (!r) return { ok: false, reason: "gone" };
    const offer = offerFor(r);
    if (!offer) return { ok: false, reason: "nothing" };
    if (offer.withoutCoverTotalCents !== seenTotalCents) return { ok: false, reason: "moved" };
    if (beingCollected(r, now)) return { ok: false, reason: "busy" };
    const { data, error } = await db
      .from("recurring_donations")
      .update({ covers_card_charge: false, card_charge_cents: null, card_charge_changed_at: null })
      .eq("id", id)
      .eq("covers_card_charge", true)
      .or(notBeingCollected(now))
      .eq("card_charge_cents", offer.agreedChargeCents)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return { ok: false, reason: await lostTo(db, userId, id, now) };
    await audit(userId, STOPPED_ACTION, id, { from_cents: offer.agreedChargeCents, monthly_total_cents: offer.withoutCoverTotalCents, via });
    return done("stopped", r, offer.withoutCoverTotalCents);
  } catch (e) {
    console.error("[card-charge-choice] stop", e instanceof Error ? e.message : e);
    return { ok: false, reason: "error" };
  }
}

/**
 * Undo an agreement made in the last hour, by this donor: the charge goes back to the one agreed before (read from the
 * audit log), and the monthly donation is flagged again when today's rates differ from it. Only while the charge is
 * still the one they just agreed to, and only their latest agreement.
 */
export async function undoAgreedCardCharge(userId: string, id: string, via: ChoiceVia, now = new Date()): Promise<ChoiceOutcome> {
  try {
    const db = createAdminClient();
    const r = await ownRow(db, userId, id);
    if (!r) return { ok: false, reason: "gone" };
    const { data: rows, error: readError } = await db
      .from("audit_log")
      .select("action, actor_user_id, details, created_at")
      .eq("entity_id", id)
      .eq("entity_type", "recurring_donation")
      .in("action", [AGREED_ACTION, UNDONE_ACTION, STOPPED_ACTION])
      .order("created_at", { ascending: false })
      .limit(1);
    if (readError) throw new Error(readError.message);
    const last = rows?.[0] as { action: string; actor_user_id: string | null; details: Record<string, unknown> | null; created_at: string } | undefined;
    if (!last || last.action !== AGREED_ACTION || last.actor_user_id !== userId) return { ok: false, reason: "too_late" };
    if (now.getTime() - Date.parse(last.created_at) > UNDO_WINDOW_MS) return { ok: false, reason: "too_late" };
    const from = savedCardChargeCents(last.details?.from_cents);
    const to = savedCardChargeCents(last.details?.to_cents);
    if (from === null || to === null || r.covers_card_charge !== true || savedCardChargeCents(r.card_charge_cents) !== to) return { ok: false, reason: "too_late" };
    if (beingCollected(r, now)) return { ok: false, reason: "busy" };
    const today = todayChargeOf(r);
    const { data, error } = await db
      .from("recurring_donations")
      .update({ card_charge_cents: from, card_charge_changed_at: today !== null && today !== from ? now.toISOString() : null })
      .eq("id", id)
      .eq("covers_card_charge", true)
      .or(notBeingCollected(now))
      .eq("card_charge_cents", to)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return { ok: false, reason: await lostTo(db, userId, id, now) };
    const total = Number(r.amount_cents) + Number(r.contribution_cents ?? 0) + from;
    await audit(userId, UNDONE_ACTION, id, { from_cents: to, to_cents: from, monthly_total_cents: total, via });
    return done("undone", r, total);
  } catch (e) {
    console.error("[card-charge-choice] undo", e instanceof Error ? e.message : e);
    return { ok: false, reason: "error" };
  }
}
