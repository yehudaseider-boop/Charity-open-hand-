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
import { agreedMonthlyCardCharge } from "@/lib/fees";
import { monthlyCardCharge } from "./card-charge";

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
 * charge than the one agreed.
 */
export function monthlyChargeOf(r: ChargeRow): { cents: number; rateChanged: boolean } {
  return agreedMonthlyCardCharge(todayChargeOf(r), r.covers_card_charge === true, r.card_charge_cents);
}

/** The card charge today's rates give this monthly donation (0 when not covered or no rates are known). */
export function todayChargeOf(r: ChargeRow): number {
  return r.covers_card_charge === true ? monthlyCardCharge(Number(r.amount_cents), Number(r.contribution_cents ?? 0), true) : 0;
}

/**
 * The flag to write: set (from now) when today's rates give another charge than the one agreed, cleared when they
 * match again, or null when the flag already says so (nothing to write).
 */
export function chargeFlagPatch(rateChanged: boolean, flaggedAt: string | null | undefined, now: Date): { card_charge_changed_at: string | null } | null {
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
