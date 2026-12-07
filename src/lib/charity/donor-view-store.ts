import "server-only";
import { loadDonorsWithTaxYear, type DonorRow } from "./dashboard-queries";
import { lapsedDaysFor, listTags, tagsByDonor, type Tag } from "./donor-care";
import { loadMonthlyStatusByDonor } from "./monthly-status";
import { loadS18aMissing } from "./s18a-reminder-send";
import { EMPTY_VIEW, inView, parseView, type DonorView } from "./donor-view";
import type { MissingDetail } from "@/lib/donations/s18a-details";

/**
 * The Donors list's view worked out on the server (07/12/2026): for "Choose all in this view", saved lists with the new
 * filters, and the Email donors audience "chosen on your Donors list". Every call comes after loadCharityForManager;
 * the donor list itself is read as the signed-in person (so only this charity's donors, through its access check).
 */
export type ViewData = {
  rows: DonorRow[];
  taxYear: boolean;
  tags: Tag[];
  byDonor: Map<string, string[]>;
  monthly: Map<string, "active" | "paused">;
  lapsedDays: number;
  /** Null when not needed for this view. */
  missing: Map<string, MissingDetail[]> | null;
};

/** Everything a view needs. The s18A details are read only for "details missing" (they take a while). */
export async function loadViewData(charityId: string, opts: { missing?: boolean } = {}, now = new Date()): Promise<ViewData> {
  const [{ rows, taxYear }, tags, byDonor, monthly, lapsedDays, missing] = await Promise.all([
    loadDonorsWithTaxYear(charityId, now),
    listTags(charityId),
    tagsByDonor(charityId),
    loadMonthlyStatusByDonor(charityId),
    lapsedDaysFor(charityId),
    opts.missing ? loadS18aMissing(charityId, now) : Promise.resolve(null),
  ]);
  return { rows, taxYear, tags, byDonor, monthly, lapsedDays, missing };
}

/**
 * A view from an address's query string ("monthly=1&over=1000"). A tag that isn't one of this charity's (deleted since)
 * is kept, so it matches nobody rather than widening the view to everyone. A tax-year filter without the tax-year
 * totals is refused (null) for the same reason.
 */
export function viewOf(query: string, data: Pick<ViewData, "taxYear">): DonorView | null {
  const sp = Object.fromEntries(new URLSearchParams(query.slice(0, 2000)));
  const { view } = parseView(sp, { taxYear: data.taxYear });
  return sp.overin === "tax" && /^\d+$/.test(sp.over ?? "") && !data.taxYear ? null : view;
}

/** The donors (who gave) in a view, in the list's own order. */
export function rowsInView(view: DonorView, data: ViewData, now = new Date()): DonorRow[] {
  const ctx = {
    now,
    lapsedDays: data.lapsedDays,
    tagsOf: (id: string) => data.byDonor.get(id) ?? [],
    monthlyOf: (id: string) => data.monthly.get(id),
    missing: data.missing ?? new Map(),
  };
  return data.rows.filter((d) => inView(d, view, ctx));
}

/** The ids of the donors in a view, read fresh (for "Choose all in this view"). */
export async function donorIdsInView(charityId: string, query: string, now = new Date()): Promise<{ ids: string[]; charityIds: Set<string>; data: ViewData; view: DonorView }> {
  const peek = new URLSearchParams(query.slice(0, 2000));
  const data = await loadViewData(charityId, { missing: peek.get("s18a") === "details_missing" }, now);
  const view = viewOf(query, data);
  const charityIds = new Set(data.rows.map((d) => d.donor_id.toLowerCase()));
  if (!view) return { ids: [], charityIds, data, view: EMPTY_VIEW };
  return { ids: rowsInView(view, data, now).map((d) => d.donor_id), charityIds, data, view };
}
