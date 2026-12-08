/**
 * The tax-year changeover inside the database (03/12/2026). The website's own clock was checked at awkward moments
 * the same day (the whole suite at 23:59 on 28/02, 00:00 on 01/03, a leap day and New Year's Eve); this checks the
 * database's rules at the same moments. 00:00 on 1 March in Johannesburg is still 28 February (22:00) by the
 * server's UTC clock, so a rule that used UTC would put that gift in the wrong tax year and month.
 * Needs the local Supabase, seeded.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
let admin: string;
beforeAll(async () => {
  await client.connect();
  admin = (await run("select id from auth.users where email = $1", ["meals.admin@nedivlev.test"])).rows[0].id;
});
afterAll(() => client.end());

const CHARITY = "11111111-2222-4333-8444-0000000000c1";
// Last second of tax year 2027 and first second of tax year 2028, Johannesburg time (UTC+2, no daylight saving).
const LAST = "2027-02-28T21:59:59Z"; // 23:59:59 on 28/02/2027
const FIRST = "2027-02-28T22:00:00Z"; // 00:00:00 on 01/03/2027

async function tx(fn: () => Promise<void>) {
  await run("begin");
  try {
    await run(
      "insert into public.charities (id, slug, name_en, legal_name_en, status, quickgive_code, is_s18a, s18a_reference, mandate_signed_at) values ($1, 'changeover-test', 'Changeover test', 'Changeover test NPC', 'approved', 'CHANGE01', true, 's18A/TEST', now())",
      [CHARITY],
    );
    await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'admin')", [CHARITY, admin]);
    // Two online gifts either side of midnight, with the tax year the website stores for each (taxYearFor, checked at
    // this moment in dates.test.ts). Every paid gift has one (the database refuses a paid gift without).
    await run(
      `with d as (insert into public.donors (email, donor_type, first_name, last_name)
                  select 'changeover-' || n || '@example.invalid', 'individual', 'Test', 'Donor' from generate_series(1, 2) n returning id),
            dn as (select id, row_number() over () as n from d)
       insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, status, paid_at, tax_year)
       select dn.id, $1, case dn.n when 1 then 10000 else 20000 end, 0, 0, case dn.n when 1 then 10000 else 20000 end, 'test', 'paid',
              case dn.n when 1 then $2::timestamptz else $3::timestamptz end, case dn.n when 1 then 2027 else 2028 end
       from dn`,
      [CHARITY, LAST, FIRST],
    );
    await run("set local role authenticated");
    await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: admin, role: "authenticated", aal: "aal2" })]);
    await fn();
  } finally {
    await run("rollback");
  }
}

describe("the tax-year changeover in the database", () => {
  it("counts 23:59:59 on 28/02 in the old tax year and 00:00 on 01/03 in the new one (the report)", async () => {
    await tx(async () => {
      const report = async (year: number) =>
        (await run("select public.charity_report_summary($1, $2, 2028, 3, 'Africa/Johannesburg') as r", [CHARITY, year])).rows[0].r;
      const old = await report(2027);
      const next = await report(2028);
      expect(old.tax_year).toBe(2027);
      expect(next.tax_year).toBe(2028);
      expect(old.months).toEqual([{ month: "2027-02", cents: 10000, count: 1 }]);
      expect(next.months).toEqual([{ month: "2027-03", cents: 20000, count: 1 }]);
    });
  });

  it("puts 00:00 on 01/03 in March, not February (the monthly totals)", async () => {
    await tx(async () => {
      const rows = (await run("select month::text, donation_count::int, amount_cents::int from public.charity_monthly_totals($1, 24) order by month", [CHARITY])).rows;
      expect(rows).toEqual([
        { month: "2027-02-01", donation_count: 1, amount_cents: 10000 },
        { month: "2027-03-01", donation_count: 1, amount_cents: 20000 },
      ]);
    });
  });
});

describe("the monthly charge day in short months", () => {
  // monthly_charge_time(the month's start in Johannesburg time, the donor's charge day): 08:00 Johannesburg = 06:00 UTC.
  const at = async (monthStart: string, day: number) =>
    (await run("select to_char(public.monthly_charge_time($1::timestamp, $2) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as t", [monthStart, day])).rows[0].t;

  it("moves the 29th, 30th and 31st to the last day of February, and keeps a leap day", async () => {
    expect(await at("2027-02-01", 31)).toBe("2027-02-28 06:00");
    expect(await at("2027-02-01", 29)).toBe("2027-02-28 06:00");
    expect(await at("2028-02-01", 31)).toBe("2028-02-29 06:00");
    expect(await at("2028-02-01", 29)).toBe("2028-02-29 06:00");
  });

  it("keeps the 31st in long months and moves it in 30-day months", async () => {
    expect(await at("2027-03-01", 31)).toBe("2027-03-31 06:00");
    expect(await at("2027-04-01", 31)).toBe("2027-04-30 06:00");
    expect(await at("2026-12-01", 31)).toBe("2026-12-31 06:00");
  });
});
