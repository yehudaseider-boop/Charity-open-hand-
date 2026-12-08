/**
 * This tax year's total per donor on the Donors list (07/12/2026, migration 20261207000001): the right amounts by
 * Johannesburg dates, refunds taken off, and only for someone who manages the charity. The refusals here fail if the
 * caller filter in charity_donor_tax_year_totals is removed. Needs the local Supabase, seeded, with the migration run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
let admin: string;
let donorUser: string;
let charity: string;
beforeAll(async () => {
  await client.connect();
  admin = (await run("select id from auth.users where email = $1", ["meals.admin@nedivlev.test"])).rows[0].id;
  donorUser = (await run("select id from auth.users where email = $1", ["donor@nedivlev.test"])).rows[0].id;
  charity = (await run("select charity_id from public.charity_admins where user_id = $1 limit 1", [admin])).rows[0].charity_id;
});
afterAll(() => client.end());
async function tx(fn: () => Promise<void>) {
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

/** One made-up donor with gifts at these moments (Johannesburg offsets), amounts and refunds, to the seeded charity. */
async function donorWith(tag: string, gifts: { at: string; cents: number; refunded?: number; status?: string; noDetails?: boolean }[]): Promise<string> {
  const id = (await run("insert into public.donors (email, donor_type, first_name, last_name) values ($1, 'individual', 'Tax', $2) returning id", [`tax-${tag}@example.invalid`, tag])).rows[0].id;
  for (const g of gifts) {
    const gift = (
      await run(
        `insert into public.donations (donor_id, charity_id, amount_cents, refunded_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, status, paid_at, tax_year, wants_18a)
         values ($1, $2, $3, $4, 0, 0, $3, 'test', $5, $6, 2027, false) returning id`,
        [id, charity, g.cents, g.refunded ?? 0, g.status ?? "paid", g.at],
      )
    ).rows[0].id;
    if (!g.noDetails) await run("insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name) values ($1, 'individual', $2, 'Tax', $3)", [gift, `tax-${tag}@example.invalid`, tag]);
  }
  return id;
}

describe("charity_donor_tax_year_totals and charity_donor_list_all with a tax year", () => {
  it("adds up each donor's paid gifts in the tax year by Johannesburg time, less refunds", async () => {
    await tx(async () => {
      // The 2026/27 tax year starts 01/03/2026 in Johannesburg (22:00 UTC on 28/02/2026).
      const a = await donorWith("a", [
        { at: "2026-02-28T23:30:00+02:00", cents: 10_000 }, // last tax year (still 28 February in Johannesburg)
        { at: "2026-03-01T00:30:00+02:00", cents: 20_000 }, // this tax year (28 February in UTC)
        { at: "2026-11-01T10:00:00+02:00", cents: 50_000, refunded: 5_000 },
        { at: "2026-11-02T10:00:00+02:00", cents: 7_000, refunded: 7_000 }, // refunded in full: nothing left
        { at: "2026-11-03T10:00:00+02:00", cents: 9_000, status: "failed" },
      ]);
      const b = await donorWith("b", [{ at: "2025-06-01T10:00:00+02:00", cents: 30_000 }]);
      await as(admin);
      const totals = new Map((await run("select donor_id, tax_year_cents from public.charity_donor_tax_year_totals($1, '2026-03-01')", [charity])).rows.map((r) => [r.donor_id, Number(r.tax_year_cents)]));
      expect(totals.get(a)).toBe(65_000);
      expect(totals.has(b)).toBe(false);
      const list = (await run("select public.charity_donor_list_all($1, '2026-03-01') as all", [charity])).rows[0].all as { donor_id: string; tax_year_cents: number | null; total_cents: number }[];
      expect(list.find((r) => r.donor_id === a)).toMatchObject({ tax_year_cents: 65_000, total_cents: 75_000 });
      // Gave, but not this tax year: R0, not "not known".
      expect(list.find((r) => r.donor_id === b)).toMatchObject({ tax_year_cents: 0 });
      // Without a tax year, the rows are as before, with tax_year_cents null.
      const plain = (await run("select public.charity_donor_list_all($1) as all", [charity])).rows[0].all as { donor_id: string; tax_year_cents: number | null }[];
      expect(plain.find((r) => r.donor_id === a)?.tax_year_cents).toBeNull();
      expect(plain.length).toBe(list.length);
    });
  });

  it("counts the same gifts as all time, so this tax year is never more (migration 20261207000002)", async () => {
    await tx(async () => {
      // A paid gift without its checkout details isn't in the all-time total, so it isn't in this tax year's either.
      const c = await donorWith("c", [
        { at: "2026-04-01T10:00:00+02:00", cents: 10_000 },
        { at: "2026-05-01T10:00:00+02:00", cents: 40_000, noDetails: true },
      ]);
      await as(admin);
      const list = (await run("select public.charity_donor_list_all($1, '2026-03-01') as all", [charity])).rows[0].all as { donor_id: string; tax_year_cents: number; total_cents: number }[];
      expect(list.find((r) => r.donor_id === c)).toMatchObject({ tax_year_cents: 10_000, total_cents: 10_000 });
      for (const r of list) expect(Number(r.tax_year_cents)).toBeLessThanOrEqual(Number(r.total_cents));
    });
  });

  it("refuses someone who doesn't manage the charity (the caller filter), and a signed-out visitor", async () => {
    await tx(async () => {
      await as(donorUser);
      await expect(run("select * from public.charity_donor_tax_year_totals($1, '2026-03-01')", [charity])).rejects.toThrow(/Not allowed/);
    });
    await tx(async () => {
      await as(donorUser);
      await expect(run("select public.charity_donor_list_all($1, '2026-03-01')", [charity])).rejects.toThrow(/Not allowed/);
    });
    await tx(async () => {
      await as(null);
      await expect(run("select * from public.charity_donor_tax_year_totals($1, '2026-03-01')", [charity])).rejects.toThrow(/permission denied/);
    });
    await tx(async () => {
      await as(null);
      await expect(run("select public.charity_donor_list_all($1, '2026-03-01')", [charity])).rejects.toThrow(/permission denied/);
    });
  });

  it("refuses the admin of another charity, for both functions", async () => {
    await tx(async () => {
      // A charity of their own, owned by the seeded donor: they manage it, but not the Meals charity.
      const other = (
        await run(
          "insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'Other', 'Other NPC', 'approved', true, 's18A/TEST', now()) returning id",
          [`tax-other-${Date.now()}`, `T${String(Date.now()).slice(-6)}`],
        )
      ).rows[0].id;
      await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'owner')", [other, donorUser]);
      await as(donorUser);
      // Their own charity works (no donors yet), the Meals charity is refused.
      expect((await run("select * from public.charity_donor_tax_year_totals($1, '2026-03-01')", [other])).rows).toEqual([]);
      await expect(run("select * from public.charity_donor_tax_year_totals($1, '2026-03-01')", [charity])).rejects.toThrow(/Not allowed/);
    });
    await tx(async () => {
      const other = (
        await run(
          "insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'Other', 'Other NPC', 'approved', true, 's18A/TEST', now()) returning id",
          [`tax-other2-${Date.now()}`, `U${String(Date.now()).slice(-6)}`],
        )
      ).rows[0].id;
      await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'owner')", [other, donorUser]);
      await as(donorUser);
      await expect(run("select public.charity_donor_list_all($1, '2026-03-01')", [charity])).rejects.toThrow(/Not allowed/);
    });
  });

  it("checks the caller in the function itself, pins its search path, and the list keeps no powers of its own", async () => {
    const def = (await run("select pg_get_functiondef('public.charity_donor_tax_year_totals(uuid, date)'::regprocedure) as d")).rows[0].d as string;
    expect(def).toMatch(/is_charity_admin\(p_charity_id\)/);
    expect(def).toMatch(/raise exception 'Not allowed'/);
    expect(def).toMatch(/search_path/);
    const list = await run("select prosecdef from pg_proc where proname = 'charity_donor_list_all'");
    expect(list.rows.map((r) => r.prosecdef)).toEqual([false]);
  });
});
