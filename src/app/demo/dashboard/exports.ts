import { centsToPlain } from "@/lib/csv";
import { formatDate, taxYearRange } from "@/lib/dates";
import { NO_NEWS_LABEL } from "@/lib/charity/appeals-rules";
import { SALESFORCE_HEADER, salesforceRows } from "@/lib/charity/salesforce-export";
import type { DonorRow } from "@/lib/charity/dashboard-queries";
import { demoDonorIndex } from "./care";
import { donorFacts, type DemoData } from "./data";
import { monthOf, saDay } from "./sample";

/**
 * The demo's downloads (review 04/12/2026: "Try the full dashboard" had no Donors or Annual report downloads): the
 * same columns as a charity's own files, filled from the demo's made-up donors and gifts. Nothing real is ever read.
 * Pure: the routes in ./export turn these into files.
 */

/** The same columns as the real donors download (src/app/charity-admin/[id]/export/donors/route.ts). */
export const DEMO_DONORS_HEADER = ["Donor", "Donor type", "Email", "Phone", "Donations", "Total (R)", "First donation", "Last donation", "s18A receipt requested", "Anonymous publicly", NO_NEWS_LABEL];

/** The demo's donors who asked for no news or appeals: the same few the Email donors page leaves out. */
function demoNoNews(data: DemoData): Set<string> {
  return new Set(donorFacts(data).filter((f) => demoDonorIndex(f.donor_id) % 23 === 5).map((f) => f.email.toLowerCase()));
}

/** Largest total first, then the latest gift, as the real list is ordered. */
function sortedFacts(data: DemoData) {
  return donorFacts(data).sort((a, b) => b.total_cents - a.total_cents || b.last_paid_at.localeCompare(a.last_paid_at));
}

export function demoDonorsTable(data: DemoData): (string | number)[][] {
  const stopped = demoNoNews(data);
  return sortedFacts(data).map((d) => [
    d.display_name,
    d.donor_type,
    d.email,
    "",
    d.donation_count,
    centsToPlain(d.total_cents),
    formatDate(d.first_paid_at),
    formatDate(d.last_paid_at),
    d.wants_18a ? "Yes" : "No",
    "No",
    stopped.has(d.email.toLowerCase()) ? "Yes" : "No",
  ]);
}

export function demoSalesforce(data: DemoData): { header: string[]; rows: string[][] } {
  return { header: SALESFORCE_HEADER, rows: salesforceRows(sortedFacts(data) as unknown as DonorRow[], demoNoNews(data)) };
}

/** The annual report's figures for one tax year, in the real download's first rows (no donor details). */
export function demoReportRows(data: DemoData, year: number): (string | number)[][] {
  const { start, end } = taxYearRange(year);
  const inYear = data.gifts.filter((g) => saDay(g.paidAt) >= start && saDay(g.paidAt) <= end);
  const paid = inYear.filter((g) => g.status === "paid");
  const sum = (gs: typeof paid) => gs.reduce((t, g) => t + g.amountCents, 0);
  const donors = new Set(paid.map((g) => g.donorId));
  const months = [...new Set(paid.map((g) => monthOf(g.paidAt)))].sort();
  return [
    ["Raised (R)", centsToPlain(sum(paid))],
    ["Donations", paid.length],
    ["Average donation (R)", centsToPlain(paid.length ? Math.round(sum(paid) / paid.length) : 0)],
    ["Donors", donors.size],
    ["Monthly donations (R)", centsToPlain(sum(paid.filter((g) => g.recurringId)))],
    ["Once-off donations (R)", centsToPlain(sum(paid.filter((g) => !g.recurringId)))],
    ["Refunded or reversed (R)", centsToPlain(sum(inYear.filter((g) => g.status !== "paid")))],
    ["Donors who asked for an s18A receipt", new Set(paid.filter((g) => g.wants18a).map((g) => g.donorId)).size],
    ...months.map((m) => [`${m.slice(5, 7)}/${m.slice(0, 4)} (R)`, centsToPlain(sum(paid.filter((g) => monthOf(g.paidAt) === m)))]),
    ...data.campaigns.map((c) => [`Campaign: ${c.title} (R)`, centsToPlain(sum(paid.filter((g) => g.campaignId === c.id)))]),
  ];
}
