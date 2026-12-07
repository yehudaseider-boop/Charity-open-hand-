import "server-only";
import { WINBACK_SCREEN_CAP } from "./journey";
import { donorIdsInView } from "./donor-view-store";
import { winbackFromView } from "./donor-view";
import { keepingDetails, keepingListRows, keepingWindow, keepingYearKey } from "./keeping-donors";
import { loadKeepingDonors } from "./keeping-donors-queries";
import { lapsedDetails, lapsedPeriod, lapsedPeriodKey } from "./lapsed-monthly";
import { loadLapsedMonthly } from "./lapsed-monthly-queries";

/**
 * The lists donors can be added to the win-back journey from (CRM step 7): monthly donors who stopped in a period, and
 * the keeping-donors lists of donors who haven't given since. The page and the action both work the list out again
 * here, so only donors really on the named list can be added, whatever ids a form sends.
 */
export type WinbackSource =
  | { list: "stopped"; period: string }
  | { list: "lybunt" | "sybunt"; year: string }
  /** The Donors list as filtered (07/12/2026): `view` is its filters, worked out again here. */
  | { list: "donors"; view: string };

/** The list a link or form names, or null when it names none of them. */
export function winbackSource(sp: { list?: unknown; period?: unknown; year?: unknown; view?: unknown }): WinbackSource | null {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  if (sp.list === "stopped") return { list: "stopped", period: lapsedPeriodKey(s(sp.period)) };
  if (sp.list === "lybunt" || sp.list === "sybunt") return { list: sp.list, year: keepingYearKey(s(sp.year)) };
  if (sp.list === "donors") return { list: "donors", view: s(sp.view).slice(0, 2000) };
  return null;
}

/**
 * The donors on the list who can be chosen, in the list's order, up to the screening cap: everyone on it, or only those
 * of `chosen` (ticked) on it. Also who else was left out, so the page can say both plainly: `recent` (Donors list
 * only: gave within the charity's lapsed period, so not lapsed; review 07/12/2026) and `over` (past
 * WINBACK_SCREEN_CAP). The page and the add press both call this, so they agree on who can be added.
 */
export async function winbackListScreen(
  charityId: string,
  source: WinbackSource,
  chosen?: readonly unknown[],
  now = new Date(),
): Promise<{ ids: string[]; recent: number; over: number; lapsedDays: number | null }> {
  const picked = chosen ? new Set(chosen.map((x) => String(x).trim().toLowerCase())) : null;
  const keep = (id: string) => !picked || picked.has(id.toLowerCase());
  if (source.list === "donors") {
    // The other lists are lapsed by what they are ("not since", "stopped"); a Donors list view can hold anyone, so
    // only its lapsed donors go through, by the same rule as the Lapsed group (the charity's own lapsed period).
    const { ids, data } = await donorIdsInView(charityId, source.view, now);
    const inView = new Set(ids.map((x) => x.toLowerCase()));
    const rows = data.rows.filter((d) => inView.has(d.donor_id.toLowerCase()) && keep(d.donor_id));
    return { ...winbackFromView(rows, now, data.lapsedDays, WINBACK_SCREEN_CAP), lapsedDays: data.lapsedDays };
  }
  const ids =
    source.list === "stopped"
      ? (await loadLapsedMonthly(charityId, lapsedPeriod(lapsedPeriodKey(source.period), now))).map((r) => lapsedDetails(r).donorId)
      : keepingListRows(await loadKeepingDonors(charityId, keepingWindow(keepingYearKey(source.year), now)), source.list).map((r) => keepingDetails(r).donorId);
  const all = [...new Set(ids.filter((x): x is string => Boolean(x)).map((x) => x.toLowerCase()))].filter(keep);
  return { ids: all.slice(0, WINBACK_SCREEN_CAP), recent: 0, over: Math.max(0, all.length - WINBACK_SCREEN_CAP), lapsedDays: null };
}

/** The ids alone (what the add press checks the donors it was given against). */
export async function winbackListDonors(charityId: string, source: WinbackSource, chosen?: readonly unknown[], now = new Date()): Promise<string[]> {
  return (await winbackListScreen(charityId, source, chosen, now)).ids;
}
