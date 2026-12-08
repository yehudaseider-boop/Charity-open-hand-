/**
 * Monthly donations Admin, Payments lists for a person (07/12/2026):
 * - held for a dispute: the donor can't resume one until Givezy releases it;
 * - card charge changed since the donor agreed: the agreed amount is still collected, and the donor has been told
 *   "Givezy will ask you before that changes", so someone has to ask them.
 * What each shows is what the donor actually pays a month: the gift, the contribution and the card charge they agreed
 * to (today's for a monthly donation set up before that was saved). The agreed charge's columns come with migration
 * 20261207000011: until it has run, the held list is read without them and the changed list is empty (no charge is
 * saved before then, so none can have changed).
 */
import { AGREED_CHARGE_COLUMNS, chargeChangedNow, isMissingColumnError, monthlyChargeOf, todayChargeOf } from "@/lib/donations/agreed-card-charge";
import { cardChargeRates } from "@/lib/donations/card-charge";
import { savedCardChargeCents, type CardChargeRates } from "@/lib/fees";

type Charity = { name_en?: string } | { name_en?: string }[] | null;
type Donor = { email?: string | null; first_name?: string | null; last_name?: string | null; organisation_name?: string | null; donor_type?: string | null; erased_at?: string | null };
type Row = {
  id: string;
  status?: string;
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
/** A read, as far as these need it: each filter gives the same kind of read back, and it is awaited for its answer. */
type Query = PromiseLike<Answer> & {
  eq(column: string, value: unknown): Query;
  in(column: string, values: unknown[]): Query;
  not(column: string, op: string, value: null): Query;
  order(column: string): Query;
  limit(n: number): Query;
  range(from: number, to: number): Query;
};
/** The database client, as far as these reads need it. */
export type AttentionDb = { from(table: "recurring_donations"): { select(columns: string): Query } };

export type HeldMonthly = { id: string; charity: string; pausedAt: string | null; monthCents: number };
export type ChargeChangedMonthly = {
  id: string;
  charity: string;
  donor: string;
  email: string | null;
  /** What each month collects, as agreed: gift + contribution + the agreed card charge. */
  monthCents: number;
  agreedChargeCents: number;
  /** The card charge today's rates would give; null when no rates are known (then only flagged ones are listed). */
  todayChargeCents: number | null;
  /** When the monthly run first noticed it; null when only today's comparison shows it (not yet due since). */
  since: string | null;
};
export type ChargeChangedList = {
  list: ChargeChangedMonthly[];
  /** False when no card-charge rates are known: nothing can be compared, so only those flagged earlier are listed. */
  ratesKnown: boolean;
  /** Only the first CHECKED_AT_MOST monthly donations were read: there may be more, not listed or counted here. */
  mayBeMore: boolean;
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

const PAGE = 1000;
const MOST_PAGES = 50;
/** How many monthly donations the changed list checks at most, so the page always loads. */
export const CHECKED_AT_MOST = PAGE * MOST_PAGES;

/**
 * Active or paused monthly donations whose card charge changed since the donor agreed, longest known first. Compared
 * live: every covered one with a saved charge, today's charge against the agreed one, so a paused one, or one not due
 * since the rates changed, is listed too, even before the hourly card charge check has written the flag. With no rates known
 * nothing can be compared, and the flag written while they were is used instead.
 */
export async function loadChargeChanged(db: AttentionDb, rates: CardChargeRates | null = cardChargeRates()): Promise<ChargeChangedList> {
  const found: Row[] = [];
  let mayBeMore = false;
  for (let page = 0; page < MOST_PAGES; page++) {
    const r = await db
      .from("recurring_donations")
      .select(`id, status, amount_cents, contribution_cents, covers_card_charge, ${AGREED_CHARGE_COLUMNS}, charities(name_en), donors(email, first_name, last_name, organisation_name, donor_type, erased_at)`)
      .in("status", ["active", "paused"])
      .eq("covers_card_charge", true)
      .not("card_charge_cents", "is", null)
      .order("id")
      .range(page * PAGE, page * PAGE + PAGE - 1);
    // Before its migration has run no charge is saved, so none can have changed.
    if (r.error && isMissingColumnError(r.error)) return { list: [], ratesKnown: rates !== null, mayBeMore: false };
    if (r.error) throw r.error;
    const rows = (r.data ?? []) as Row[];
    found.push(...rows);
    if (rows.length < PAGE) break;
    // A full last page: the read stopped at the limit, not at the end, so never say the list is complete.
    if (page === MOST_PAGES - 1) mayBeMore = true;
  }
  const flagged = (m: Row) => (typeof m.card_charge_changed_at === "string" && m.card_charge_changed_at !== "" ? m.card_charge_changed_at : null);
  const list = found
    .filter((m) => (m.status === "active" || m.status === "paused") && m.covers_card_charge === true && savedCardChargeCents(m.card_charge_cents) !== null)
    .filter((m) => chargeChangedNow(m, rates))
    .map((m) => {
      const d = one(m.donors);
      return {
        id: m.id,
        charity: charityName(m.charities),
        donor: donorName(d),
        email: d && !d.erased_at ? (d.email ?? null) : null,
        monthCents: Number(m.amount_cents) + Number(m.contribution_cents ?? 0) + monthlyChargeOf(m, rates).cents,
        agreedChargeCents: monthlyChargeOf(m, rates).cents,
        todayChargeCents: todayChargeOf(m, rates),
        since: flagged(m),
      };
    })
    // Longest known first; those only today's comparison shows come last.
    .sort((a, b) => (a.since === b.since ? 0 : a.since === null ? 1 : b.since === null ? -1 : a.since < b.since ? -1 : 1));
  return { list, ratesKnown: rates !== null, mayBeMore };
}

/**
 * The line at the top: how many things need a look. When the card-charge list stopped at its limit there may be more
 * than it counted, so it says "at least" (or that not everything was checked), never a number that understates.
 */
export function attentionLine(count: number, mayBeMore: boolean): string {
  if (count === 0 && mayBeMore) return `Nothing found, but not every monthly donation's card charge was checked: only the first ${formatCount(CHECKED_AT_MOST)}. See below.`;
  if (count === 0) return "Nothing is stuck. All payments are settled.";
  const things = `${count} ${count === 1 ? "thing needs" : "things need"} a look below.`;
  return mayBeMore ? `At least ${things} Not every monthly donation's card charge was checked.` : things;
}

/** A count with a space between thousands, as SA English writes it (50 000). */
export function formatCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
