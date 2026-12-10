import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { requireViewer } from "@/lib/auth";
import { CONTACT_TEMPLATE_HEADINGS } from "@/lib/charity/contacts";
import { loadCharityForManager } from "@/lib/charity/queries";
import { toCsv } from "@/lib/csv";

const BUSY = () =>
  new NextResponse("We couldn't make this file just now. Nothing was downloaded. Please go back and try again in a minute.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

/**
 * The donor import template: our headings and two made-up example rows to copy. A person with every optional
 * detail, and an organisation with only a name and email, so it is plain that the phone number and address may be
 * left empty. The phone number is written with spaces, which a spreadsheet keeps as text (0 at the front and all).
 */
export async function GET(_req: Request, ctx: RouteContext<"/charity-admin/[id]/donors/import/template">) {
  const { id } = await ctx.params;
  // The sign-in or the database too busy to answer: a plain "try again", not a bare error page (review 10/12/2026).
  try {
    await requireViewer(`/charity-admin/${id}/donors/import`);
    await loadCharityForManager(id);
  } catch (e) {
    // Sign in, the Terms and "not found" are Next's own thrown signals: passed on, never shown as a failure.
    unstable_rethrow(e);
    console.error("[donor import template] not made", e instanceof Error ? e.message : e);
    return BUSY();
  }
  const example = ["Sarah", "Example", "", "sarah@example.co.za", "082 123 4567", "5 Example Road", "", "Example Suburb", "Johannesburg", "2192", "Met at the open day", "Volunteer; Newsletter"];
  const organisation = ["", "", "Example Trading (Pty) Ltd", "accounts@example.co.za", "", "", "", "", "", "", "", ""];
  return new NextResponse(toCsv(CONTACT_TEMPLATE_HEADINGS, [example, organisation]), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="givezy-donor-import-template.csv"', "cache-control": "no-store" },
  });
}
