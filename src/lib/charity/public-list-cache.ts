import "server-only";
import { revalidateTag, unstable_cache } from "next/cache";
import { createPublicClient } from "@/lib/supabase/public";
import { readPages } from "./paged";
import { PUBLIC_LIST_COLUMNS, PUBLIC_LIST_TAG } from "./public-list";
import { PUBLIC_CHARITY_MAX_STALE_SECONDS } from "./public-cache";

/**
 * Every approved charity for the public charities list, one shared copy kept for a minute (security check of
 * 08/12/2026). Before, each search on /charities asked the database, and a search that found nothing read the whole
 * list again to forgive typing slips: a script typing nonsense searches could make the database read every charity
 * on each one. Now every search, cause and slip-forgiving check filters this copy (readPublicCharities), so the
 * database reads the list at most about once a minute, whatever anyone types.
 *
 * Public data only, read as an anonymous visitor (row-level security returns approved charities), the same as the
 * cached plain list (app/browse-charities). Fresh within PUBLIC_CHARITY_MAX_STALE_SECONDS, like the charity pages:
 * a copy older than that is never shown (each copy carries the time it was read, as in public-cache.ts), and the
 * writes that change the list (approving, suspending, a charity's profile, causes) clear it at once.
 *
 * Size: the hosting keeps a cache entry up to about 2 MB. Descriptions are cut to DESCRIPTION_KEPT letters in the copy
 * (a card shows two or three lines); search_text stays whole, as the match needs it, and repeats the description. So
 * roughly 1 000 to 1 500 charities fit with full descriptions, more with short ones. Past that the copy is not kept
 * (the hosting skips it with a warning) and every search reads the whole list from the database (on the go-live list).
 */
const CACHE_VERSION = "v1"; // bump when PUBLIC_LIST_COLUMNS or the row shape changes

/** Letters of a description kept in the copy: more than a card's two or three lines show. */
export const DESCRIPTION_KEPT = 400;

async function readEvery<T>(): Promise<T[]> {
  const db = createPublicClient();
  const rows = await readPages<Record<string, unknown>>((from, to) =>
    // By name, then id: a stable order that ends in a unique column, so no charity is skipped or shown twice between pages.
    db.from("charities").select(PUBLIC_LIST_COLUMNS).eq("status", "approved").order("name_en").order("id").range(from, to),
  );
  return rows.map((r) => (typeof r.description_en === "string" && r.description_en.length > DESCRIPTION_KEPT ? { ...r, description_en: cutDescription(r.description_en) } : r)) as T[];
}

/** The first DESCRIPTION_KEPT characters, never splitting an emoji or other two-part character into a broken one (review 08/12/2026). */
export function cutDescription(text: string): string {
  return Array.from(text).slice(0, DESCRIPTION_KEPT).join("");
}

const cached = unstable_cache(async () => ({ at: Date.now(), rows: await readEvery<unknown>() }), [CACHE_VERSION, "every-public-charity"], {
  revalidate: PUBLIC_CHARITY_MAX_STALE_SECONDS,
  tags: [PUBLIC_LIST_TAG],
});

/** Every approved charity, from the shared copy when it is fresh enough, else read now. A failed read throws (never cached). */
export async function loadEveryPublicCharity<T>(): Promise<T[]> {
  const hit = await cached();
  return Date.now() - hit.at > PUBLIC_CHARITY_MAX_STALE_SECONDS * 1000 ? readEvery<T>() : (hit.rows as T[]);
}

/** Clears the shared copy. Charity writes clear it through revalidateCharitySlugs (public-cache.ts); causes call this. Never throws. */
export function revalidatePublicList(): void {
  try {
    revalidateTag(PUBLIC_LIST_TAG, { expire: 0 });
  } catch (e) {
    console.error("public charity list cache: could not refresh", e);
  }
}
