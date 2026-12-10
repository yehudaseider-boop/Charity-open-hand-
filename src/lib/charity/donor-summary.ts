/**
 * The Overview's donor figures (10/12/2026): how many donors and gifts, the donor groups, the top donors and the donors
 * whose first gift is recent enough to thank. The database works them out (charity_donor_summary, migration
 * 20261210000007); summariseDonors is the same thing worked out from the whole list, for a database without that
 * function yet, and for the tests that compare the two. Pure: no database, no clock.
 */
import type { DonorRow } from "./dashboard-queries";
import { countDonorGroups, NEW_DONOR_DAYS, topDonors, type DonorGroup } from "./insights";

export type DonorSummary = {
  donorCount: number;
  giftCount: number;
  groups: Record<DonorGroup, number>;
  /** The donors who have given the most, highest first. */
  top: DonorRow[];
  /** Donors whose first gift is on or after `recentSince`, newest first. */
  recent: DonorRow[];
};

export const TOP_DONORS = 5;

export function summariseDonors(donors: DonorRow[], now: Date, lapsedDays: number, recentSince: Date): DonorSummary {
  const since = recentSince.getTime();
  return {
    donorCount: donors.length,
    giftCount: donors.reduce((t, d) => t + d.donation_count, 0),
    groups: countDonorGroups(donors, now, lapsedDays),
    top: topDonors(donors, TOP_DONORS),
    recent: donors
      .filter((d) => new Date(d.first_paid_at).getTime() >= since)
      .sort((a, b) => b.first_paid_at.localeCompare(a.first_paid_at) || a.donor_id.localeCompare(b.donor_id)),
  };
}

/** The database function's arguments for the same figures. */
export function donorSummaryArgs(charityId: string, now: Date, lapsedDays: number, recentSince: Date) {
  return {
    p_charity_id: charityId,
    p_now: now.toISOString(),
    p_lapsed_days: lapsedDays,
    p_new_days: NEW_DONOR_DAYS,
    p_recent_since: recentSince.toISOString(),
    p_top: TOP_DONORS,
  };
}

const count = (v: unknown): number => {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new Error("The donor figures came back unreadable.");
  return n;
};

function row(v: unknown): DonorRow {
  const r = v as Partial<DonorRow> | null;
  if (!r || typeof r.donor_id !== "string" || typeof r.first_paid_at !== "string" || typeof r.last_paid_at !== "string") {
    throw new Error("The donor figures came back unreadable.");
  }
  return { ...(r as DonorRow), donation_count: count(r.donation_count), total_cents: count(r.total_cents) };
}

/** charity_donor_summary's answer, checked: anything missing or not a whole number is refused, never shown as 0. */
export function donorSummaryFromDatabase(data: unknown): DonorSummary {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("The donor figures came back empty.");
  const g = d.groups as Record<string, unknown> | null;
  if (!g || typeof g !== "object" || !Array.isArray(d.top) || !Array.isArray(d.recent)) throw new Error("The donor figures came back unreadable.");
  return {
    donorCount: count(d.donor_count),
    giftCount: count(d.gift_count),
    groups: { new: count(g.new), repeat: count(g.repeat), once: count(g.once), lapsed: count(g.lapsed) },
    top: d.top.map(row),
    recent: d.recent.map(row),
  };
}
