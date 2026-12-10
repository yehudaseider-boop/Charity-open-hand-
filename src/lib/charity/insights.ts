/**
 * Plain insights for a charity's overview, worked out from what we already store (16/10/2026).
 * From Givelify's "giving styles" and Pushpay's donor stages, kept to simple rules a treasurer can
 * check by hand. Pure functions: no database, no clock (the caller passes "now").
 */
import type { MonthlyRow } from "./dashboard";
import { countsAsGift, leftCents } from "@/lib/donations/what-is-left";

const DAY = 86_400_000;

/** A first gift this recent makes someone a new donor (Givelify keeps donors "new" for four weeks). */
export const NEW_DONOR_DAYS = 30;
/** No gift for this long makes someone lapsed. Our own choice: Pushpay uses 120 days, Givelify 12 months. */
export const LAPSED_DAYS = 180;
/** How far back "recently ended" and "recently paused" monthly donations look. */
export const RECENT_DAYS = 30;

export type DonorGroup = "new" | "repeat" | "once" | "lapsed";

/** "6 months", "90 days", "1 year": how a charity's lapsed period reads. */
export function lapsedPeriodText(days: number): string {
  if (days % 365 === 0) return days === 365 ? "year" : `${days / 365} years`;
  if (days % 30 === 0 && days >= 60) return `${days / 30} months`;
  return `${days} days`;
}

/** The groups, with hints in this charity's own lapsed period (default 180 days, "6 months"). */
export function donorGroupsFor(lapsedDays: number = LAPSED_DAYS): { key: DonorGroup; label: string; hint: string }[] {
  const period = lapsedPeriodText(lapsedDays);
  return [
    { key: "new", label: "New", hint: `First donation in the last ${NEW_DONOR_DAYS} days` },
    { key: "repeat", label: "Coming back", hint: `Gave more than once, and in the last ${period}` },
    { key: "once", label: "Gave once", hint: `One donation, in the last ${period}` },
    { key: "lapsed", label: "Lapsed", hint: `Nothing in the last ${period}` },
  ];
}

export const donorGroups = donorGroupsFor(LAPSED_DAYS);

export function isDonorGroup(s: unknown): s is DonorGroup {
  return typeof s === "string" && donorGroups.some((g) => g.key === s);
}

type DonorFacts = { donation_count: number; first_paid_at: string; last_paid_at: string };

/** Each donor is in exactly one group. */
export function donorGroup(d: DonorFacts, now: Date, lapsedDays: number = LAPSED_DAYS): DonorGroup {
  const t = now.getTime();
  if (t - new Date(d.last_paid_at).getTime() > lapsedDays * DAY) return "lapsed";
  if (t - new Date(d.first_paid_at).getTime() <= NEW_DONOR_DAYS * DAY) return "new";
  return d.donation_count >= 2 ? "repeat" : "once";
}

export function countDonorGroups(donors: DonorFacts[], now: Date, lapsedDays: number = LAPSED_DAYS): Record<DonorGroup, number> {
  const out: Record<DonorGroup, number> = { new: 0, repeat: 0, once: 0, lapsed: 0 };
  for (const d of donors) out[donorGroup(d, now, lapsedDays)] += 1;
  return out;
}

/** The donors who have given the most in total, highest first (ties: most gifts, then most recent). */
export function topDonors<T extends DonorFacts & { total_cents: number }>(donors: T[], n = 5): T[] {
  return [...donors]
    // Times compared as moments, not text, so this breaks ties exactly as the database does (review 10/12/2026).
    .sort((a, b) => b.total_cents - a.total_cents || b.donation_count - a.donation_count || Date.parse(b.last_paid_at) - Date.parse(a.last_paid_at))
    .slice(0, n);
}

export type MonthlyAttention = { retrying: number; pausedRecently: number; endedRecently: number; endedRecentlyCents: number };

/** Monthly donations that need a human: declined and being retried, or paused or ended in the last 30 days. */
export function monthlyAttention(rows: Pick<MonthlyRow, "status" | "retrying" | "paused_at" | "ended_at" | "amount_cents">[], now: Date): MonthlyAttention {
  const recent = (iso: string | null) => Boolean(iso) && now.getTime() - new Date(iso as string).getTime() <= RECENT_DAYS * DAY;
  const ended = rows.filter((r) => (r.status === "failed" || r.status === "cancelled") && recent(r.ended_at));
  return {
    retrying: rows.filter((r) => r.status === "active" && r.retrying).length,
    pausedRecently: rows.filter((r) => r.status === "paused" && recent(r.paused_at)).length,
    endedRecently: ended.length,
    endedRecentlyCents: ended.reduce((t, r) => t + Number(r.amount_cents), 0),
  };
}

/** A campaign whose last moment is within the next seven days. */
export function endsWithinAWeek(endsAt: string | null, now: Date): boolean {
  if (!endsAt) return false;
  const left = new Date(endsAt).getTime() - now.getTime();
  return left >= 0 && left <= 7 * DAY;
}

export type MonthTotal = { month: string; donationCount: number; amountCents: number; monthlyCents: number };

/**
 * The last `n` Johannesburg calendar months, oldest first, with months that had no gifts filled in
 * as zero, so the bars line up with the calendar. `todaySa` is today's date (yyyy-mm-dd) in Johannesburg.
 */
export function lastMonths(rows: MonthTotal[], todaySa: string, n = 12): MonthTotal[] {
  const byMonth = new Map(rows.map((r) => [r.month.slice(0, 7), r]));
  let [y, m] = todaySa.split("-").map(Number);
  const out: MonthTotal[] = [];
  for (let i = 0; i < n; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    const r = byMonth.get(key);
    out.push({ month: `${key}-01`, donationCount: r?.donationCount ?? 0, amountCents: r?.amountCents ?? 0, monthlyCents: r?.monthlyCents ?? 0 });
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return out.reverse();
}

export type MonthlyTrendPoint = { month: string; running: number; runningCents: number; started: number; stopped: number; paused: number };

/**
 * How monthly giving moved over the last `n` Johannesburg months, oldest first: the monthly donors still
 * giving at the end of each month (today, for this month), their combined monthly amount, how many began
 * that month, how many stopped or were cancelled and how many paused. Built from each monthly donation's own dates, so a
 * donor who is paused now counts as paused from the day they paused (when they resumed isn't recorded).
 */
export function monthlyTrend(
  rows: Pick<MonthlyRow, "status" | "amount_cents" | "started_at" | "paused_at" | "ended_at">[],
  todaySa: string,
  now: Date,
  n = 12,
): MonthlyTrendPoint[] {
  const months = lastMonths([], todaySa, n).map((m) => m.month.slice(0, 7));
  const startOf = (key: string) => Date.parse(`${key}-01T00:00:00+02:00`);
  const nextKey = (key: string) => {
    const [y, m] = key.split("-").map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  };
  const at = (iso: string | null) => (iso ? Date.parse(iso) : null);
  return months.map((key) => {
    const from = startOf(key);
    const to = startOf(nextKey(key));
    const cutoff = Math.min(to, now.getTime());
    let running = 0, runningCents = 0, started = 0, stopped = 0, pausedIn = 0;
    for (const r of rows) {
      const began = at(r.started_at);
      // Without a recorded date, a paused or stopped donor still isn't giving today, so the latest month agrees with the summary.
      const unknown = now.getTime() - 1;
      const ended = r.status === "failed" || r.status === "cancelled" ? (at(r.ended_at) ?? unknown) : null;
      const paused = r.status === "paused" ? (at(r.paused_at) ?? unknown) : null;
      if (began !== null && began >= from && began < to) started += 1;
      if (ended !== null && ended >= from && ended < to && ended !== unknown) stopped += 1;
      if (paused !== null && paused >= from && paused < to && paused !== unknown) pausedIn += 1;
      const live = began !== null && began < cutoff && (ended === null || ended >= cutoff) && (paused === null || paused >= cutoff);
      if (live) { running += 1; runningCents += Number(r.amount_cents); }
    }
    return { month: `${key}-01`, running, runningCents, started, stopped, paused: pausedIn };
  });
}

/** Gifts per donor as a one-decimal figure ("2.3"), rounded half up with whole numbers only. null when there are no donors. */
export function giftsPerDonor(gifts: number, donors: number): string | null {
  if (donors <= 0) return null;
  const tenths = Math.floor((gifts * 20 + donors) / (donors * 2));
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/**
 * Which donors give monthly right now: a donor with a running monthly donation is "active"; one whose
 * only monthly donation is paused is "paused". Built from the donor's own gifts (each monthly payment
 * carries its monthly donation's id) and the monthly donations' statuses.
 */
export function monthlyByDonor(
  gifts: { donor_id: string; recurring_id: string | null }[],
  monthly: Pick<MonthlyRow, "recurring_id" | "status">[],
): Map<string, "active" | "paused"> {
  const status = new Map(monthly.map((m) => [m.recurring_id, m.status]));
  const out = new Map<string, "active" | "paused">();
  for (const g of gifts) {
    const s = g.recurring_id ? status.get(g.recurring_id) : undefined;
    if (s === "active") out.set(g.donor_id, "active");
    else if (s === "paused" && out.get(g.donor_id) !== "active") out.set(g.donor_id, "paused");
  }
  return out;
}

/**
 * The figures `charity_receipt_progress` gives, counted from the gifts (the fallback before that function is on the
 * database, and the rules it copies): paid gifts that asked for a receipt, with a tax year and something left after
 * part refunds, for what is left. Newest year first.
 */
export function receiptCounts(
  gifts: { id: string; donor_id: string; tax_year: number | null; amount_cents: number; refunded_cents?: number | null; wants_18a: boolean; status: string }[],
  onIssuedReceipt: Set<string>,
): { taxYear: number; donors: number; receipted: number; waitingCents: number; gifts: number; giftsOnIssued: number; cents: number }[] {
  const years = new Map<number, { donors: Set<string>; waiting: Set<string>; waitingCents: number; gifts: number; giftsOnIssued: number; cents: number }>();
  for (const g of gifts) {
    if (!countsAsGift(g) || !g.wants_18a || g.tax_year === null) continue;
    const y = years.get(g.tax_year) ?? { donors: new Set<string>(), waiting: new Set<string>(), waitingCents: 0, gifts: 0, giftsOnIssued: 0, cents: 0 };
    const left = leftCents(g);
    y.donors.add(g.donor_id);
    y.gifts += 1;
    y.cents += left;
    if (onIssuedReceipt.has(g.id)) y.giftsOnIssued += 1;
    else {
      y.waiting.add(g.donor_id);
      y.waitingCents += left;
    }
    years.set(g.tax_year, y);
  }
  return [...years]
    .sort(([a], [b]) => b - a)
    .map(([taxYear, y]) => ({ taxYear, donors: y.donors.size, receipted: y.donors.size - y.waiting.size, waitingCents: y.waitingCents, gifts: y.gifts, giftsOnIssued: y.giftsOnIssued, cents: y.cents }));
}

export type ReceiptYear = {
  taxYear: number;
  /** The tax year that is still running: its receipts come after it ends. */
  current: boolean;
  /** Donors who asked for an s18A receipt for a paid gift that year. */
  donors: number;
  /** Of those, donors with every such gift on an issued receipt. */
  receipted: number;
  /** Paid gifts that asked for a receipt and are not on an issued receipt yet. */
  waitingCents: number;
};

/**
 * s18A progress per tax year, newest first: who asked for a receipt and who has one. Only paid gifts
 * count (a refunded gift needs no receipt), each for what is left after part refunds, as on the receipt; a gift
 * refunded in full in parts needs no receipt either (code review 20/11/2026). `onIssuedReceipt` holds the ids of
 * gifts on an issued receipt.
 */
export function receiptProgress(
  gifts: { id: string; donor_id: string; tax_year: number | null; amount_cents: number; refunded_cents?: number | null; wants_18a: boolean; status: string }[],
  onIssuedReceipt: Set<string>,
  currentTaxYear: number,
): ReceiptYear[] {
  return receiptCounts(gifts, onIssuedReceipt).map(({ taxYear, donors, receipted, waitingCents }) => ({ taxYear, current: taxYear >= currentTaxYear, donors, receipted, waitingCents }));
}
