import { toCsv } from "@/lib/csv";
import { taxYearFor, taxYearName } from "@/lib/dates";
import { demoData } from "../../data";
import { demoReportRows } from "../../exports";

/**
 * The demo's Annual report figures as a CSV (review 04/12/2026), for this tax year or last (?year=), in the real
 * download's layout, from the demo's made-up gifts.
 */
export function GET(request: Request) {
  const now = new Date();
  const data = demoData(now);
  const current = taxYearFor(now);
  const asked = Number(new URL(request.url).searchParams.get("year"));
  const year = asked === current - 1 ? asked : current;
  const csv = toCsv([`${taxYearName(year)} tax year${year === current ? " so far" : ""}`, "Value"], demoReportRows(data, year));
  return new Response(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="givezy-demo-annual-report-${year}.csv"`, "cache-control": "no-store" },
  });
}
