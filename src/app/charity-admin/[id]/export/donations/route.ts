import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { cameInBy } from "@/lib/charity/recorded-gifts";
import { addressLine, donationStatus, donorName, shownEmail } from "@/lib/charity/dashboard";
import { applyDonationFilters, parseDonationFilters, periodText } from "@/lib/charity/donation-filters";
import { DONATION_FIELDS, loadCampaignTitles, type DonationRow } from "@/lib/charity/dashboard-queries";
import { giftSourceLabel } from "@/lib/donations/source";
import { audit, authoriseExport, csvResponse, xlsxResponse } from "@/lib/charity/export";
import { toXlsx } from "@/lib/xlsx";
import { toCsv, csvPhone } from "@/lib/csv";
import { formatDate, taxYearName } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { dedicationFrom, dedicationLine } from "@/lib/donations/dedication";
import { donationReference } from "@/lib/donations/reference";
import { donationAmountColumns } from "@/lib/charity/donation-export";
import { noNewsEmails } from "@/lib/charity/appeals";
import { NO_NEWS_LABEL, noNewsText } from "@/lib/charity/appeals-rules";

const HEADER = ["Date", "Reference", "Status", "Tax year", "Donor", "Donor type", "Registration number", "Email", "Phone", "Address", "Amount (R)", "Refunded (R)", "s18A receipt requested", "Anonymous publicly", "Dedication", "Message", "How it came in", "Your reference", "Campaign", "Came from", NO_NEWS_LABEL];

/**
 * A charity's donations as a CSV, for their bookkeeper. Paid donations only unless asked
 * (?status=all, or one status), so adding up the Amount column gives the income received: Amount is what is left
 * of each gift after any part refund, and Refunded is what was refunded of it in part refunds (code review
 * 20/11/2026). A gift refunded in full in parts shows with Amount 0.00. A refunded or charged-back gift (with "every
 * status") keeps the gift in Amount and says so in Status.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/charity-admin/[id]/export/donations">) {
  const { id } = await ctx.params;
  const who = await authoriseExport(id);
  if (who instanceof NextResponse) return who;

  // The same filters as the Donations page. No status given means paid only.
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const filters = parseDonationFilters({ ...params, status: params.status ?? "paid" });
  const status = filters.status === "all" ? null : filters.status;
  const supabase = await createClient();
  const rows: DonationRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await applyDonationFilters(
      supabase.from("charity_donations").select(DONATION_FIELDS).eq("charity_id", id).order("created_at", { ascending: false }).order("id").range(from, from + 999),
      filters,
    );
    if (error) return new NextResponse("Could not read the donations.", { status: 500 });
    rows.push(...((data ?? []) as unknown as DonationRow[]));
    if (!data || data.length < 1000) break;
  }

  const campaigns = await loadCampaignTitles(id).catch(() => null);
  if (!campaigns) return new NextResponse("Could not read the campaigns.", { status: 500 });
  // Who asked not to get this charity's news and appeals (review 02/12/2026), so a list mailed from elsewhere leaves them out.
  const stopped = await noNewsEmails(id, [...new Set(rows.flatMap((d) => (shownEmail(d.email) ? [d.email!] : [])))]).catch(() => null);
  if (!stopped) return new NextResponse("Could not check who asked for no news. Nothing was downloaded. Please try again.", { status: 500 });
  const xlsx = params.format === "xlsx";
  await audit({ actorUserId: who.userId, action: "charity.donations_exported", entityType: "charity", entityId: id, details: { rows: rows.length, format: xlsx ? "xlsx" : "csv", status, period: periodText(filters), search: Boolean(filters.q), campaign: filters.campaign || null, source: filters.source || null } });
  const table = rows.map((d) => [
      formatDate(d.paid_at ?? d.created_at),
      donationReference(d.id),
      donationStatus[d.status].label,
      d.tax_year ? taxYearName(Number(d.tax_year)) : "",
      donorName(d),
      d.donor_type,
      d.registration_number,
      shownEmail(d.email),
      csvPhone(d.phone),
      addressLine(d),
      ...donationAmountColumns(d),
      d.wants_18a ? "Yes" : "No",
      d.is_anonymous ? "Yes" : "No",
      (() => {
        const ded = dedicationFrom(d.dedication_kind, d.dedication_name);
        return ded ? dedicationLine(ded) : "";
      })(),
      d.message,
      cameInBy(d.recorded_method),
      d.external_ref,
      d.campaign_id ? campaigns.get(d.campaign_id) ?? "" : "",
      giftSourceLabel(d.came_from),
      noNewsText(d.email, stopped),
    ]);
  const name = `donations-${status ?? "all"}${filters.fromDate ? `-${filters.fromDate}-to-${filters.toDate}` : ""}`;
  if (xlsx) return xlsxResponse(toXlsx("Donations", HEADER, table, [HEADER.indexOf("Amount (R)"), HEADER.indexOf("Refunded (R)")]), `${name}.xlsx`);
  return csvResponse(toCsv(HEADER, table), `${name}.csv`);
}
