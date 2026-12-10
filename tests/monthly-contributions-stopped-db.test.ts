/**
 * Contributions to Givezy are off (09/12/2026), and monthly donations set up before then stop carrying one from their
 * next collection (Yehuda, 10/12/2026). The database change (20261210000003) is run here on the local database inside
 * a transaction that is rolled back: every monthly donation that can still be collected loses its contribution (one
 * cancelled because its first payment failed included, since it can still start), each change is logged with the
 * amount it had, the card charge the donor agreed to and their gifts are left as they were, other cancelled ones are
 * left as a record, and a second run changes nothing.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("This test runs against the local database only.");
const client = new pg.Client({ connectionString: url });
const change = readFileSync("supabase/migrations/20261210000003_monthly_contributions_stopped.sql", "utf8");
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);

beforeAll(async () => {
  await client.connect();
  await run("begin");
});
afterAll(async () => {
  await run("rollback");
  await client.end();
});

describe("stopping the contribution on older monthly donations", () => {
  it("stops it on open ones only, logs each with its amount, and a second run changes nothing", async () => {
    const charity = (await run("select id from public.charities where slug = 'northcliff-meals-fund'")).rows[0].id as string;
    const donor = (await run("insert into public.donors (email, donor_type, first_name, last_name) values ($1, 'individual', 'Monthly', 'Test') returning id", [`monthly-${Date.now()}@example.invalid`])).rows[0].id as string;
    const monthly = async (status: string, contribution: number, extra: { endedReason?: string; covers?: number } = {}) =>
      (
        await run(
          `insert into public.recurring_donations (donor_id, charity_id, amount_cents, contribution_cents, status, gateway, charge_day, next_charge_at,
             ended_reason, covers_card_charge, card_charge_cents)
           values ($1, $2, 25000, $3, $4::text::public.recurring_status, 'test', 5, now() + interval '5 days', $5, $6, $7) returning id`,
          [donor, charity, contribution, status, extra.endedReason ?? null, extra.covers !== undefined, extra.covers ?? null],
        )
      ).rows[0].id as string;
    const active = await monthly("active", 1000);
    const paused = await monthly("paused", 2500);
    const failed = await monthly("failed", 1000);
    const pending = await monthly("pending", 1000);
    const covering = await monthly("active", 1000, { covers: 873 });
    const firstFailed = await monthly("cancelled", 1000, { endedReason: "the first payment failed" });
    const cancelled = await monthly("cancelled", 1000, { endedReason: "the donor cancelled" });
    const none = await monthly("active", 0);
    const ids = [active, paused, failed, pending, covering, firstFailed, cancelled, none];
    // A gift already made for one of them: never changed.
    const gift = (
      await run(
        `insert into public.donations (donor_id, charity_id, recurring_id, amount_cents, platform_fee_cents, processing_charge_cents, contribution_cents, total_charged_cents, gateway, gateway_ref, status)
         values ($1, $2, $3, 25000, 0, 0, 1000, 26000, 'test', $4, 'pending') returning id`,
        [donor, charity, active, `stop-${Date.now()}`],
      )
    ).rows[0].id as string;

    await run(change);
    const rows = new Map(
      (await run("select id, amount_cents::int as gift, contribution_cents::int as c, covers_card_charge as covers, card_charge_cents::int as charge from public.recurring_donations where id = any($1)", [ids])).rows.map((r) => [r.id as string, r]),
    );
    for (const id of [active, paused, failed, pending, firstFailed, none]) expect(rows.get(id)).toMatchObject({ gift: 25000, c: 0 });
    // The card charge the donor agreed to stays as agreed.
    expect(rows.get(covering)).toMatchObject({ gift: 25000, c: 0, covers: true, charge: 873 });
    // Cancelled by the donor: never collected again, left as it was, as a record of what it was.
    expect(rows.get(cancelled)).toMatchObject({ gift: 25000, c: 1000 });
    expect((await run("select contribution_cents::int as c, total_charged_cents::int as t from public.donations where id = $1", [gift])).rows[0]).toEqual({ c: 1000, t: 26000 });

    const logged = (await run("select entity_id, details from public.audit_log where action = 'recurring.contribution_stopped' and entity_id = any($1)", [ids])).rows;
    expect(new Map(logged.map((l) => [l.entity_id, l.details.from_cents]))).toEqual(
      new Map([[active, 1000], [paused, 2500], [failed, 1000], [pending, 1000], [covering, 1000], [firstFailed, 1000]]),
    );

    await run(change);
    const again = (await run("select count(*)::int as n from public.audit_log where action = 'recurring.contribution_stopped' and entity_id = any($1)", [ids])).rows[0].n;
    expect(again).toBe(6);
  });
});
