/**
 * "Add to win-back journey" from the stopped monthly donors list and the keeping-donors "not since" lists (07/12/2026):
 * past the 5 000 screening cap, the page says how many aren't included and how to add them (tick them on the list's
 * later pages, which the add press checks on their own), in the same words as from the Donors list. Live and demo agree.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { winbackFromList, winbackListNote } from "@/lib/charity/donor-view";
import { WINBACK_SCREEN_CAP } from "@/lib/charity/journey";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => { throw new Error("REDIRECT"); }, useRouter: () => ({}) }));

const C = "c0000000-0000-0000-0000-000000000001";
const id = (i: number) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`;
const NOW = new Date("2026-12-07T10:00:00+02:00");

let stoppedRows: Record<string, unknown>[] = [];
let keepingRows: Record<string, unknown>[] = [];
const stopped = (i: number) => ({ recurring_id: `r${i}`, donor_id: id(i), amount_cents: 10_000, ended_at: "2026-06-01T08:00:00Z", last_paid_at: "2026-05-01T08:00:00Z", reason: "cancelled", donor_type: null, display_name: `Donor ${i}`, email: `d${i}@example.test`, phone: null });
// "Gave last year, not since": something last tax year, nothing this year or after. Bigger amounts first.
const keeping = (i: number) => ({ donor_id: id(i), this_cents: 0, last_cents: 1_000_000 - i, earlier_cents: 0, after_cents: 0, last_paid_at: "2025-06-01T08:00:00Z", recorded_only: false, erased: false, donor_type: null, display_name: `Donor ${i}`, email: `d${i}@example.test`, phone: null });

vi.mock("@/lib/charity/lapsed-monthly-queries", () => ({ loadLapsedMonthly: async () => stoppedRows }));
vi.mock("@/lib/charity/keeping-donors-queries", () => ({ loadKeepingDonors: async () => keepingRows }));
vi.mock("@/lib/charity/donor-view-store", () => ({ donorIdsInView: async () => ({ ids: [], charityIds: new Set(), data: { rows: [], lapsedDays: 180 }, view: {} }) }));
vi.mock("@/lib/auth", () => ({ requireViewer: async () => ({ userId: "u1", isPlatformAdmin: false, managedCharityIds: [C] }) }));
vi.mock("@/lib/charity/queries", () => ({ loadCharityForManager: async () => ({ charity: { id: C, status: "approved" } }) }));
vi.mock("@/lib/charity/team", () => ({ viewerCan: async () => true }));
vi.mock("@/lib/charity/journey-store", () => ({
  journeysV2: async () => true,
  planWinbackDonors: async (_c: string, ids: string[]) => ({
    journey: { id: "j1", enabled: true, steps: [{ waitDays: 0 }] },
    plan: { add: ids.slice(0, 100).map((donorId) => ({ donorId })), skipped: {}, left: Math.max(0, ids.length - 100) },
  }),
}));
vi.mock("@/app/charity-admin/[id]/journey/actions", () => ({ addWinback: async () => ({ ok: true }) }));
// The demo's keeping list, made long enough to pass the cap.
let demoIds: string[] | null = null;
vi.mock("@/app/demo/dashboard/keeping", async (orig) => {
  const real = await orig<typeof import("@/app/demo/dashboard/keeping")>();
  return { ...real, demoWinbackIds: (...a: Parameters<typeof real.demoWinbackIds>) => demoIds ?? real.demoWinbackIds(...a) };
});

const { winbackListScreen, winbackListDonors } = await import("@/lib/charity/winback-lists");
const { default: WinbackPage } = await import("@/app/charity-admin/[id]/journey/winback/page");
const { DemoWinbackPage } = await import("@/app/demo/dashboard/journey-pages");
const { demoData } = await import("@/app/demo/dashboard/data");

const live = async (sp: Record<string, string | string[]>) =>
  renderToStaticMarkup(await WinbackPage({ params: Promise.resolve({ id: C }), searchParams: Promise.resolve(sp) } as never)).replace(/&#x27;/g, "'");

const STOPPED_NOTE =
  "We look at 5 000 donors at a time, so 3 more monthly donors who stopped in this period aren't included. To add them, tick them on the later pages of the list, after the first 5 000 donors.";
const KEEPING_NOTE =
  "We look at 5 000 donors at a time, so 3 more donors on this list aren't included. To add them, tick them on the later pages of the list, after the first 5 000 donors.";

beforeEach(() => {
  stoppedRows = Array.from({ length: WINBACK_SCREEN_CAP + 3 }, (_, i) => stopped(i));
  keepingRows = Array.from({ length: WINBACK_SCREEN_CAP + 3 }, (_, i) => keeping(i));
  demoIds = null;
});

describe("what the page says past the cap", () => {
  it("names the list, the number left out, and how to add them", () => {
    expect(winbackListNote("stopped", 3, 5000)).toBe(STOPPED_NOTE);
    expect(winbackListNote("keeping", 3, 5000)).toBe(KEEPING_NOTE);
    expect(winbackListNote("stopped", 1, 5000)).toBe(
      "We look at 5 000 donors at a time, so 1 more monthly donor who stopped in this period isn't included. To add them, tick them on the later pages of the list, after the first 5 000 donors.",
    );
    expect(winbackListNote("keeping", 1200, 5000)).toMatch(/^We look at 5 000 donors at a time, so 1 200 more donors on this list aren't included\./);
    expect(winbackListNote("keeping", 0, 5000)).toBe("");
  });
  it("the pure rule: each donor once, erased ones dropped, ticked ones only, then the cap", () => {
    expect(winbackFromList([id(1), null, id(2), id(1).toUpperCase(), id(3)], undefined, 2)).toEqual({ ids: [id(1), id(2)], recent: 0, over: 1 });
    expect(winbackFromList([id(1), id(2), id(3)], [id(3).toUpperCase(), "not-on-list"], 2)).toEqual({ ids: [id(3)], recent: 0, over: 0 });
  });
});

describe("the lists count who is past the cap", () => {
  it("stopped monthly donors and \"gave last year, not since\" both say how many", async () => {
    for (const source of [{ list: "stopped", period: "tax-year" }, { list: "lybunt", year: "this" }] as const) {
      const s = await winbackListScreen(C, source, undefined, NOW);
      expect(s.ids.length).toBe(WINBACK_SCREEN_CAP);
      expect(s.over).toBe(3);
    }
  });
  it("a donor ticked on a later page, past the first 5 000, can still be added", async () => {
    const late = id(WINBACK_SCREEN_CAP + 1);
    expect(await winbackListDonors(C, { list: "stopped", period: "tax-year" }, [late], NOW)).toEqual([late]);
    expect(await winbackListDonors(C, { list: "lybunt", year: "this" }, [late], NOW)).toEqual([late]);
  });
});

describe("the live page says it", () => {
  it("from the stopped monthly donors list", async () => {
    const html = await live({ list: "stopped", period: "tax-year", all: "1" });
    expect(html).toContain(STOPPED_NOTE);
    expect(html).not.toContain("!");
  });
  it("from a keeping-donors list", async () => {
    const html = await live({ list: "lybunt", all: "1" });
    expect(html).toContain(KEEPING_NOTE);
  });
  it("says nothing extra when the whole list fits", async () => {
    stoppedRows = stoppedRows.slice(0, 10);
    expect(await live({ list: "stopped", period: "tax-year", all: "1" })).not.toContain("We look at");
  });
});

describe("the demo agrees", () => {
  it("a keeping-donors list past the cap says the same", () => {
    demoIds = Array.from({ length: WINBACK_SCREEN_CAP + 3 }, (_, i) => id(i));
    const html = renderToStaticMarkup(DemoWinbackPage({ data: demoData(NOW), sp: { list: "lybunt", all: "1" } })).replace(/&#x27;/g, "'");
    expect(html).toContain(KEEPING_NOTE);
  });
  it("and says nothing extra on the demo's own short list", () => {
    const html = renderToStaticMarkup(DemoWinbackPage({ data: demoData(NOW), sp: { list: "lybunt", all: "1" } }));
    expect(html).not.toContain("No donors chosen");
    expect(html).not.toContain("We look at");
  });
});
