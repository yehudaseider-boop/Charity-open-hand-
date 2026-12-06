/**
 * Removing a gift recorded without an email, against the real local database through the server's own client (review
 * 04/12/2026): the donor record it had of its own goes, with what the charity kept about it (notes, appeal places,
 * receipt decisions, journey places), and their name comes off the "recorded a gift" rows (found by the donor record on
 * the row, and by the gift for older rows). The delete is conditioned (only no email, no account), and a record the
 * database refuses to delete (a gift still points at it) is left safely. Needs the local Supabase, seeded, and its
 * settings in .env.local (as the checks on GitHub write them). Everything added is removed afterwards.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";

vi.mock("server-only", () => ({}));
// The audit log can't be deleted from: kept out of it here (the audit entries are checked in recorded-gift-left-over-donors.test.ts).
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/charity/gift-proof-store", () => ({ dropEmptyProofs: async () => {}, removeProof: async () => ({ ok: true }), awaitingFinishMessage: () => "" }));
// Undo refreshes the charity's public pages (Next.js cache): nothing to refresh in a test.
vi.mock("@/lib/charity/public-cache", () => ({ revalidateCharityPages: async () => {} }));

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
const REF = `LEFTOVER-${Date.now()}`;
let charity: string, admin: string, appeal: string, journey: string;
const donors: string[] = [];

/** One gift recorded as the website saves it. Its donor record and gift. */
async function record(n: number, o: Record<string, unknown> = {}): Promise<{ donor: string; gift: string }> {
  const g = { donor_type: "individual", email: null, first_name: "Thandi", last_name: "Mokoena", phone: "082 000 0000", address_line1: "1 Main Road", amount_cents: 20_000, paid_at: "2026-03-05T12:00:00+02:00", tax_year: 2027, method: "cash", wants_18a: false, campaign_id: null, reference: `${REF}-${n}`, ...o };
  const out = (await run("select public.record_gifts($1, $2, null, $3::jsonb) as r", [charity, admin, JSON.stringify([g])])).rows[0].r;
  const gift = out.donation_ids[0] as string;
  const donor = (await run("select donor_id from public.donations where id = $1", [gift])).rows[0].donor_id as string;
  donors.push(donor);
  return { donor, gift };
}
const count = async (table: string, donor: string) => (await run(`select count(*)::int as n from public.${table} where donor_id = $1`, [donor])).rows[0].n as number;

beforeAll(async () => {
  await client.connect();
  charity = (await run("select id from public.charities where slug = $1", ["northcliff-meals-fund"])).rows[0].id;
  admin = (await run("select id from auth.users where email = $1", ["meals.admin@nedivlev.test"])).rows[0].id;
  appeal = (await run("insert into public.charity_appeals (charity_id, subject, body, audience, audience_label) values ($1, 'Winter meals', 'Help us serve hot meals this winter.', '{}'::jsonb, 'Everyone') returning id", [charity])).rows[0].id;
  journey = (await run("insert into public.charity_journeys (charity_id, kind) values ($1, 'winback') returning id", [charity])).rows[0].id;
});

afterAll(async () => {
  try {
    await run("delete from public.charity_actions where charity_id = $1 and details->>'test' = $2", [charity, REF]);
    await run("delete from public.donations where external_ref like $1", [`${REF}%`]);
    if (donors.length) await run("delete from public.donors where id = any($1::uuid[])", [donors]);
    await run("delete from public.charity_appeals where id = $1", [appeal]);
    await run("delete from public.charity_journeys where id = $1", [journey]);
  } finally {
    await client.end();
  }
});

describe("removing a gift recorded without an email, in the database", () => {
  it("deletes its donor record with what the charity kept about it, and takes the name off its \"recorded a gift\" rows", async () => {
    const { removeRecorded } = await import("@/lib/charity/recorded-gifts-store");
    const a = await record(1);
    await run("insert into public.charity_donor_notes (charity_id, donor_id, body) values ($1, $2, 'Brought cash in person')", [charity, a.donor]);
    await run("insert into public.charity_appeal_recipients (appeal_id, charity_id, donor_id) values ($1, $2, $3)", [appeal, charity, a.donor]);
    await run("insert into public.receipt_plan_decisions (charity_id, tax_year, donor_id, decision, certificate_fingerprint) values ($1, 2027, $2, 'approved', $3)", [charity, a.donor, "a".repeat(64)]);
    await run("insert into public.charity_journey_enrolments (charity_id, donor_id, source, next_due_at, journey_id) values ($1, $2, 'winback', now(), $3)", [charity, a.donor, journey]);
    // Its row, with the donor record on it; an older row with only the gift in its undo; another donor's row.
    const other = await record(2);
    const rows = (
      await run(
        `insert into public.charity_actions (charity_id, user_id, kind, details, undo) values
           ($1, $2, 'gift_recorded', jsonb_build_object('name', 'Thandi Mokoena', 'donorId', $3::text, 'test', $5::text), null),
           ($1, $2, 'gift_recorded', jsonb_build_object('name', 'Thandi Mokoena', 'test', $5::text), jsonb_build_object('type', 'remove_recorded', 'donationIds', jsonb_build_array($4::text))),
           ($1, $2, 'gift_recorded', jsonb_build_object('name', 'Sipho Dlamini', 'donorId', $6::text, 'test', $5::text), null)
         returning id`,
        [charity, admin, a.donor, a.gift, REF, other.donor],
      )
    ).rows.map((r) => r.id as string);

    expect(await removeRecorded({ charityId: charity, userId: admin, donationId: a.gift })).toEqual({ ok: true, removed: 1 });
    expect((await run("select count(*)::int as n from public.donors where id = $1", [a.donor])).rows[0].n).toBe(0);
    for (const t of ["charity_donor_notes", "charity_appeal_recipients", "receipt_plan_decisions", "charity_journey_enrolments"]) expect(await count(t, a.donor), t).toBe(0);
    const names = (await run("select id, details->>'name' as name from public.charity_actions where id = any($1::uuid[])", [rows])).rows;
    expect(Object.fromEntries(names.map((r) => [r.id, r.name]))).toEqual({ [rows[0]]: "a donor", [rows[1]]: "a donor", [rows[2]]: "Sipho Dlamini" });
    // The other donor's record is untouched.
    expect((await run("select first_name from public.donors where id = $1", [other.donor])).rows[0].first_name).toBe("Thandi");
  });

  it("taking back the recording (Undo) deletes the donor record and the charity's notes about them too (decided 06/12/2026)", async () => {
    const { undoAction } = await import("@/lib/charity/charity-actions");
    const a = await record(6);
    await run("insert into public.charity_donor_notes (charity_id, donor_id, body) values ($1, $2, 'Asked us to call before Friday')", [charity, a.donor]);
    const action = (
      await run(
        `insert into public.charity_actions (charity_id, user_id, kind, details, undo) values
           ($1, $2, 'gift_recorded', jsonb_build_object('name', 'Thandi Mokoena', 'donorId', $3::text, 'test', $4::text), jsonb_build_object('type', 'remove_recorded', 'donationIds', jsonb_build_array($5::text)))
         returning id`,
        [charity, admin, a.donor, REF, a.gift],
      )
    ).rows[0].id as string;
    expect(await count("charity_donor_notes", a.donor)).toBe(1);
    expect((await undoAction(charity, action, admin, "approved")).ok).toBe(true);
    expect((await run("select count(*)::int as n from public.donations where id = $1", [a.gift])).rows[0].n).toBe(0);
    expect((await run("select count(*)::int as n from public.donors where id = $1", [a.donor])).rows[0].n).toBe(0);
    expect(await count("charity_donor_notes", a.donor)).toBe(0);
  });

  it("keeps a record with an email, and one that still has another gift", async () => {
    const { removeRecorded } = await import("@/lib/charity/recorded-gifts-store");
    const withEmail = await record(3, { email: `leftover.${Date.now()}@example.test`, first_name: "Sipho" });
    const twice = await record(4);
    await run(
      `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, status, paid_at, tax_year, recorded_method, came_from, external_ref)
       values ($1, $2, 5000, 0, 0, 5000, 'recorded', 'paid', '2026-03-06T12:00:00+02:00', 2027, 'cash', 'recorded', $3)`,
      [twice.donor, charity, `${REF}-4b`],
    );
    await removeRecorded({ charityId: charity, userId: admin, donationId: withEmail.gift });
    await removeRecorded({ charityId: charity, userId: admin, donationId: twice.gift });
    expect((await run("select count(*)::int as n from public.donors where id = any($1::uuid[])", [[withEmail.donor, twice.donor]])).rows[0].n).toBe(2);
  });

  it("the delete is conditioned, and a record the database refuses is left safely while the rest still go", async () => {
    const { deleteDonorsLeftBare } = await import("@/lib/charity/left-over-donors");
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const kept = await record(5); // still has its gift: the database refuses its delete
    const withEmail = (await run("insert into public.donors (email, donor_type) values ($1, 'individual') returning id", [`bare.${Date.now()}@example.test`])).rows[0].id as string;
    const bare = (await run("insert into public.donors (email, donor_type, first_name) values (null, 'individual', 'Lerato') returning id", [])).rows[0].id as string;
    donors.push(withEmail, bare);
    const gone = await deleteDonorsLeftBare(createAdminClient(), [kept.donor, withEmail, bare]);
    expect(gone).toEqual([bare]);
    expect((await run("select id from public.donors where id = any($1::uuid[]) order by id", [[kept.donor, withEmail, bare]])).rows.map((r) => r.id).sort()).toEqual([kept.donor, withEmail].sort());
  });
});
