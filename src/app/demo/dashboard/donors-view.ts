import { taxYearFor, taxYearRange } from "@/lib/dates";
import { inView, parseView, taxYearWithinTotal, winbackFromView, type DonorView } from "@/lib/charity/donor-view";
import { WINBACK_SCREEN_CAP } from "@/lib/charity/journey";
import { DEMO_LAPSED_DAYS, saDay } from "./sample";
import { demoCareSeed, demoDonorIndex } from "./care";
import { donorFacts, type DemoData } from "./data";

/**
 * The demo Donors list's made-up facts (07/12/2026): this tax year's totals worked out from the demo's gifts, who
 * gives monthly, and a few donors with s18A details missing, thanked before, or messaged this week, so every badge and
 * every "left out" reason shows. Pure, so the list, Email donors and the win-back page agree on who is in a view.
 */
export function demoDonorList(data: DemoData) {
  const today = saDay(data.now.toISOString());
  const { start, end } = taxYearRange(taxYearFor(data.now));
  const inYear = (iso: string) => {
    const day = saDay(iso);
    return day >= start && day <= end;
  };
  const yearCents = new Map<string, number>();
  for (const g of data.gifts) if (g.status === "paid" && inYear(g.paidAt)) yearCents.set(g.donorId, (yearCents.get(g.donorId) ?? 0) + g.amountCents);
  // Never more than all time, as on the live list (taxYearWithinTotal).
  const facts = donorFacts(data).map((f) => ({ ...f, tax_year_cents: taxYearWithinTotal(yearCents.get(f.donor_id) ?? 0, f.total_cents) ?? 0 }));
  const idByEmail = new Map(data.donors.map((d) => [d.email, d.id]));
  const monthly = new Map<string, "active" | "paused">();
  for (const m of data.monthly) {
    const id = m.email ? idByEmail.get(m.email) : undefined;
    if (!id) continue;
    if (m.status === "active") monthly.set(id, "active");
    else if (m.status === "paused" && monthly.get(id) !== "active") monthly.set(id, "paused");
  }
  const index = (id: string) => demoDonorIndex(id);
  const missing = new Set(facts.filter((f) => f.wants_18a && index(f.donor_id) % 3 === 1).map((f) => f.donor_id));
  const thisWeek = new Set(facts.filter((f) => index(f.donor_id) % 9 === 4).map((f) => f.donor_id));
  const thanked = new Map<string, string>();
  for (const f of facts) {
    const i = index(f.donor_id);
    if (i % 4 !== 1) continue;
    const d = new Date(`${today}T10:00:00+02:00`);
    d.setUTCDate(d.getUTCDate() - (9 + ((i * 7) % 60)));
    thanked.set(f.donor_id, d.toISOString());
  }
  const tagsOf = (id: string) => demoCareSeed(index(id), today).tags;
  const ctx = { now: data.now, lapsedDays: DEMO_LAPSED_DAYS, tagsOf, monthlyOf: (id: string) => monthly.get(id), missing };
  return { today, facts, monthly, missing, thisWeek, thanked, tagsOf, ctx };
}

/** The demo's tags have no ids: the name is the id (the address carries `tag=Volunteer`). */
export function demoView(sp: Record<string, unknown>): DonorView {
  const { view } = parseView(sp, { taxYear: true });
  const raw = Array.isArray(sp.tag) ? sp.tag[0] : sp.tag;
  return { ...view, tag: typeof raw === "string" && raw ? raw.slice(0, 40) : null };
}

/** The ids of the donors in a view given as a query string ("monthly=1&over=1000"). */
export function demoIdsInView(data: DemoData, query: string): string[] {
  const list = demoDonorList(data);
  const view = demoView(Object.fromEntries(new URLSearchParams(query.slice(0, 2000))));
  return list.facts.filter((f) => inView(f, view, list.ctx)).map((f) => f.donor_id);
}

/**
 * "Add to win-back journey" from the demo Donors list, as on the live one (winbackListScreen): only the lapsed donors in
 * the view (or of those ticked), with how many gave recently and how many are past the screening cap.
 */
export function demoWinbackFromView(data: DemoData, query: string, chosen?: readonly string[]): { ids: string[]; recent: number; over: number } {
  const list = demoDonorList(data);
  const view = demoView(Object.fromEntries(new URLSearchParams(query.slice(0, 2000))));
  const picked = chosen ? new Set(chosen) : null;
  const rows = list.facts.filter((f) => inView(f, view, list.ctx) && (!picked || picked.has(f.donor_id)));
  return winbackFromView(rows, data.now, DEMO_LAPSED_DAYS, WINBACK_SCREEN_CAP);
}
