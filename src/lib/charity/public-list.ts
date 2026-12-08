import type { SupabaseClient } from "@supabase/supabase-js";
import { readPages } from "./paged";

/**
 * The public charities list (app/charities/view.tsx), read in pages of 1 000: the database answers at most 1 000 rows
 * at a time and drops the rest without an error (review 23/11/2026), so a long list lost every charity after the
 * thousandth, by name. Public data only, read as an anonymous visitor (row-level security returns approved charities).
 */

/** The cache tag of the shared copy of the public list (public-list-cache.ts). Here, with no Next or cache imports, so both may use it. */
export const PUBLIC_LIST_TAG = "public-charity-list";

/** Bump CACHE_VERSION in public-list-cache.ts when these change: the shared copy outlives a deploy. */
export const PUBLIC_LIST_COLUMNS =
  "id, slug, name_en, description_en, logo_path, cover_path, suburb, city, is_verified, is_s18a, mandate_signed_at, search_text, charity_categories(category_id)";

/**
 * Whether a charity's search text matches the website's pattern ("%word%word%", searchPattern in app/charities/view.tsx):
 * every word, in order, as the database's `like` on search_text does. search_text is already lower case without
 * accents (plain_search_text, migration 20261121000001), and so are the typed words; cleanQuery left no other wildcard.
 */
export function matchesPattern(searchText: unknown, pattern: string): boolean {
  if (typeof searchText !== "string") return false;
  let at = 0;
  for (const word of pattern.split("%").filter(Boolean)) {
    const found = searchText.indexOf(word, at);
    if (found < 0) return false;
    at = found + word.length;
  }
  return true;
}


/**
 * Approved charities by name, optionally matching a search pattern (searchPattern in app/charities/view.tsx) and in one cause.
 * The cause is matched on the charity's own categories, read with it, rather than a list of ids in the request:
 * a cause with thousands of charities would make that request too long.
 */
export async function readPublicCharities<T extends { id: string; charity_categories: { category_id: string }[] }>(
  db: SupabaseClient,
  {
    pattern,
    categoryId,
    causeIds = [],
    every,
  }: {
    pattern: string | null;
    categoryId: string | null;
    causeIds?: readonly string[];
    /**
     * Every approved charity, already read (security check of 08/12/2026: the page passes the shared copy kept for a
     * minute, public-list-cache.ts, so no search, not even one that finds nothing and then forgives slips, reads the
     * whole list from the database). Without it the list is read here, in pages.
     */
    every?: () => Promise<T[]>;
  },
): Promise<T[]> {
  const all = every
    ? await every()
    : await readPages<T>((from, to) =>
        // By name, then id: a stable order that ends in a unique column, so no charity is skipped or shown twice between pages.
        db.from("charities").select(PUBLIC_LIST_COLUMNS).eq("status", "approved").order("name_en").order("id").range(from, to),
      );
  const byText = (c: T) => pattern === null || matchesPattern((c as { search_text?: unknown }).search_text, pattern);
  const inCauses = (c: T) => c.charity_categories.some((cc) => causeIds.includes(cc.category_id));
  let rows: T[];
  if (pattern && causeIds.length) {
    // The search also names a cause ("food", "welfare", 26/11/2026: a donor searching by cause found nothing, though
    // the box says "Name, cause or area"): charities whose text matches, and charities in the causes it names.
    rows = all.filter((c) => byText(c) || inCauses(c));
  } else if (!pattern && causeIds.length) {
    // Only the causes (01/12/2026: a search that found nothing as typed, shown the causes one typing slip away).
    rows = all.filter(inCauses);
  } else {
    rows = all.filter(byText);
  }
  return categoryId ? rows.filter((c) => c.charity_categories.some((cc) => cc.category_id === categoryId)) : rows;
}
