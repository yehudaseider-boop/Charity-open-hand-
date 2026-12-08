/**
 * "Add to win-back journey" from the Donors list (review 07/12/2026): only lapsed donors go (the Lapsed group's rule,
 * the charity's own lapsed period), those who gave recently are counted and said plainly, and the 5 000 screening cap
 * is said too rather than cutting quietly. Live (winbackListScreen) and demo (demoWinbackFromView) agree.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { taxYearWithinTotal, winbackFromView, winbackViewNote } from "@/lib/charity/donor-view";
import { WINBACK_SCREEN_CAP } from "@/lib/charity/journey";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/charity/keeping-donors-queries", () => ({ loadKeepingDonors: async () => [] }));
vi.mock("@/lib/charity/lapsed-monthly-queries", () => ({ loadLapsedMonthly: async () => [] }));

const NOW = new Date("2026-12-07T10:00:00+02:00");
const id = (i: number) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`;
const gave = (i: number, last: string) => ({ donor_id: id(i), first_paid_at: "2024-01-10T08:00:00Z", last_paid_at: last, donation_count: 2, total_cents: 10_000 });
const LAPSED = "2026-01-01T08:00:00Z"; // over 180 days before NOW
const RECENT = "2026-11-20T08:00:00Z";

let rows: ReturnType<typeof gave>[] = [];
let lapsedDays = 180;
vi.mock("@/lib/charity/donor-view-store", () => ({
  donorIdsInView: async () => ({ ids: rows.map((r) => r.donor_id), charityIds: new Set(rows.map((r) => r.donor_id)), data: { rows, lapsedDays }, view: {} }),
}));
const { winbackListDonors, winbackListScreen } = await import("@/lib/charity/winback-lists");

beforeEach(() => {
  rows = [gave(1, LAPSED), gave(2, RECENT), gave(3, LAPSED)];
  lapsedDays = 180;
});

describe("only lapsed donors from the Donors list", () => {
  it("leaves out those who gave in the charity's lapsed period, and counts them", async () => {
    const s = await winbackListScreen("c1", { list: "donors", view: "" }, undefined, NOW);
    expect(s).toEqual({ ids: [id(1), id(3)], recent: 1, over: 0, lapsedDays: 180 });
    // The add press checks against the same list, so a recent giver can't be added by sending their id.
    expect(await winbackListDonors("c1", { list: "donors", view: "" }, [id(2), id(3)], NOW)).toEqual([id(3)]);
  });
  it("uses the charity's own lapsed period", async () => {
    lapsedDays = 365;
    const s = await winbackListScreen("c1", { list: "donors", view: "" }, undefined, NOW);
    expect(s.ids).toEqual([]);
    expect(s.recent).toBe(3);
  });
  it("ticked donors: counts only the ticked ones who gave recently", async () => {
    const s = await winbackListScreen("c1", { list: "donors", view: "" }, [id(1), id(2)], NOW);
    expect(s).toMatchObject({ ids: [id(1)], recent: 1, over: 0 });
  });
  it("past the screening cap: says how many, never cuts quietly", async () => {
    rows = Array.from({ length: WINBACK_SCREEN_CAP + 3 }, (_, i) => gave(i, LAPSED));
    const s = await winbackListScreen("c1", { list: "donors", view: "" }, undefined, NOW);
    expect(s.ids.length).toBe(WINBACK_SCREEN_CAP);
    expect(s.over).toBe(3);
  });
});

describe("what the page says", () => {
  it("those who gave recently, and those past the cap, in plain words", () => {
    expect(winbackViewNote({ recent: 1, over: 0 }, 180, 5000)).toBe(
      "1 donor in this view gave in the last 6 months, so isn't added: the win-back journey is for donors who haven't given in a while.",
    );
    expect(winbackViewNote({ recent: 0, over: 1200 }, 180, 5000)).toBe(
      "We look at 5 000 donors at a time, so 1 200 more lapsed donors in this view aren't included. To add them, narrow your Donors list with a filter (a tag, for example) and choose all again.",
    );
    expect(winbackViewNote({ recent: 2, over: 0 }, 365, 5000)).toMatch(/^2 donors in this view gave in the last year, so aren't added/);
    expect(winbackViewNote({ recent: 0, over: 0 }, 180, 5000)).toBe("");
  });
  it("the pure rule: lapsed first, then the cap", () => {
    const r = winbackFromView([gave(1, RECENT), gave(2, LAPSED), gave(3, LAPSED)], NOW, 180, 1);
    expect(r).toEqual({ ids: [id(2)], recent: 1, over: 1 });
  });
});

describe("the demo agrees", () => {
  it("the demo's win-back from the Donors list adds no one who gave recently", async () => {
    const { demoData } = await import("@/app/demo/dashboard/data");
    const { demoDonorList, demoWinbackFromView } = await import("@/app/demo/dashboard/donors-view");
    const { DEMO_LAPSED_DAYS } = await import("@/app/demo/dashboard/sample");
    const data = demoData(NOW);
    const list = demoDonorList(data);
    const s = demoWinbackFromView(data, "");
    const byId = new Map(list.facts.map((f) => [f.donor_id, f]));
    for (const d of s.ids) expect(data.now.getTime() - new Date(byId.get(d)!.last_paid_at).getTime()).toBeGreaterThan(DEMO_LAPSED_DAYS * 86_400_000);
    expect(s.ids.length + s.recent).toBe(list.facts.length);
    expect(s.recent).toBeGreaterThan(0);
  });
});

describe("this tax year never above all time", () => {
  it("is capped at all time, and not known stays not known", () => {
    expect(taxYearWithinTotal(400_000, 150_000)).toBe(150_000);
    expect(taxYearWithinTotal(50_000, 150_000)).toBe(50_000);
    expect(taxYearWithinTotal(null, 150_000)).toBeNull();
    expect(taxYearWithinTotal(undefined, 150_000)).toBeNull();
  });
  it("on the demo list too", async () => {
    const { demoData } = await import("@/app/demo/dashboard/data");
    const { demoDonorList } = await import("@/app/demo/dashboard/donors-view");
    for (const f of demoDonorList(demoData(NOW)).facts) expect(f.tax_year_cents).toBeLessThanOrEqual(f.total_cents);
  });
});
