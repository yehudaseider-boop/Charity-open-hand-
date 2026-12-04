import { CONTACT_TEMPLATE_HEADINGS } from "@/lib/charity/contacts";
import { toCsv } from "@/lib/csv";

/** The demo's donor import template (review 04/12/2026): the real headings and two made-up rows, ready to import back. */
export function GET() {
  const example = ["Sarah", "Example", "", "sarah@example.test", "082 123 4567", "5 Example Road", "", "Example Suburb", "Johannesburg", "2192", "Met at the open day", "Volunteer; Newsletter"];
  const organisation = ["", "", "Example Trading (Pty) Ltd", "accounts@example.test", "", "", "", "", "", "", "", ""];
  return new Response(toCsv(CONTACT_TEMPLATE_HEADINGS, [example, organisation]), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="givezy-demo-donor-import-template.csv"', "cache-control": "no-store" },
  });
}
