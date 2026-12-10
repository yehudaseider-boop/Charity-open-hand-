/**
 * The Donations page's totals for whatever the filters match: gifts and their Rand (what is left after part refunds),
 * refunds and chargebacks, and donors. Whole cents, no floats.
 */
import type { createClient } from "@/lib/supabase/server";
import { readAllPages } from "./read-pages";
import { applyDonationFilters, donationTotalsArgs, type DonationFilters } from "./donation-filters";
import { isMissingFunctionNamed } from "./keeping-donors-queries";
import { countsAsGift, leftCents, partRefundedCents, refundedInParts } from "@/lib/donations/what-is-left";

type Db = Awaited<ReturnType<typeof createClient>>;

export type Totals = { paidCents: number; paidCount: number; reversedCents: number; reversedCount: number; donorCount: number };

/**
 * Totals of every donation the filters match, read in pages (whole cents, no floats). A paid gift counts what is
 * left after part refunds, and part refunds count as refunded; a gift refunded in full in parts is a refund, not a
 * gift (code review 20/11/2026).
 */
export async function loadTotals(supabase: Db, charityId: string, filters: DonationFilters): Promise<Totals> {
  // Added up in the database since 10/12/2026 (charity_donation_totals reads the same rows as the person asking), so a
  // big charity's gifts are no longer read on every view. Until it is on the database, the gifts are read and added up
  // here. A refusal or any other error is never taken for "not there yet".
  const answer = await supabase.rpc("charity_donation_totals", donationTotalsArgs(charityId, filters));
  if (!answer.error) return totalsFromDatabase(answer.data);
  if (!isMissingFunctionNamed(answer.error, "charity_donation_totals")) throw new Error(answer.error.message);
  return addUpTotals(supabase, charityId, filters);
}

/** The database's answer as page totals. Anything that is not a whole, non-negative number is refused. */
export function totalsFromDatabase(data: unknown): Totals {
  const r = (data ?? null) as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error("The donation totals came back empty.");
  const whole = (k: string) => {
    const v = Number(r[k]);
    if (!Number.isSafeInteger(v) || v < 0) throw new Error("The donation totals came back unreadable.");
    return v;
  };
  return { paidCents: whole("paid_cents"), paidCount: whole("paid_count"), reversedCents: whole("reversed_cents"), reversedCount: whole("reversed_count"), donorCount: whole("donor_count") };
}

/** The totals added up from the gifts themselves: the fallback, and the rules the database follows. */
async function addUpTotals(supabase: Db, charityId: string, filters: DonationFilters): Promise<Totals> {
  const t: Totals = { paidCents: 0, paidCount: 0, reversedCents: 0, reversedCount: 0, donorCount: 0 };
  const donors = new Set<string>();
  // Read four batches of 1 000 side by side (23/11/2026: one after another, 20 000 gifts took 1.5 to 2.2 seconds).
  type Row = { id: string; donor_id: string; status: string; amount_cents: number | string; refunded_cents: number | string | null };
  const rows = await readAllPages<Row>((from, to, count) =>
    applyDonationFilters(
      supabase
        .from("charity_donations")
        .select("id, donor_id, status, amount_cents, refunded_cents", count ? { count: "exact" } : undefined)
        .eq("charity_id", charityId)
        .order("id")
        .range(from, to),
      filters,
    ) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null; count?: number | null }>,
  );
  {
    for (const r of rows) {
      if (countsAsGift(r)) {
        t.paidCents += leftCents(r);
        t.paidCount++;
        donors.add(r.donor_id as string);
        if (partRefundedCents(r) > 0) t.reversedCents += partRefundedCents(r);
      } else if (refundedInParts(r)) {
        t.reversedCents += partRefundedCents(r);
        t.reversedCount++;
      } else if (r.status === "refunded" || r.status === "charged_back") {
        t.reversedCents += Number(r.amount_cents);
        t.reversedCount++;
      }
    }
  }
  t.donorCount = donors.size;
  return t;
}
