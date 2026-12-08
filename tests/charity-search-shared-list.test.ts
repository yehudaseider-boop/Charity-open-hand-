/**
 * Security check of 08/12/2026: a search on /charities that found nothing read every charity from the database (to
 * forgive typing slips), on every visit. Now every search filters one shared copy of the list, kept for a minute
 * (src/lib/charity/public-list-cache.ts). Checks: the in-memory match is the database's `like` on search_text; with
 * the shared copy, no search reads the database; the page passes the copy to both of its reads; and a copy older than
 * a minute is never used.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ reads: 0, cachedAt: 0 }));
vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  // The hosting's cache: hands back the entry it kept, read at state.cachedAt.
  unstable_cache: (fn: () => Promise<{ at: number; rows: unknown[] }>) => async () => ({ ...(await fn()), at: state.cachedAt }),
}));
vi.mock("@/lib/supabase/public", () => ({
  createPublicClient: () => ({
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order"]) q[m] = () => q;
      q.range = async () => (state.reads++, { data: [{ id: "x" }], error: null });
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));


describe("matching a search in memory", () => {
  it("is the database's %word%word% match: every word, in order, without overlap", async () => {
    const { matchesPattern } = await import("@/lib/charity/public-list");
    expect(matchesPattern("northcliff meals fund randburg", "%meals%fund%")).toBe(true);
    expect(matchesPattern("northcliff meals fund randburg", "%fund%meals%")).toBe(false);
    expect(matchesPattern("aa", "%aa%aa%")).toBe(false);
    expect(matchesPattern("aaaa", "%aa%aa%")).toBe(true);
    expect(matchesPattern("cafe for kids", "%cafe%")).toBe(true);
    expect(matchesPattern(null, "%cafe%")).toBe(false);
  });
});

describe("searching with the shared copy", () => {
  const rows = [
    { id: "1", search_text: "soup kitchen hillbrow", charity_categories: [{ category_id: "food" }] },
    { id: "2", search_text: "reading trust soweto", charity_categories: [{ category_id: "edu" }] },
  ];
  const db = { from: () => { throw new Error("the database was read"); } };

  it("never reads the database, for a match, no match, a cause or a slip-forgiving read", async () => {
    const { readPublicCharities } = await import("@/lib/charity/public-list");
    const every = vi.fn(async () => rows);
    expect((await readPublicCharities(db as never, { pattern: "%soup%", categoryId: null, every })).map((r) => r.id)).toEqual(["1"]);
    expect(await readPublicCharities(db as never, { pattern: "%zzzz%", categoryId: null, every })).toEqual([]);
    expect((await readPublicCharities(db as never, { pattern: "%zzzz%", categoryId: null, causeIds: ["edu"], every })).map((r) => r.id)).toEqual(["2"]);
    expect((await readPublicCharities(db as never, { pattern: null, categoryId: "food", every })).map((r) => r.id)).toEqual(["1"]);
    expect(every).toHaveBeenCalledTimes(4);
  });

  it("every page built per visit passes the shared copy to both reads; only the page built ahead doesn't", () => {
    const view = readFileSync(new URL("../src/app/charities/view.tsx", import.meta.url), "utf8");
    expect(view.match(/readPublicCharities<Row>\(/g)).toHaveLength(2);
    // Not tied to the search or cause (review 08/12/2026): "?q=", "?q=+" and an unknown cause end up as the plain
    // list but are built per visit, and must not read every charity from the database each time.
    expect(view).toContain("every: builtAhead ? undefined : loadEveryPublicCharity<Row>,");
    expect(readFileSync(new URL("../src/app/browse-charities/page.tsx", import.meta.url), "utf8")).toContain("<CharitiesView q=\"\" categorySlug=\"\" builtAhead />");
    expect(readFileSync(new URL("../src/app/charities/page.tsx", import.meta.url), "utf8")).not.toContain("builtAhead");
    expect(view).toContain("categoryId: category?.id ?? null, every: loadEveryPublicCharity<Row> }");
  });
});

describe("the shared copy", () => {
  beforeEach(() => {
    state.reads = 0;
  });

  it("is used while it is under a minute old", async () => {
    const { loadEveryPublicCharity } = await import("@/lib/charity/public-list-cache");
    state.cachedAt = Date.now() - 30_000;
    expect(await loadEveryPublicCharity()).toEqual([{ id: "x" }]);
    // One read: the cache's own fill in this stand-in; none extra.
    expect(state.reads).toBe(1);
  });

  it("keeps descriptions short (a card shows two or three lines) so more charities fit in one entry", async () => {
    const { DESCRIPTION_KEPT } = await import("@/lib/charity/public-list-cache");
    expect(DESCRIPTION_KEPT).toBe(400);
  });

  it("cuts a description at 400 characters without breaking an emoji in two (review 08/12/2026)", async () => {
    const { cutDescription } = await import("@/lib/charity/public-list-cache");
    expect(cutDescription("a".repeat(500))).toBe("a".repeat(400));
    // 399 letters then an emoji (two UTF-16 units): kept whole, not cut to half a character.
    const cut = cutDescription(`${"a".repeat(399)}😀 and more`);
    expect(cut.endsWith("😀")).toBe(true);
    expect(cut.isWellFormed()).toBe(true);
  });

  it("is cleared at once when a charity's pages change (approved, suspended, edited) and when causes change", async () => {
    const { revalidateTag } = await import("next/cache");
    const { revalidateCharitySlugs } = await import("@/lib/charity/public-cache");
    const { revalidatePublicList } = await import("@/lib/charity/public-list-cache");
    vi.mocked(revalidateTag).mockClear();
    revalidateCharitySlugs("meals-fund");
    expect(revalidateTag).toHaveBeenCalledWith("public-charity-list", { expire: 0 });
    vi.mocked(revalidateTag).mockClear();
    revalidateCharitySlugs();
    expect(revalidateTag).toHaveBeenCalledWith("public-charity-list", { expire: 0 });
    vi.mocked(revalidateTag).mockClear();
    revalidatePublicList();
    expect(revalidateTag).toHaveBeenCalledWith("public-charity-list", { expire: 0 });
    const causes = readFileSync(new URL("../src/app/admin/causes/actions.ts", import.meta.url), "utf8");
    expect(causes).toMatch(/function refresh\(\) \{\n  revalidatePublicList\(\);/);
  });

  it("is never used when older than a minute: the list is read again then", async () => {
    const { loadEveryPublicCharity } = await import("@/lib/charity/public-list-cache");
    state.cachedAt = Date.now() - 61_000;
    await loadEveryPublicCharity();
    expect(state.reads).toBe(2);
  });
});
