import { unstable_rethrow } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import { logAudit } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth";
import { csvResponse, xlsxResponse } from "@/lib/charity/export";
import { toCsv } from "@/lib/csv";
import { yearList } from "@/lib/receipts/year-list";
import { loadYearReceipts } from "@/lib/receipts/year-list-store";
import { toXlsx } from "@/lib/xlsx";
import { taxYearName } from "@/lib/dates";

/** Givezy's draft yearly list for one charity: checks the receipts before the SARS submission. Not the SARS file. */
export async function GET(req: NextRequest) {
  // The sign-in too busy to answer: a plain "try again", not a bare error page (review 10/12/2026).
  let admin: Awaited<ReturnType<typeof requirePlatformAdmin>>;
  try {
    admin = await requirePlatformAdmin();
  } catch (e) {
    unstable_rethrow(e);
    console.error("[year list] not made", e instanceof Error ? e.message : e);
    return new NextResponse("We couldn't make this file just now. Nothing was downloaded. Please go back and try again in a minute.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const charityId = req.nextUrl.searchParams.get("charity") ?? "";
  const year = Number(req.nextUrl.searchParams.get("year"));
  if (!/^[0-9a-f-]{36}$/i.test(charityId) || !Number.isInteger(year) || year < 2020 || year > 2100) return new NextResponse("Choose a charity and a tax year.", { status: 400 });
  const list = yearList(await loadYearReceipts(charityId, year), "givezy");
  const xlsx = req.nextUrl.searchParams.get("format") === "xlsx";
  await logAudit({ actorUserId: admin.userId, action: "receipts.year_list_downloaded", entityType: "charity", entityId: charityId, details: { taxYear: year, receipts: list.count, format: xlsx ? "xlsx" : "csv" } });
  const name = `s18a-year-list-${year}-draft`;
  return xlsx ? xlsxResponse(toXlsx(`${taxYearName(year).replace("/", "-")} tax year`, list.header, list.rows, list.amountColumns), `${name}.xlsx`) : csvResponse(toCsv(list.header, list.rows), `${name}.csv`);
}
