/**
 * Database guards on s18A receipts and refunds (migration 20261210000001, data audit 10/12/2026). Fixtures are built in
 * a transaction that is rolled back; "set constraints all immediate" runs the end-of-step receipt total check early.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import pg from "pg";
import { dailyDigest, type DailyChecks } from "@/lib/ops/daily";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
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
/** One statement expected to fail, without breaking the surrounding transaction. */
async function refused(sql: string, args: unknown[], pattern: RegExp) {
  await run("savepoint attempt");
  await expect(run(sql, args)).rejects.toThrow(pattern);
  await run("rollback to savepoint attempt");
}

let seq = 0;
const stamp = () => `${++seq}-${Date.now()}`;
async function charity() {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at)
     values ($1, $2, 'Test', 'Test NPC', 'approved', true, 's18A/1', '2026-03-09T00:00:00+02:00') returning id`,
    [`rg-${stamp()}`, `P${seq}${String(Date.now()).slice(-5)}`],
  );
  return id as string;
}
async function donor() {
  const { id } = await one(`insert into public.donors (email, donor_type, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', now(), now()) returning id`, [`rg${stamp()}@x.test`]);
  return id as string;
}
async function gift(c: string, d: string, amount: number) {
  const { id } = await one(
    `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents,
       gateway, gateway_ref, wants_18a, status, paid_at, tax_year)
     values ($1, $2, $3, 0, 0, $3, 'test', gen_random_uuid()::text, true, 'paid', '2026-10-01T10:00:00Z', 2027) returning id`,
    [d, c, amount],
  );
  return id as string;
}

async function receipt(c: string, d: string, cents: number, year = 2027) {
  const { id } = await one(
    `insert into public.s18a_receipts (charity_id, receipt_number, donor_id, tax_year, amount_cents, details)
     values ($1, (select coalesce(max(receipt_number), 0) + 1 from public.s18a_receipts where charity_id = $1), $2, $3, $4, '{}'::jsonb) returning id`,
    [c, d, year, cents],
  );
  return id as string;
}
const link = (r: string, g: string) => run("insert into public.s18a_receipt_donations (receipt_id, donation_id) values ($1, $2)", [r, g]);
/** Runs the end-of-step checks now, inside the test's transaction. */
const finish = async () => {
  await run("set constraints all immediate");
  await run("set constraints all deferred");
};
const issueSql = "select * from public.issue_s18a_receipt($1, $2, 2027, $3::uuid[], 'RG', '{}'::jsonb)";

describe("which gifts can go on an s18A receipt (data audit 10/12/2026)", () => {
  it("issue_s18a_receipt still works, and its total is checked", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      const g1 = await gift(c, d, 50_000), g2 = await gift(c, d, 25_000);
      const r = (await run(issueSql, [c, d, [g1, g2]])).rows[0];
      expect(Number(r.amount_cents)).toBe(75_000);
      await finish();
    });
  });

  it("refuses an unpaid gift", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      const g = await gift(c, d, 50_000);
      await run("update public.donations set status = 'refunded', refunded_at = now() where id = $1", [g]);
      const r = await receipt(c, d, 50_000);
      await refused("insert into public.s18a_receipt_donations (receipt_id, donation_id) values ($1, $2)", [r, g], /Only a paid donation/);
    });
  });

  it("refuses a gift that didn't ask for a receipt", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      const { id: g } = await one(
        `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents,
           gateway, gateway_ref, wants_18a, status, paid_at, tax_year)
         values ($1, $2, 50000, 0, 0, 50000, 'test', gen_random_uuid()::text, false, 'paid', '2026-10-01T10:00:00Z', 2027) returning id`,
        [d, c],
      );
      const r = await receipt(c, d, 50_000);
      await refused("insert into public.s18a_receipt_donations (receipt_id, donation_id) values ($1, $2)", [r, g], /did not ask/);
    });
  });

  it("refuses another charity's, another donor's or another tax year's gift", async () => {
    await tx(async () => {
      const c = await charity(), c2 = await charity(), d = await donor(), d2 = await donor();
      const mine = await receipt(c, d, 50_000);
      for (const g of [await gift(c2, d, 50_000), await gift(c, d2, 50_000)]) {
        await refused("insert into public.s18a_receipt_donations (receipt_id, donation_id) values ($1, $2)", [mine, g], /same charity, donor and tax year/);
      }
      const lastYear = await receipt(c, d, 50_000, 2026);
      await refused("insert into public.s18a_receipt_donations (receipt_id, donation_id) values ($1, $2)", [lastYear, await gift(c, d, 50_000)], /same charity, donor and tax year/);
    });
  });

  it("refuses a gift already on another issued receipt, but allows it again once that one is withdrawn", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      const g = await gift(c, d, 50_000);
      const first = (await run(issueSql, [c, d, [g]])).rows[0].receipt_id as string;
      await finish();
      // A second issued receipt for the same donor and year (under another name on the receipt).
      const { id: second } = await one(
        `insert into public.s18a_receipts (charity_id, receipt_number, donor_id, tax_year, amount_cents, details, donor_identity)
         values ($1, 999, $2, 2027, 50000, '{}'::jsonb, 'other') returning id`,
        [c, d],
      );
      await refused("insert into public.s18a_receipt_donations (receipt_id, donation_id) values ($1, $2)", [second, g], /already on another s18A receipt/);
      await run("update public.s18a_receipts set status = 'void', voided_at = now(), void_reason = 'test' where id = $1", [first]);
      await link(second, g);
      await finish();
    });
  });

  it("refuses a receipt whose amount doesn't match its gifts, at the end of the step", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      const g = await gift(c, d, 50_000);
      const r = await receipt(c, d, 60_000);
      await link(r, g);
      await refused("set constraints all immediate", [], /does not match its donations/);
    });
  });

  it("refuses a receipt with no gifts on it", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      await receipt(c, d, 60_000);
      await refused("set constraints all immediate", [], /does not match its donations/);
    });
  });
});

describe("refund records (data audit 10/12/2026)", () => {
  it("a refunded or charged-back gift must say when", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      const g = await gift(c, d, 50_000);
      await refused("update public.donations set status = 'refunded' where id = $1", [g], /must say when it was refunded/);
      await refused("update public.donations set status = 'charged_back' where id = $1", [g], /must say when it was charged back/);
      await run("update public.donations set status = 'refunded', refunded_at = now() where id = $1", [g]);
    });
  });

  it("the part-refunded total changes only through record_partial_refund", async () => {
    await tx(async () => {
      const c = await charity(), d = await donor();
      const g = await gift(c, d, 50_000);
      await refused("update public.donations set refunded_cents = 1000 where id = $1", [g], /only be recorded with record_partial_refund/);
      expect((await one("select public.record_partial_refund($1, 1000::bigint, 'admin:t', null, 'allow') as o", [g])).o).toBe("done");
      expect(Number((await one("select refunded_cents from public.donations where id = $1", [g])).refunded_cents)).toBe(1000);
      // The door closes again straight after.
      await refused("update public.donations set refunded_cents = 0 where id = $1", [g], /only be recorded with record_partial_refund/);
    });
  });
});

describe("the nightly check for receipts that no longer match their gifts", () => {
  const outOfStep = async () => Number((await one("select public.receipts_out_of_step() as n")).n);

  it("finds a receipt left live an hour after its gift was refunded, and not one refunded a minute ago", async () => {
    await tx(async () => {
      const before = await outOfStep();
      const c = await charity(), d = await donor();
      const g = await gift(c, d, 50_000);
      const r = (await run(issueSql, [c, d, [g]])).rows[0].receipt_id as string;
      await finish();
      // Issued two hours ago (the immutable-receipt guard is a trigger, so the fixture moves it as the table owner).
      await run("alter table public.s18a_receipts disable trigger s18a_receipts_immutable");
      await run("update public.s18a_receipts set issued_at = now() - interval '2 hours' where id = $1", [r]);
      await run("alter table public.s18a_receipts enable trigger s18a_receipts_immutable");
      await run("update public.donations set status = 'refunded', refunded_at = now() - interval '1 minute' where id = $1", [g]);
      expect(await outOfStep()).toBe(before);
      await run("savepoint later");
      await run("update public.donations set refunded_at = now() - interval '90 minutes' where id = $1", [g]);
      expect(await outOfStep()).toBe(before + 1);
      await run("rollback to savepoint later");
    });
  });

  it("is said in plain words in the daily email, and only when there is one", () => {
    const c = { incomplete: false, cardUpdatesFinished: 0, pending: { checked: 0, paid: 0, failed: 0, still: 0, errors: 0 }, stuckPending: 0, confirmations: { resent: 0, failedAgain: 0 }, unhandledEvents: 0, held: {} } as DailyChecks;
    const jobs = {} as Parameters<typeof dailyDigest>[1];
    expect(dailyDigest({ ...c, receiptsOutOfStep: 0 }, jobs).join(" ")).not.toMatch(/still show/);
    expect(dailyDigest({ ...c, receiptsOutOfStep: 2 }, jobs)).toContainEqual(
      "2 issued s18A receipts still show a gift that was refunded or charged back since. Nothing was changed. Withdraw them in Admin, s18A receipts, then issue the corrected receipts there.",
    );
  });

  it("browsers can't run it", async () => {
    for (const role of ["anon", "authenticated"]) {
      expect((await one("select has_function_privilege($1, 'public.receipts_out_of_step()', 'execute') as x", [role])).x).toBe(false);
    }
  });
});
