/**
 * Admin's "Emails with a web address" against the real local database (review 07/12/2026): the thank-yous are narrowed
 * in Postgres first (`~*` with MAYBE_ADDRESS), so this proves that filter lets through everything the flag catches,
 * and that a written-out "kitchen dot org" personal thank-you comes back. Needs the local Supabase, seeded, and its
 * settings in .env.local (as the checks on GitHub write them). Everything added is removed afterwards.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { mentionsWebAddress } from "@/lib/charity/thank-you-note";

vi.mock("server-only", () => ({}));

// The server's settings for the local database, as the site reads them.
try {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const at = line.indexOf("=");
    if (at > 0 && /^(NEXT_PUBLIC_SUPABASE_URL|SUPABASE_SECRET_KEY)$/.test(line.slice(0, at)) && !process.env[line.slice(0, at)]) process.env[line.slice(0, at)] = line.slice(at + 1).trim();
  }
} catch {
  // No .env.local: the settings must already be in the environment.
}
if (!/127\.0\.0\.1|localhost/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")) throw new Error("This test runs against the local database only.");

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
const TAG = `flag-${Date.now()}`;
let charity: string, donor: string;

const FLAGGED = [
  `Thank you so much, photos at kitchen dot org (${TAG} 1)`,
  `Thank you so much, photos at kitchen (dot) org (${TAG} 2)`,
  `Thank you so much, photos at kitchen [dot] com (${TAG} 3)`,
  `Thank you so much, photos at kitchen . org . za (${TAG} 4)`,
  `Thank you so much, photos at 196.25.1.200 (${TAG} 5)`,
  `Thank you so much, photos at KITCHEN DOT ORG (${TAG} 6)`,
];
const PLAIN = `Thank you so much for your gift this month (${TAG} 7)`;

beforeAll(async () => {
  await client.connect();
  charity = (await run("select id from public.charities where slug = $1", ["northcliff-meals-fund"])).rows[0].id;
  donor = (await run("insert into public.donors (email, donor_type) values ($1, 'individual') returning id", [`${TAG}@x.test`])).rows[0].id;
  // One a week (the table allows one message a week per donor): weeks long before any real one.
  for (const [i, body] of [...FLAGGED, PLAIN].entries()) {
    await run("insert into public.charity_donor_thanks (charity_id, donor_id, week_start, body, kind) values ($1, $2, date '2001-01-01' + $3::int * 7, $4, 'thank_you')", [charity, donor, i, body]);
  }
});

afterAll(async () => {
  try {
    if (donor) {
      await run("delete from public.charity_donor_thanks where donor_id = $1", [donor]);
      await run("delete from public.donors where id = $1", [donor]);
    }
  } finally {
    await client.end();
  }
});

describe("flagged emails, in the database", () => {
  it("the database's net catches every personal thank-you the flag catches, and only those come back", async () => {
    for (const body of FLAGGED) expect(mentionsWebAddress(body)).toBe(true);
    expect(mentionsWebAddress(PLAIN)).toBe(false);
    const { loadFlaggedEmails } = await import("@/lib/charity/flagged-emails");
    const read = await loadFlaggedEmails(new Date(), []);
    const ours = read.emails.filter((e) => e.charityId === charity && e.body.includes(TAG));
    expect(ours.map((e) => e.body).sort()).toEqual([...FLAGGED].sort());
    expect(ours.every((e) => e.kind === "personal_thank_you")).toBe(true);
    expect(ours.find((e) => e.body.includes("kitchen dot org"))?.addresses).toEqual(["kitchen dot org"]);
    expect(read.names.get(charity)).toBeTruthy();
  });
});
