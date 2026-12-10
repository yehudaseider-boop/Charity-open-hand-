/**
 * One donor read from the donor list by id (loadDonor, 10/12/2026), against the real schema: the single-donor pages
 * now ask charity_donor_list for one donor instead of reading every donor and picking one. This checks the database
 * gives that one row exactly as the whole list does, with the same contact rules and refusals. Fixtures are built in
 * a transaction that is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({
  connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
});
beforeAll(() => client.connect());
afterAll(() => client.end());

const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
const one = async (sql: string, args: unknown[] = []) => (await run(sql, args)).rows[0];
async function tx(fn: () => Promise<void>) {
  await run("begin");
  try {
    await fn();
  } finally {
    await run("rollback");
  }
}

let seq = 0;
const stamp = () => `${++seq}-${Date.now()}`;

async function user() {
  const { id } = await one("insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id", [`do${stamp()}@x.test`]);
  return id as string;
}
async function charity(adminUser?: string, role = "owner") {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/TEST', now()) returning id`,
    [`do-${stamp()}`, `O${String(Date.now()).slice(-6)}${seq}`],
  );
  if (adminUser) await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, $3)", [id, adminUser, role]);
  return id as string;
}
async function donorWith(c: string, amounts: number[]) {
  const { id: d } = await one(
    `insert into public.donors (email, donor_type, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', now(), now()) returning id`,
    [`dod${stamp()}@x.test`],
  );
  for (const amount of amounts) {
    const { id } = await one(
      `insert into public.donations (donor_id, charity_id, amount_cents, refunded_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year)
       values ($1, $2, $3::bigint, 0, 0, 0, $3::bigint, 'test', gen_random_uuid()::text, 'paid', now() - interval '3 days', 2027) returning id`,
      [d, c, amount],
    );
    await run(
      `insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name, phone) values ($1, 'individual', $2, 'Thandi', 'Mokoena', '0821234567')`,
      [id, `g${seq}@x.test`],
    );
  }
  return d as string;
}
const asUser = async (id: string, aal = "aal2") => {
  await run("set local role authenticated");
  await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id, role: "authenticated", aal, amr: [{ method: "otp" }] })]);
};

/** What loadDonor asks for: the list filtered to one donor id (PostgREST's .eq on the function's rows). */
const oneDonor = async (c: string, d: string) => (await run("select * from public.charity_donor_list($1) where donor_id = $2", [c, d])).rows;
const wholeList = async (c: string) => (await run("select * from public.charity_donor_list($1)", [c])).rows;

describe("one donor from charity_donor_list", () => {
  it("gives the same row the whole list gives, and nothing for a donor who isn't the charity's", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const other = await charity();
      const d1 = await donorWith(c, [10_000, 5_000]);
      await donorWith(c, [20_000]);
      const elsewhere = await donorWith(other, [30_000]);

      await asUser(a);
      const rows = await oneDonor(c, d1);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual((await wholeList(c)).find((r) => r.donor_id === d1));
      expect(Number(rows[0].total_cents)).toBe(15_000);
      expect(Number(rows[0].donation_count)).toBe(2);
      expect(await oneDonor(c, elsewhere)).toEqual([]);
    });
  });

  it("hides email and phone from a viewer, as the list does", async () => {
    await tx(async () => {
      const owner = await user();
      const c = await charity(owner);
      const viewer = await user();
      await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'viewer')", [c, viewer]);
      const d = await donorWith(c, [10_000]);

      await asUser(owner);
      expect((await oneDonor(c, d))[0].email).toMatch(/@x\.test$/);
      await run("reset role");
      await asUser(viewer);
      const [seen] = await oneDonor(c, d);
      expect(seen.email).toBeNull();
      expect(seen.phone).toBeNull();
      expect(seen).toEqual((await wholeList(c))[0]);
    });
  });

  it("refuses someone outside the charity or without the second step", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const otherOwner = await user();
      await charity(otherOwner);
      const d = await donorWith(c, [10_000]);
      const refused = async (who: string, aal: string) => {
        await run("savepoint s");
        await asUser(who, aal);
        await expect(oneDonor(c, d)).rejects.toThrow(/Not allowed/);
        await run("rollback to savepoint s");
        await run("reset role");
      };
      await refused(a, "aal1");
      await refused(otherOwner, "aal2");
    });
  });
});
