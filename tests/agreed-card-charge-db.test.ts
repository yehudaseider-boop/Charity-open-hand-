/**
 * The fill in migration 20261207000011 (07/12/2026): monthly donations set up before the agreed card charge was saved
 * get the card charge their donor actually agreed and paid, from the monthly donation's own first payment. Only that
 * source, only when it matches, never over a saved one, and running it again changes nothing. Needs the local
 * Supabase, seeded, with the migration applied (it runs the migration's own fill statement again on test rows).
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({
  connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
});
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);

const migration = readFileSync("supabase/migrations/20261207000011_monthly_agreed_card_charge.sql", "utf8");
const FILL = migration.slice(migration.indexOf("update public.recurring_donations r"), migration.indexOf("-- (backfill:end)"));

let donor = "";
let charity = "";

beforeAll(async () => {
  await client.connect();
  donor = (await run("select id from public.donors where email = $1", ["donor@nedivlev.test"])).rows[0].id;
  charity = (await run("select id from public.charities where slug = $1", ["northcliff-meals-fund"])).rows[0].id;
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

/** A monthly donation and its first (paid) payment, as checkout makes them. */
async function monthly(o: { covers: boolean; cover: number; saved?: number | null; firstAmount?: number; firstContribution?: number }) {
  const r = (
    await run(
      `insert into public.recurring_donations (donor_id, charity_id, amount_cents, contribution_cents, covers_card_charge, card_charge_cents, status, gateway, charge_day, next_charge_at)
       values ($1, $2, 18000, 1000, $3, $4, 'active', 'test', 15, now() + interval '1 month') returning id`,
      [donor, charity, o.covers, o.saved ?? null],
    )
  ).rows[0].id as string;
  const amount = o.firstAmount ?? 18_000;
  const contribution = o.firstContribution ?? 1_000;
  const first = (
    await run(
      `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, contribution_cents,
         total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year, recurring_id)
       values ($1, $2, $3, 0, $4, $5, $6, 'test', gen_random_uuid()::text, 'paid', now(), 2027, $7) returning id`,
      [donor, charity, amount, o.cover, contribution, amount + contribution + o.cover, r],
    )
  ).rows[0].id as string;
  await run("update public.recurring_donations set first_donation_id = $1 where id = $2", [first, r]);
  return r;
}
const saved = async (id: string) => (await run("select card_charge_cents from public.recurring_donations where id = $1", [id])).rows[0].card_charge_cents;

describe("filling the agreed card charge on older monthly donations", () => {
  it("the fill statement is found in the migration", () => {
    expect(FILL).toMatch(/^update public\.recurring_donations r[\s\S]+processing_charge_cents > 0;\s*$/);
  });

  it("takes the card charge the donor paid on their first payment, and leaves everything else alone; safe to run again", async () => {
    await tx(async () => {
      const covered = await monthly({ covers: true, cover: 740 });
      const alreadySaved = await monthly({ covers: true, cover: 740, saved: 700 });
      const notCovered = await monthly({ covers: false, cover: 0 });
      const otherGift = await monthly({ covers: true, cover: 740, firstAmount: 25_000 });
      const otherContribution = await monthly({ covers: true, cover: 740, firstContribution: 0 });
      const noCover = await monthly({ covers: true, cover: 0 });
      await run(FILL);
      // pg reads bigint as text.
      expect(String(await saved(covered))).toBe("740");
      expect(String(await saved(alreadySaved))).toBe("700");
      expect(await saved(notCovered)).toBeNull();
      expect(await saved(otherGift)).toBeNull();
      expect(await saved(otherContribution)).toBeNull();
      expect(await saved(noCover)).toBeNull();
      const again = await run(FILL);
      expect(again.rowCount).toBe(0);
      expect(String(await saved(covered))).toBe("740");
    });
  });

  it("a monthly donation without a first payment is left without one", async () => {
    await tx(async () => {
      const r = (
        await run(
          `insert into public.recurring_donations (donor_id, charity_id, amount_cents, contribution_cents, covers_card_charge, status, gateway, charge_day)
           values ($1, $2, 18000, 0, true, 'pending', 'test', 15) returning id`,
          [donor, charity],
        )
      ).rows[0].id as string;
      await run(FILL);
      expect(await saved(r)).toBeNull();
    });
  });
});
