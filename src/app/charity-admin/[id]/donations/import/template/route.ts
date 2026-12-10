import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { requireViewer } from "@/lib/auth";
import { TEMPLATE_HEADINGS } from "@/lib/charity/recorded-gifts";
import { loadCharityForManager } from "@/lib/charity/queries";
import { toCsv } from "@/lib/csv";

const BUSY = () =>
  new NextResponse("We couldn't make this file just now. Nothing was downloaded. Please go back and try again in a minute.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

/** The import template: our headings and one made-up example row to copy. */
export async function GET(_req: Request, ctx: RouteContext<"/charity-admin/[id]/donations/import/template">) {
  const { id } = await ctx.params;
  // The sign-in or the database too busy to answer: a plain "try again", not a bare error page (review 10/12/2026).
  try {
    await requireViewer(`/charity-admin/${id}/donations/import`);
    await loadCharityForManager(id);
  } catch (e) {
    // Sign in, the Terms and "not found" are Next's own thrown signals: passed on, never shown as a failure.
    unstable_rethrow(e);
    console.error("[gift import template] not made", e instanceof Error ? e.message : e);
    return BUSY();
  }
  const example = ["05/03/2026", "1250.00", "EFT", "individual", "Sarah", "Example", "", "", "sarah@example.co.za", "082 123 4567", "yes", "", "1234567890", "5 Example Road", "", "Example Suburb", "Johannesburg", "2192", "", "EXAMPLE-REF-1"];
  return new NextResponse(toCsv(TEMPLATE_HEADINGS, [example]), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="givezy-gift-import-template.csv"', "cache-control": "no-store" },
  });
}
