/** The Donors list's view (07/12/2026, mockup approved by Yehuda): filters, sort, summary, choose-all and ownership. */
import { describe, expect, it } from "vitest";
import {
  EMPTY_VIEW, chosenIds, filtered, inView, parseView, segmentFromView, showsImported, viewFromSegment, viewQuery, viewSummary, viewWords, type ViewFacts,
} from "@/lib/charity/donor-view";
import { sortDonors } from "@/lib/charity/donor-sort";
import { checkSegment } from "@/lib/charity/donor-care-rules";
import { audienceValue, parseAudience } from "@/lib/charity/appeals-rules";

const NOW = new Date("2026-12-07T10:00:00+02:00");
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const TAG = "44444444-4444-4444-8444-444444444444";

const donor = (id: string, over: Partial<ViewFacts> = {}): ViewFacts => ({
  donor_id: id, display_name: "Naledi Mokoena", email: "naledi@example.org", wants_18a: false,
  first_paid_at: "2026-01-10T08:00:00Z", last_paid_at: "2026-12-01T08:00:00Z", donation_count: 3, total_cents: 150_000, tax_year_cents: 50_000, ...over,
});
const ctx = (o: { tags?: Record<string, string[]>; monthly?: Record<string, string>; missing?: string[] } = {}) => ({
  now: NOW, lapsedDays: 180,
  tagsOf: (id: string) => o.tags?.[id] ?? [],
  monthlyOf: (id: string) => o.monthly?.[id],
  missing: new Set(o.missing ?? []),
});
const view = (sp: Record<string, string>, taxYear = true) => parseView(sp, { taxYear }).view;

describe("parseView", () => {
  it("reads every filter and the sort from the address", () => {
    const v = view({ q: "nal", group: "repeat", tag: TAG, s18a: "details_missing", monthly: "1", over: "1000", overin: "tax", sort: "gifts" });
    expect(v).toEqual({ q: "nal", group: "repeat", tag: TAG, s18a: "details_missing", monthly: true, over: { cents: 100_000, period: "tax_year" }, sort: "gifts" });
  });
  it("drops what it doesn't know, never guesses", () => {
    expect(view({ group: "vip", tag: "not-an-id", s18a: "x", monthly: "yes", over: "-5", sort: "bogus" })).toEqual(EMPTY_VIEW);
    expect(view({ over: "12.50" }).over).toBeNull();
  });
  it("without the tax-year totals, a tax-year filter or sort is left out and says so", () => {
    expect(parseView({ over: "1000", overin: "tax" }, { taxYear: false })).toEqual({ view: EMPTY_VIEW, dropped: "tax_year" });
    expect(parseView({ sort: "tax_year" }, { taxYear: false })).toEqual({ view: EMPTY_VIEW, dropped: "tax_year" });
    // An all-time amount still works.
    expect(parseView({ over: "1000" }, { taxYear: false }).view.over).toEqual({ cents: 100_000, period: "all" });
  });
  it("a tag the charity doesn't have is dropped when the page knows its tags", () => {
    expect(parseView({ tag: TAG }, { taxYear: true, tagIds: new Set() }).view.tag).toBeNull();
  });
  it("writes back the same address, in one order", () => {
    const v = view({ sort: "newest", monthly: "1", over: "500", q: "x" });
    expect(viewQuery(v)).toBe("q=x&monthly=1&over=500&sort=newest");
    expect(viewQuery(v, { sort: false })).toBe("q=x&monthly=1&over=500");
    expect(view(Object.fromEntries(new URLSearchParams(viewQuery(v))))).toEqual(v);
  });
});

describe("inView", () => {
  it("gives monthly: only a monthly donation running now", () => {
    const c = ctx({ monthly: { [A]: "active", [B]: "paused" } });
    const v = { ...EMPTY_VIEW, monthly: true };
    expect(inView(donor(A), v, c)).toBe(true);
    expect(inView(donor(B), v, c)).toBe(false);
    expect(inView(donor(C), v, c)).toBe(false);
  });
  it("gave over: more than the amount, all time or this tax year", () => {
    const allTime = { ...EMPTY_VIEW, over: { cents: 100_000, period: "all" as const } };
    const thisYear = { ...EMPTY_VIEW, over: { cents: 100_000, period: "tax_year" as const } };
    expect(inView(donor(A, { total_cents: 100_001 }), allTime, ctx())).toBe(true);
    expect(inView(donor(A, { total_cents: 100_000 }), allTime, ctx())).toBe(false);
    expect(inView(donor(A, { total_cents: 900_000, tax_year_cents: 20_000 }), thisYear, ctx())).toBe(false);
    expect(inView(donor(A, { tax_year_cents: 150_000 }), thisYear, ctx())).toBe(true);
  });
  it("an unknown tax-year amount is never over anything", () => {
    const thisYear = { ...EMPTY_VIEW, over: { cents: 1, period: "tax_year" as const } };
    expect(inView(donor(A, { tax_year_cents: null }), thisYear, ctx())).toBe(false);
    expect(inView(donor(A, { tax_year_cents: undefined }), thisYear, ctx())).toBe(false);
  });
  it("s18A details missing, tag, group and search together", () => {
    const c = ctx({ tags: { [A]: [TAG] }, missing: [A, B] });
    const v = { ...EMPTY_VIEW, s18a: "details_missing" as const, tag: TAG, q: "naledi", group: "repeat" as const };
    expect(inView(donor(A), v, c)).toBe(true);
    expect(inView(donor(B), v, c)).toBe(false); // no tag
    expect(inView(donor(A, { display_name: "Priya" , email: "p@x.co" }), v, c)).toBe(false); // search
  });
  it("only a search or a tag keeps imported donors on the list", () => {
    expect(showsImported({ ...EMPTY_VIEW, q: "x", tag: TAG })).toBe(true);
    expect(showsImported({ ...EMPTY_VIEW, monthly: true })).toBe(false);
    expect(showsImported({ ...EMPTY_VIEW, over: { cents: 1, period: "all" } })).toBe(false);
    expect(filtered({ ...EMPTY_VIEW, sort: "gifts" })).toBe(false);
  });
});

describe("sort", () => {
  const rows = [
    { id: "a", name: "a", totalCents: 100, taxYearCents: 50, count: 9, firstAt: "2025-01-01", lastAt: "2026-12-01" },
    { id: "b", name: "b", totalCents: 900, taxYearCents: null, count: 1, firstAt: "2026-11-30", lastAt: "2026-11-30" },
    { id: "c", name: "c", totalCents: 500, taxYearCents: 400, count: 4, firstAt: "2026-06-01", lastAt: "2026-10-01" },
  ];
  it("most this tax year (unknown last), most gifts, newest donors", () => {
    expect(sortDonors(rows, "tax_year").map((r) => r.name)).toEqual(["c", "a", "b"]);
    expect(sortDonors(rows, "gifts").map((r) => r.name)).toEqual(["a", "c", "b"]);
    expect(sortDonors(rows, "newest").map((r) => r.name)).toEqual(["b", "c", "a"]);
  });
});

describe("the summary line", () => {
  it("says who is on the list and in what order", () => {
    const v = { ...EMPTY_VIEW, over: { cents: 100_000, period: "all" as const } };
    expect(viewSummary(13, v)).toEqual({ lead: "13 donors", rest: "gave over R1 000 in all, biggest givers first" });
    expect(viewSummary(1, { ...EMPTY_VIEW, monthly: true }).lead).toBe("1 donor");
    expect(viewSummary(1, { ...EMPTY_VIEW, monthly: true }).rest).toMatch(/^gives monthly, /);
    expect(viewWords({ ...EMPTY_VIEW, tag: TAG, monthly: true }, { tagName: "Volunteer" })).toBe('give monthly and are tagged "Volunteer"');
  });
});

describe("choose all and ownership", () => {
  const mine = new Set([A, B]);
  it("choose all is the view worked out on the server, never ids from the browser", () => {
    expect(chosenIds({ all: true, ids: [C] }, [A, B], mine)).toEqual([A, B]);
  });
  it("ticked ids count only if they are this charity's donors", () => {
    expect(chosenIds({ all: false, ids: [A, C, "not-an-id", 42, A.toUpperCase()] }, [], mine)).toEqual([A]);
  });
  it("a view's id that isn't this charity's is dropped too", () => {
    expect(chosenIds({ all: true, ids: [] }, [A, C], mine)).toEqual([A]);
  });
});

describe("saved lists keep the new filters", () => {
  it("round trip, without the sort", () => {
    const v = { ...EMPTY_VIEW, monthly: true, over: { cents: 100_000, period: "tax_year" as const }, s18a: "details_missing" as const, sort: "gifts" as const };
    const f = segmentFromView(v);
    expect(f).toEqual({ monthly: true, over: 100_000, overIn: "tax_year", s18a: "details_missing" });
    expect(viewFromSegment(f)).toEqual({ ...v, sort: null });
  });
  it("checkSegment accepts the new filters and refuses odd amounts", () => {
    const ok = checkSegment("Big monthly", { monthly: true, over: 100_000, overIn: "tax_year" }, new Set());
    expect(ok).toEqual({ ok: true, value: { name: "Big monthly", filters: { monthly: true, over: 100_000, overIn: "tax_year" } } });
    const odd = checkSegment("Odd", { over: 12_345 }, new Set());
    expect(odd.ok).toBe(false);
    expect(checkSegment("Odd", { over: 0.5 }, new Set()).ok).toBe(false);
  });
  it("an older list (group, tag, search) still opens", () => {
    expect(viewFromSegment({ group: "lapsed", q: "x" })).toEqual({ ...EMPTY_VIEW, group: "lapsed", q: "x" });
  });
});

describe("Email donors: chosen on your Donors list", () => {
  it("ticked ids, at most 25, and nothing but ids (anything odd and nobody is chosen)", () => {
    const a = parseAudience(`chosen:${A},${B},${A}`);
    expect(a).toEqual({ kind: "chosen", donorIds: [A, B] });
    expect(a && audienceValue(a)).toBe(`chosen:${A},${B}`);
    expect(parseAudience(`chosen:${A},nonsense`)).toBeNull();
    const many = Array.from({ length: 26 }, (_, i) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`);
    expect(parseAudience(`chosen:${many.join(",")}`)).toBeNull();
    expect(parseAudience(`chosen:${many.slice(0, 25).join(",")}`)?.kind).toBe("chosen");
  });
  it("everyone in a view, as the view's address", () => {
    const a = parseAudience("view:monthly=1&over=1000&sort=gifts");
    expect(a).toEqual({ kind: "view", query: "monthly=1&over=1000" });
  });
  it("a view with a search is refused, never widened (a searched email address doesn't travel in the address)", () => {
    expect(parseAudience("view:q=naledi%40example.org&monthly=1")).toBeNull();
  });
});
