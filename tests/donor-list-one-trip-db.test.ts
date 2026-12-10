/**
 * The Donors list in one trip (01/12/2026): charity_donor_list_all gives exactly the rows of charity_donor_list, in
 * the page's order, and is exactly as private. Needs the local Supabase, seeded.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
let admin: string;
let donor: string;
let charity: string;
beforeAll(async () => {
  await client.connect();
  admin = (await run("select id from auth.users where email = $1", ["meals.admin@nedivlev.test"])).rows[0].id;
  donor = (await run("select id from auth.users where email = $1", ["donor@nedivlev.test"])).rows[0].id;
  charity = (await run("select charity_id from public.charity_admins where user_id = $1 limit 1", [admin])).rows[0].charity_id;
});
afterAll(() => client.end());
async function tx(fn: () => Promise<void>) {
  // One fixed snapshot: other test files add gifts to the same seeded charity while this runs.
  await run("begin isolation level repeatable read");
  try {
    await fn();
  } finally {
    await run("rollback");
  }
}
async function as(who: string | null) {
  await run("reset role");
  if (!who) return run("set local role anon");
  await run("set local role authenticated");
  await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who, role: "authenticated", aal: "aal2" })]);
}
const ORDER = "order by total_cents desc, last_paid_at desc, donor_id";

describe("charity_donor_list_all", () => {
  it("gives the same rows as charity_donor_list, in the page's order", async () => {
    await tx(async () => {
      // 60 made-up donors with 1 to 7 gifts each (organisations among them), a few part refunds, one fully refunded
      // gift, and gifts 2 and 3 of a donor paid at the same moment (k / 2).
      await run(`
        with d as (
          insert into public.donors (email, donor_type, first_name, last_name)
          select 'one-trip-' || g || '@example.invalid', 'individual', 'First' || g, 'Last' || g from generate_series(1, 60) g
          returning id),
        dn as (select id, row_number() over () as n from d),
        gifts as (
          insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, status, paid_at, tax_year, wants_18a)
          select dn.id, $1, a, 0, 0, a, 'test', 'paid', t, 2027, (dn.n + k) % 3 = 0
          from dn, generate_series(1, 7) k,
               lateral (select (5000 + ((dn.n * 37 + k * 101) % 50) * 1000)::bigint as a,
                               '2026-11-01T10:00:00+02'::timestamptz - ((dn.n * 13 + (k / 2) * 97) % 200) * interval '1 day' as t) x
          where k <= 1 + dn.n % 7
          returning id, donor_id)
        insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name, organisation_name, phone)
        select g.id, case when right(g.id::text, 1) in ('a', 'b') then 'company'::public.donor_type else 'individual'::public.donor_type end,
               'd-' || g.id || '@example.invalid', 'First', 'Last', 'Org ' || left(g.id::text, 3), '071' || left(g.id::text, 4)
        from gifts g`, [charity]);
      // Test data only: opens the guard that keeps refunded_cents to record_partial_refund (20261210000001), for this transaction.
      await run("select set_config('givezy.refund_write', 'on', true)");
      await run("update public.donations set refunded_cents = 1000 where id in (select id from public.donations where charity_id = $1 order by id limit 8)", [charity]);
      // The fully refunded gift belongs to a donor with other gifts: a donor whose only gift is refunded rightly leaves
      // the list, and gift ids are random, so picking any gift made this fail now and then (02/12/2026, 59 of 60).
      await run(
        `update public.donations set status = 'refunded', refunded_at = now(), refunded_cents = amount_cents where id = (
           select d.id from public.donations d
           where d.charity_id = $1 and (select count(*) from public.donations x where x.charity_id = $1 and x.donor_id = d.donor_id) > 1
           order by d.id desc limit 1)`,
        [charity],
      );
      await as(admin);
      const paged = (await run(`select to_jsonb(l) as r from public.charity_donor_list($1) l ${ORDER}`, [charity])).rows.map((x) => x.r);
      const one = (await run("select public.charity_donor_list_all($1) as all", [charity])).rows[0].all;
      expect(paged.filter((r: { email: string | null }) => /^d-/.test(r.email ?? "")).length).toBeGreaterThanOrEqual(60);
      // Since 07/12/2026 (migration 20261207000001) each row also says tax_year_cents: null when no tax year is asked for.
      expect(one).toEqual(paged.map((r: Record<string, unknown>) => ({ ...r, tax_year_cents: null })));
    });
  });

  it("gives an empty list, not nothing, for a charity with no donors", async () => {
    await tx(async () => {
      await run("insert into public.charities (id, slug, name_en, legal_name_en, status, quickgive_code, is_s18a, s18a_reference, mandate_signed_at) values ('11111111-2222-4333-8444-000000000001', 'empty-test', 'Empty test', 'Empty test NPC', 'approved', 'EMPTYT01', true, 's18A/TEST', now())");
      await run("insert into public.charity_admins (charity_id, user_id, role) values ('11111111-2222-4333-8444-000000000001', $1, 'admin')", [admin]);
      await as(admin);
      expect((await run("select public.charity_donor_list_all('11111111-2222-4333-8444-000000000001') as all")).rows[0].all).toEqual([]);
    });
  });

  it("refuses someone who doesn't manage the charity, and a signed-out visitor", async () => {
    await tx(async () => {
      await as(donor);
      await expect(run("select public.charity_donor_list_all($1)", [charity])).rejects.toThrow(/Not allowed/);
    });
    await tx(async () => {
      await as(null);
      await expect(run("select public.charity_donor_list_all($1)", [charity])).rejects.toThrow(/permission denied/);
    });
  });

  it("has no powers of its own (security invoker)", async () => {
    const r = await run("select prosecdef from pg_proc where proname = 'charity_donor_list_all'");
    expect(r.rows[0].prosecdef).toBe(false);
  });
});
