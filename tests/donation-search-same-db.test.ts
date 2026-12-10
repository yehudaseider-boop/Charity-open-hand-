/**
 * The Donations page's search and its totals must match the same gifts (review, 10/12/2026). The list searches through
 * the database's web API with `containsPattern` (src/lib/charity/dashboard.ts), which escapes LIKE's wildcards for
 * that API's quoting; the totals (`charity_donation_totals`) escape them in SQL. This sends the real search through
 * the real local web API and checks it finds exactly the rows the function's own pattern finds, for searches with
 * "_", "%", "\", quotes, commas and brackets. Only a local address is ever used; its rows are removed afterwards.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { containsPattern, safeSearch } from "@/lib/charity/dashboard";

const ROOT = join(import.meta.dirname, "..");

function localSettings(): { url: string; key: string } | null {
  let text = "";
  try {
    text = readFileSync(join(ROOT, ".env.local"), "utf8");
  } catch {
    return null;
  }
  const get = (name: string) => text.match(new RegExp(`^${name}=["']?([^"'\\n]*)`, "m"))?.[1] ?? "";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || get("NEXT_PUBLIC_SUPABASE_URL");
  const key = process.env.SUPABASE_SECRET_KEY || get("SUPABASE_SECRET_KEY") || get("SUPABASE_SERVICE_ROLE_KEY");
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(url) || !key) return null;
  return { url, key };
}

const settings = localSettings();
const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const tag = `srch${Date.now()}`;
const names = ["Ubuntu_Trust", "UbuntuXTrust", "100% Care", "1000 Care", "Back\\slash Fund", "Backslash Fund", 'Say "hi"', "A, B (C) d.e:f", "ordinary"];
let charityId = "";
const donationIds: string[] = [];

describe.skipIf(process.env.SKIP_DB_TESTS === "yes")("the Donations list's search and its totals find the same gifts", () => {
  beforeAll(async () => {
    if (!settings) throw new Error("No local database settings: .env.local needs NEXT_PUBLIC_SUPABASE_URL (http://127.0.0.1:54321) and SUPABASE_SECRET_KEY. Nothing was checked.");
    await client.connect();
    charityId = (await client.query(
      `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/TEST', now()) returning id`,
      [tag, `S${String(Date.now()).slice(-7)}`],
    )).rows[0].id;
    const donorId = (await client.query(`insert into public.donors (email, donor_type, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', now(), now()) returning id`, [`${tag}@x.test`])).rows[0].id;
    for (const name of names) {
      const id = (await client.query(
        `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, gateway_ref, status) values ($1, $2, 10000, 0, 0, 10000, 'test', gen_random_uuid()::text, 'pending') returning id`,
        [donorId, charityId],
      )).rows[0].id;
      donationIds.push(id);
      await client.query(`insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name, organisation_name, phone) values ($1, 'company', $2, 'X', 'Y', $3, '0821234567')`, [id, `${tag}-${donationIds.length}@x.test`, name]);
    }
  });

  afterAll(async () => {
    if (donationIds.length) {
      await client.query("delete from public.donation_checkout_details where donation_id = any($1)", [donationIds]);
      await client.query("delete from public.donations where id = any($1)", [donationIds]);
    }
    if (charityId) await client.query("delete from public.charities where id = $1", [charityId]);
    await client.query("delete from public.donors where email = $1", [`${tag}@x.test`]).catch(() => undefined);
    await client.end();
  });

  it.each(["ubuntu_trust", "u_untu", "100%", "%", "back\\slash", 'say "hi"', "a, b (c)", "d.e:f", "ORDINARY", "zzz"])("searching %j", async (typed) => {
    const db = createClient(settings!.url, settings!.key, { auth: { persistSession: false, autoRefreshToken: false } });
    const like = containsPattern(typed);
    const viaApi = await db.from("donation_checkout_details").select("organisation_name").in("donation_id", donationIds).or(`organisation_name.ilike.${like}`);
    expect(viaApi.error).toBeNull();
    // The function's own pattern, exactly as written in 20261210000005_donation_totals.sql.
    const viaSql = await client.query(
      `select organisation_name from public.donation_checkout_details
       where donation_id = any($1) and organisation_name ilike '%' || regexp_replace($2, '([\\\\%_])', '\\\\\\1', 'g') || '%'`,
      [donationIds, safeSearch(typed)],
    );
    const sorted = (xs: { organisation_name: string }[]) => xs.map((x) => x.organisation_name).sort();
    expect(sorted(viaApi.data ?? [])).toEqual(sorted(viaSql.rows));
    // Spelled out where it matters, so a mistake both sides share can't pass.
    const pinned: Record<string, string[]> = { ubuntu_trust: ["Ubuntu_Trust"], u_untu: [], "100%": ["100% Care", "1000 Care"], "a, b (c)": ["A, B (C) d.e:f"], zzz: [] };
    if (typed in pinned) expect(sorted(viaSql.rows)).toEqual(pinned[typed]);
  });
});
