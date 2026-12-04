/**
 * Donors a charity recorded without an email (20261204000001), in the database (review 04/12/2026): once their gift is
 * removed their record can be deleted, nothing that points at a donor blocks it, and what the charity kept about them
 * goes with it; and the existing erasure, by that record's id, clears them like any other donor. Needs the local
 * Supabase, seeded. Every change is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
let charity: string, admin: string;
beforeAll(async () => {
  await client.connect();
  charity = (await run("select id from public.charities where slug = $1", ["northcliff-meals-fund"])).rows[0].id;
  admin = (await run("select id from auth.users where email = $1", ["meals.admin@nedivlev.test"])).rows[0].id;
});
afterAll(() => client.end());
async function tx(fn: () => Promise<void>) {
  await run("begin");
  try {
    await fn();
  } finally {
    await run("rollback");
  }
}

/** One gift recorded without an email, as the website saves it. Its donor record and gift. */
async function recordWithoutEmail(): Promise<{ donor: string; gift: string }> {
  const gift = {
    donor_type: "individual", email: null, first_name: "Thandi", last_name: "Mokoena", phone: "082 000 0000",
    address_line1: "1 Main Road", city: "Soweto", amount_cents: 20_000, paid_at: "2026-03-05T12:00:00+02:00", tax_year: 2027,
    method: "cash", wants_18a: false, campaign_id: null, reference: `NOEMAIL-${Math.random()}`,
  };
  const out = (await run("select public.record_gifts($1, $2, null, $3::jsonb) as r", [charity, admin, JSON.stringify([gift])])).rows[0].r;
  const giftId = out.donation_ids[0] as string;
  const donor = (await run("select donor_id from public.donations where id = $1", [giftId])).rows[0].donor_id as string;
  return { donor, gift: giftId };
}

describe("a donor recorded without an email", () => {
  it("has a record of its own with no email or account", async () => {
    await tx(async () => {
      const { donor } = await recordWithoutEmail();
      const row = (await run("select email, user_id, first_name, phone, address_line1 from public.donors where id = $1", [donor])).rows[0];
      expect(row).toEqual({ email: null, user_id: null, first_name: "Thandi", phone: "082 000 0000", address_line1: "1 Main Road" });
    });
  });

  it("once its gift is removed, the record can be deleted, and the charity's notes, follow-ups and thank-yous go with it", async () => {
    await tx(async () => {
      const { donor, gift } = await recordWithoutEmail();
      await run("insert into public.charity_donor_notes (charity_id, donor_id, body) values ($1, $2, 'Brought cash in person')", [charity, donor]);
      await run("insert into public.charity_donor_reminders (charity_id, donor_id, due_on, what) values ($1, $2, '2027-01-10', 'Call to say thank you')", [charity, donor]);
      await run("insert into public.charity_donor_thanks (charity_id, donor_id, week_start, body) values ($1, $2, '2026-03-02', 'Thank you so much for your gift to the meals fund.')", [charity, donor]);
      // While the gift is there, the record can't go (nothing is left pointing at a missing donor).
      await run("savepoint s");
      await expect(run("delete from public.donors where id = $1", [donor])).rejects.toThrow(/foreign key/);
      await run("rollback to savepoint s");

      await run("delete from public.donations where id = $1", [gift]);
      await expect(run("delete from public.donors where id = $1 and email is null and user_id is null", [donor])).resolves.toMatchObject({ rowCount: 1 });
      for (const t of ["charity_donor_notes", "charity_donor_reminders", "charity_donor_thanks"]) {
        expect((await run(`select count(*)::int as n from public.${t} where donor_id = $1`, [donor])).rows[0].n).toBe(0);
      }
    });
  });

  it("the existing erasure, given the record's id, clears their name, phone and address and keeps the gift's amount and date", async () => {
    await tx(async () => {
      const { donor, gift } = await recordWithoutEmail();
      const counts = (await run("select public.erase_donor_data($1::uuid[]) as c", [[donor]])).rows[0].c;
      expect(counts).toMatchObject({ donors: 1, checkout_details: 1 });
      const d = (await run("select email, first_name, last_name, phone, address_line1, city, erased_at from public.donors where id = $1", [donor])).rows[0];
      expect(d).toMatchObject({ email: `erased+${donor}@erased.invalid`, first_name: null, last_name: null, phone: null, address_line1: null, city: null });
      expect(d.erased_at).not.toBeNull();
      const x = (await run("select email, first_name, phone, address_line1 from public.donation_checkout_details where donation_id = $1", [gift])).rows[0];
      expect(x).toEqual({ email: `erased+${gift}@erased.invalid`, first_name: null, phone: null, address_line1: null });
      expect((await run("select amount_cents::int as a, paid_at is not null as paid from public.donations where id = $1", [gift])).rows[0]).toEqual({ a: 20_000, paid: true });
    });
  });
});
