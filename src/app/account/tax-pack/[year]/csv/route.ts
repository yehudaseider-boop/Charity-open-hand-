import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { requireViewer } from "@/lib/auth";
import { centsToPlain, toCsv } from "@/lib/csv";
import { formatDate } from "@/lib/dates";
import { parseTaxYear } from "@/lib/tax-pack/build";
import { loadTaxPack } from "@/lib/tax-pack/load";

const HEADER = ["Date", "Charity", "Amount (R)", "s18A receipt asked for", "On an issued s18A receipt", "Counted as", "Monthly", "Dedication"];

/** The signed-in donor's tax pack as a spreadsheet: one row per paid donation in the tax year. */
export async function GET(_request: Request, ctx: RouteContext<"/account/tax-pack/[year]/csv">) {
  const { year: raw } = await ctx.params;
  const year = parseTaxYear(raw);
  if (!year) return new NextResponse("Not found", { status: 404 });
  // A read that fails gets a plain message, not a bare error page (crash check 08/12/2026), the account check included:
  // reading who is signed in throws when the database can't be read (review 08/12/2026).
  let pack: Awaited<ReturnType<typeof loadTaxPack>>;
  try {
    // Signed in and agreed to the current Terms, as for the page (otherwise it sends them to sign in).
    const viewer = await requireViewer(`/account/tax-pack/${year}`);
    pack = await loadTaxPack(viewer.userId, year);
  } catch (e) {
    // The sign-in redirect is Next's own thrown signal: passed on, never shown as a failure.
    unstable_rethrow(e);
    console.error("[tax pack] spreadsheet not made", e instanceof Error ? e.message : e);
    return new NextResponse("We couldn't make your tax pack spreadsheet just now. Nothing was changed. Please go back and try again in a minute.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const rows = (pack?.lines ?? []).map((l) => [formatDate(l.paidAt), l.charityName, centsToPlain(l.cents), l.s18a ? "Yes" : "No", l.receipted ? "Yes" : "No", l.label ?? "", l.monthly ? "Yes" : "No", l.dedication ?? ""]);
  return new NextResponse(toCsv(HEADER, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="givezy-tax-pack-${year}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
