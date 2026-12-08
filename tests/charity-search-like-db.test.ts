/**
 * The website's in-memory search match (matchesPattern, security check of 08/12/2026) gives the same answer as the
 * database's `like` on search_text, which it replaced, for the patterns the search page builds. Needs the local
 * Supabase (any database: only `like` and plain_search_text are used, nothing is written).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { matchesPattern } from "@/lib/charity/public-list";
import { searchWords } from "@/lib/charity/search-text";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
beforeAll(() => client.connect());
afterAll(() => client.end());

const texts = ["Northcliff Meals Fund", "Café Straße Trust", "Children's Home 24/7", "Ikhaya Lethu", "Ubuntu Kidz", "Мир детям", "Soweto Soup Kitchen", "aaaa"];
const typed = ["meals fund", "fund meals", "cafe", "strasse trust", "children's", "24 7", "ikhaya", "мир", "soup kitchen soweto", "aa aa", "zzz"];

describe("in-memory search match against the database's like", () => {
  it("agrees for every text and typed search", async () => {
    for (const t of texts) {
      const searchText = (await client.query("select public.plain_search_text($1) as s", [t])).rows[0].s as string;
      for (const q of typed) {
        const pattern = `%${searchWords(q).join("%")}%`;
        const db = (await client.query("select $1::text like $2 as m", [searchText, pattern])).rows[0].m as boolean;
        expect([t, q, matchesPattern(searchText, pattern)]).toEqual([t, q, db]);
      }
    }
  });
});
