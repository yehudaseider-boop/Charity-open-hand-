/**
 * The card charge a monthly donor agreed to (Yehuda, 07/12/2026). A donor who covers the card charge agrees to an
 * amount such as "R196 a month": the gift plus the card charge of that day. That charge, in cents, is saved on the
 * monthly donation when they agree (`card_charge_cents`), and every month collects that same amount. If the rates in
 * platform.ts later change, what they pay does not change silently: the saved amount is still collected, and the
 * monthly donation is flagged (`card_charge_changed_at`) so they can be asked to agree again.
 *
 * Both columns come with migration 20261207000011_monthly_agreed_card_charge.sql. Until it has run (and for monthly
 * donations set up before it), there is no saved charge and today's charge is collected, as before.
 */
import { agreedMonthlyCardCharge, type CardChargeRates } from "@/lib/fees";
import { cardChargeRates, monthlyCardCharge } from "./card-charge";

/** The columns this reads, added by the migration above: read with a fallback until it has run. */
export const AGREED_CHARGE_COLUMNS = "card_charge_cents, card_charge_changed_at";

export type ChargeRow = {
  amount_cents: number | string;
  contribution_cents?: number | string | null;
  covers_card_charge?: boolean | null;
  /** The card charge saved when the donor agreed; missing or null for older monthly donations. */
  card_charge_cents?: number | string | null;
};

/**
 * What this monthly donation collects for the card charge each month: the saved one when there is one, otherwise
 * today's (worked out on the gift and the contribution, as before). `rateChanged`: today's rates would give another
 * charge than the one agreed (never when no rates are known). `ratesKnown`: false when there are no rates to compare
 * with, so a stored flag is neither set nor cleared.
 */
export function monthlyChargeOf(r: ChargeRow, rates: CardChargeRates | null = cardChargeRates()): { cents: number; rateChanged: boolean; ratesKnown: boolean } {
  const today = todayChargeOf(r, rates);
  return { ...agreedMonthlyCardCharge(today, r.covers_card_charge === true, r.card_charge_cents), ratesKnown: today !== null };
}

/**
 * The card charge today's rates give this monthly donation: 0 when it isn't covered, null when no rates are known
 * (blank, another gateway's, or Givezy pays the charge). Unknown is not "changed": nothing can be compared.
 */
export function todayChargeOf(r: ChargeRow, rates: CardChargeRates | null = cardChargeRates()): number | null {
  if (r.covers_card_charge !== true) return 0;
  if (!rates) return null;
  return monthlyCardCharge(Number(r.amount_cents), Number(r.contribution_cents ?? 0), true, rates);
}

/**
 * Show "the card charge has changed since you agreed" for this monthly donation: compared live with today's rates when
 * they are known, so the answer is right even before the monthly run has written the flag (it only writes it for one
 * that is due). With no rates known, the flag stored when they last were is used.
 */
export function chargeChangedNow(r: ChargeRow & { card_charge_changed_at?: string | null }, rates: CardChargeRates | null = cardChargeRates()): boolean {
  if (r.covers_card_charge !== true) return false;
  const charge = monthlyChargeOf(r, rates);
  if (charge.ratesKnown) return charge.rateChanged;
  return savedChargeFlagged(r);
}

const savedChargeFlagged = (r: { card_charge_cents?: unknown; card_charge_changed_at?: string | null }) =>
  typeof r.card_charge_changed_at === "string" && r.card_charge_changed_at !== "" && r.card_charge_cents !== null && r.card_charge_cents !== undefined;

/**
 * The flag to write: set (from now) when today's rates give another charge than the one agreed, cleared when they
 * match again, or null when the flag already says so (nothing to write). With no rates known (`ratesKnown` false)
 * nothing is written: an existing flag stays as it is, since nothing could be compared.
 */
export function chargeFlagPatch(rateChanged: boolean, flaggedAt: string | null | undefined, now: Date, ratesKnown = true): { card_charge_changed_at: string | null } | null {
  if (!ratesKnown) return null;
  const flagged = typeof flaggedAt === "string" && flaggedAt !== "";
  if (rateChanged && !flagged) return { card_charge_changed_at: now.toISOString() };
  if (!rateChanged && flagged) return { card_charge_changed_at: null };
  return null;
}

/**
 * The database (or PostgREST) doesn't have this file's columns yet: their migration hasn't run there. Only a "no such
 * column" answer that names one of them counts; any other error (another missing column, a dropped connection) is
 * not this, and is never hidden by a read or write without them.
 */
export function isMissingColumnError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  const text = typeof message === "string" ? message : "";
  if (!/card_charge_(cents|changed_at)/.test(text)) return false;
  return code === "42703" || code === "PGRST204" || /does not exist|could not find|schema cache/i.test(text);
}

type InsertDb = { from(table: "recurring_donations"): { insert(row: Record<string, unknown>): PromiseLike<{ error: unknown }> } };

/**
 * Create the monthly donation, saving the card charge the donor agreed to when they cover it. Before the migration
 * has run, the database has no column for it: the row is saved without it (today's behaviour), so taking a monthly
 * donation never stops for want of it.
 */
export async function insertMonthlyWithAgreedCharge(db: InsertDb, row: Record<string, unknown>, cardChargeCents: number): Promise<{ error: unknown }> {
  if (!(cardChargeCents > 0)) return db.from("recurring_donations").insert(row);
  if (!Number.isSafeInteger(cardChargeCents)) throw new Error("The card charge must be whole cents.");
  const first = await db.from("recurring_donations").insert({ ...row, card_charge_cents: cardChargeCents });
  if (!first.error || !isMissingColumnError(first.error)) return first;
  console.warn("[monthly] the agreed card charge isn't saved yet: its database change hasn't run (20261207000011)");
  return db.from("recurring_donations").insert(row);
}
