/**
 * Monthly donations Admin, Payments lists for a person (07/12/2026):
 * - held for a dispute: the donor can't resume one until Givezy releases it;
 * - card charge changed since the donor agreed: the agreed amount is still collected, and the donor has been told
 *   "Givezy will ask you before that changes", so someone has to ask them.
 * What each shows is what the donor actually pays a month: the gift, the contribution and the card charge they agreed
 * to (today's for a monthly donation set up before that was saved). The agreed charge's columns come with migration
 * 20261207000011: until it has run, the held list is read without them and the changed list is empty (nothing can be
 * flagged before then).
 */
import { AGREED_CHARGE_COLUMNS, isMissingColumnError, monthlyChargeOf, todayChargeOf } from "@/lib/donations/agreed-card-charge";

type Charity = { name_en?: string } | { name_en?: string }[] | null;
type Donor = { email?: string | null; first_name?: string | null; last_name?: string | null; organisation_name?: string | null; donor_type?: string | null; erased_at?: string | null };
type Row = {
  id: string;
  amount_cents: number | string;
  contribution_cents: number | string | null;
  covers_card_charge?: boolean | null;
  card_charge_cents?: number | string | null;
  card_charge_changed_at?: string | null;
  paused_at?: string | null;
  charities: Charity;
  donors?: Donor | Donor[] | null;
};
type Answer = { data: unknown; error: unknown };
/** The database client, as far as these reads need it. */
export type AttentionDb = {
  from(table: "recurring_donations"): {
    select(columns: string): {
      eq(column: string, value: unknown): { not(column: string, op: string, value: null): { order(column: string): { limit(n: number): PromiseLike<Answer> } } };
      in(column: string, values: unknown[]): { not(column: string, op: string, value: null): { order(column: string): { limit(n: number): PromiseLike<Answer> } } };
    };
  };
};

export type HeldMonthly = { id: string; charity: string; pausedAt: string | null; monthCents: number };
export type ChargeChangedMonthly = {
  id: string;
  charity: string;
  donor: string;
  email: string | null;
  /** What each month collects, as agreed: gift + contribution + the agreed card charge. */
  monthCents: number;
  agreedChargeCents: number;
  /** The card charge today's rates would give. */
  todayChargeCents: number;
  since: string;
};

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const charityName = (c: Charity) => one(c)?.name_en ?? "Charity";
const monthOf = (r: Row) => Number(r.amount_cents) + Number(r.contribution_cents ?? 0) + monthlyChargeOf(r).cents;

/** The donor's name as Givezy would greet them: the organisation for a company or trust, else first and last name. */
export function donorName(d: Donor | null): string {
  if (!d) return "Donor";
  if (d.erased_at) return "Erased donor";
  const org = d.organisation_name?.trim();
  if (d.donor_type && d.donor_type !== "individual" && org) return org;
  const name = [d.first_name, d.last_name].map((x) => x?.trim()).filter(Boolean).join(" ");
  return name || org || "Donor";
}

/** Paused monthly donations Givezy holds for a dispute, oldest pause first. */
export async function loadHeldMonthly(db: AttentionDb): Promise<HeldMonthly[]> {
  const read = (extra: string) =>
    db.from("recurring_donations").select(`id, amount_cents, contribution_cents, covers_card_charge, paused_at, charities(name_en)${extra}`).eq("status", "paused").not("held_reason", "is", null).order("paused_at").limit(200);
  let r = await read(", card_charge_cents");
  if (r.error && isMissingColumnError(r.error)) r = await read("");
  if (r.error) throw r.error;
  return ((r.data ?? []) as Row[]).map((m) => ({ id: m.id, charity: charityName(m.charities), pausedAt: m.paused_at ?? null, monthCents: monthOf(m) }));
}

/** Active or paused monthly donations whose card charge changed since the donor agreed, longest flagged first. */
export async function loadChargeChanged(db: AttentionDb): Promise<ChargeChangedMonthly[]> {
  const r = await db
    .from("recurring_donations")
    .select(`id, amount_cents, contribution_cents, covers_card_charge, ${AGREED_CHARGE_COLUMNS}, charities(name_en), donors(email, first_name, last_name, organisation_name, donor_type, erased_at)`)
    .in("status", ["active", "paused"])
    .not("card_charge_changed_at", "is", null)
    .order("card_charge_changed_at")
    .limit(200);
  // Before its migration has run nothing can have been flagged.
  if (r.error && isMissingColumnError(r.error)) return [];
  if (r.error) throw r.error;
  return ((r.data ?? []) as Row[]).filter((m) => typeof m.card_charge_changed_at === "string" && m.card_charge_changed_at !== "").map((m) => {
    const d = one(m.donors);
    return {
      id: m.id,
      charity: charityName(m.charities),
      donor: donorName(d),
      email: d && !d.erased_at ? (d.email ?? null) : null,
      monthCents: monthOf(m),
      agreedChargeCents: monthlyChargeOf(m).cents,
      todayChargeCents: todayChargeOf(m),
      since: String(m.card_charge_changed_at),
    };
  });
}
