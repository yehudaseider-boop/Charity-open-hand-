import { toCsv } from "@/lib/csv";
import { toXlsx } from "@/lib/xlsx";
import { demoData } from "../../data";
import { DEMO_DONORS_HEADER, demoDonorsTable, demoSalesforce } from "../../exports";

/**
 * The demo's Donors downloads (review 04/12/2026): CSV, Excel (?format=xlsx) or laid out for Salesforce
 * (?format=salesforce), in the real files' columns, from the demo's made-up donors. Never a real record.
 */
export function GET(request: Request) {
  const data = demoData(new Date());
  const format = new URL(request.url).searchParams.get("format");
  const file = (body: BodyInit, type: string, name: string) =>
    new Response(body, { headers: { "content-type": type, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
  if (format === "salesforce") {
    const sf = demoSalesforce(data);
    return file(toCsv(sf.header, sf.rows), "text/csv; charset=utf-8", "givezy-demo-donors-for-salesforce.csv");
  }
  const table = demoDonorsTable(data);
  if (format === "xlsx") {
    const xlsx = toXlsx("Donors", DEMO_DONORS_HEADER, table, [DEMO_DONORS_HEADER.indexOf("Total (R)")]);
    return file(new Uint8Array(xlsx), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "givezy-demo-donors.xlsx");
  }
  return file(toCsv(DEMO_DONORS_HEADER, table), "text/csv; charset=utf-8", "givezy-demo-donors.csv");
}
