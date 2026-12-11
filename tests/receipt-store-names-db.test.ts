/**
 * The receipts page's donor names come with the gifts it already reads (11/12/2026), so it no longer reads the same
 * gifts again, 200 at a time, for names. This reads real gifts through the real local web API with the real receipt
 * store and checks each name is exactly what a receipt prints (receiptDonorName on the details typed with the gift),
 * and that the page's planning still finds every gift in a large read (more than one page). Only a local address is
 * ever used; its rows are removed afterwards.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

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
const tag = `rnames${Date.now()}`;
let charityId = "";
const named: Record<string, string> = {};
const YEAR = 2026;
const MANY = 1_250; // more than one page of 1 000

describe.skipIf(process.env.SKIP_DB_TESTS === "yes")("donor names read with the gifts on the receipts page", () => {
  beforeAll(async () => {
    if (!settings) throw new Error("No local database settings: .env.local needs NEXT_PUBLIC_SUPABASE_URL (http://127.0.0.1:54321) and SUPABASE_SECRET_KEY. Nothing was checked.");
    await client.connect();
    charityId = (await client.query(
      `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/TEST', now()) returning id`,
      [tag, `N${String(Date.now()).slice(-7)}`],
    )).rows[0].id;
    const donorId = (await client.query(`insert into public.donors (email, donor_type, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', now(), now()) returning id`, [`${tag}@x.test`])).rows[0].id;
    const gift = async (details: { type: string; first?: string | null; last?: string | null; org?: string | null; erased?: boolean } | null) => {
      const id = (await client.query(
        `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year, wants_18a)
         values ($1, $2, 10000, 0, 0, 10000, 'test', gen_random_uuid()::text, 'paid', '2025-10-01T10:00:00Z', $3, true) returning id`,
        [donorId, charityId, YEAR],
      )).rows[0].id as string;
      if (details) {
        await client.query(
          `insert into public.donation_checkout_details (donation_id, donor_type, first_name, last_name, organisation_name, erased_at) values ($1, $2, $3, $4, $5, $6)`,
          [id, details.type, details.first ?? null, details.last ?? null, details.org ?? null, details.erased ? new Date().toISOString() : null],
        );
      }
      return id;
    };
    named[await gift({ type: "individual", first: "Thandi", last: "Mokoena" })] = "Thandi Mokoena";
    named[await gift({ type: "individual", first: "  Sipho ", last: null })] = "Sipho";
    named[await gift({ type: "company", org: " Ubuntu Holdings (Pty) Ltd " })] = "Ubuntu Holdings (Pty) Ltd";
    named[await gift({ type: "trust", first: "Not", last: "Used", org: "Lerato Family Trust" })] = "Lerato Family Trust";
    named[await gift({ type: "individual", first: null, last: null })] = "";
    named[await gift({ type: "individual", first: "Gone", last: "Person", erased: true })] = "erased";
    named[await gift(null)] = "no details";
    // A large charity: more than one page of gifts, all with details.
    await client.query(
      `with g as (
         insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year, wants_18a)
         select $1, $2, 10000, 0, 0, 10000, 'test', gen_random_uuid()::text, 'paid', '2025-10-01T10:00:00Z', $3, true from generate_series(1, $4) returning id)
       insert into public.donation_checkout_details (donation_id, donor_type, first_name, last_name) select id, 'individual', 'Many', 'Donor' from g`,
      [donorId, charityId, YEAR, MANY],
    );
  });

  afterAll(async () => {
    if (charityId) {
      // Paid gifts can't be deleted by design; this local test's own rows are removed with the guards off, as races-db does.
      await client.query("set session_replication_role = replica");
      await client.query("delete from public.donation_checkout_details where donation_id in (select id from public.donations where charity_id = $1)", [charityId]);
      await client.query("delete from public.donations where charity_id = $1", [charityId]);
      await client.query("delete from public.donors where email = $1", [`${tag}@x.test`]);
      await client.query("delete from public.charities where id = $1", [charityId]);
      await client.query("set session_replication_role = origin");
    }
    await client.end();
  });

  it("each gift's name is the one a receipt prints, and erased gifts or gifts without details are left out as before", async () => {
    const { supabaseReceiptStore } = await import("@/lib/receipts/store");
    const db = createClient(settings!.url, settings!.key, { auth: { persistSession: false } });
    const gifts = await supabaseReceiptStore(db).listDonations(YEAR, charityId);
    const byId = new Map(gifts.map((g) => [g.id, g]));
    for (const [id, name] of Object.entries(named)) {
      if (name === "erased" || name === "no details") expect(byId.has(id)).toBe(false);
      else expect(byId.get(id)?.donorName).toBe(name);
    }
    expect(gifts).toHaveLength(5 + MANY);
    expect(new Set(gifts.map((g) => g.id)).size).toBe(gifts.length);
    expect(gifts.filter((g) => g.donorName === "Many Donor")).toHaveLength(MANY);
  });
});
