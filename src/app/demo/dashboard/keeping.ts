import { keepingListRows, type KeepingList, type KeepingRow, type KeepingWindow } from "@/lib/charity/keeping-donors";
import type { DemoData } from "./data";

/**
 * Keeping donors in the public demo (review 04/12/2026: it said "Not in the demo"), worked out from the demo's own
 * made-up gifts the way `charity_keeping_donors` works them out for a charity: each donor's paid gifts in the chosen
 * tax year, the one before, earlier, and since. The demo's records go back a year, so "earlier years" is short. Pure.
 */
export function demoKeepingRows(data: DemoData, w: Pick<KeepingWindow, "lastFrom" | "thisFrom" | "thisTo">): KeepingRow[] {
  const rows = new Map<string, KeepingRow>();
  const lastFrom = new Date(w.lastFrom).getTime(), thisFrom = new Date(w.thisFrom).getTime(), thisTo = new Date(w.thisTo).getTime();
  for (const g of data.gifts) {
    if (g.status !== "paid") continue;
    const d = data.donor(g.donorId)!;
    const r = rows.get(d.id) ?? {
      donor_id: d.id, this_cents: 0, last_cents: 0, earlier_cents: 0, after_cents: 0, last_paid_at: null, recorded_only: true, erased: false,
      donor_type: "individual", display_name: d.name, email: d.email, phone: null,
    };
    const t = new Date(g.paidAt).getTime();
    if (t >= thisTo) r.after_cents += g.amountCents;
    else if (t >= thisFrom) r.this_cents += g.amountCents;
    else if (t >= lastFrom) r.last_cents += g.amountCents;
    else r.earlier_cents += g.amountCents;
    if (t < thisTo && (!r.last_paid_at || g.paidAt > r.last_paid_at)) r.last_paid_at = g.paidAt;
    if (!g.recordedMethod) r.recorded_only = false;
    rows.set(d.id, r);
  }
  // Only donors who gave before the chosen year ends, as for a charity.
  return [...rows.values()].filter((r) => r.this_cents + r.last_cents + r.earlier_cents > 0);
}

/** The donors on one "not since" list, by id: what the demo's win-back page may add. */
export function demoWinbackIds(data: DemoData, w: Pick<KeepingWindow, "lastFrom" | "thisFrom" | "thisTo">, list: KeepingList): string[] {
  return keepingListRows(demoKeepingRows(data, w), list).flatMap((r) => (r.donor_id ? [r.donor_id] : []));
}
