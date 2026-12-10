/**
 * s18A receipt progress counted in the database (charity_receipt_progress, 10/12/2026), against the real schema: the
 * same figures the receipts page and Givy counted from the rows charity_donations gives the same person; closed to
 * anyone not on the charity's team. Builds its own fixtures in a transaction that is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { receiptCounts } from "@/lib/charity/insights";
import { taxYearFor } from "@/lib/dates";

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
  const { id } = await one("insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id", [`rp${stamp()}@x.test`]);
  return id as string;
}
async function charity(adminUser?: string) {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/TEST', now()) returning id`,
    [`rp-${stamp()}`, `R${String(Date.now()).slice(-6)}${seq}`],
  );
  if (adminUser) await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'owner')", [id, adminUser]);
  return id as string;
}
async function donor() {
  const { id } = await one(
    `insert into public.donors (email, donor_type, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', now(), now()) returning id`,
    [`rpd${stamp()}@x.test`],
  );
  return id as string;
}
async function gift(c: string, d: string, amount: number, paidAt: string, o: { status?: string; refunded?: number; wants18a?: boolean; noTaxYear?: boolean } = {}) {
  const { id } = await one(
    `insert into public.donations (donor_id, charity_id, amount_cents, refunded_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year, wants_18a)
     values ($1, $2, $3::bigint, $4::bigint, 400, 100, $3::bigint + 500, 'test', gen_random_uuid()::text, $5, $6, $7, $8) returning id`,
    [d, c, amount, o.refunded ?? 0, o.status ?? "paid", paidAt, o.noTaxYear ? null : taxYearFor(paidAt), o.wants18a ?? false],
  );
  await run(
    `insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name, phone) values ($1, 'individual', 'thandi@x.test', 'Thandi', 'Mokoena', '0821234567')`,
    [id],
  );
  return id as string;
}
async function issuedReceipt(c: string, d: string, donation: string) {
  // The receipt matches its gift (same tax year, what is left of the amount), as the database now requires (10/12/2026).
  const { id } = await one(
    `insert into public.s18a_receipts (charity_id, receipt_number, donor_id, tax_year, amount_cents, status, details, donor_identity)
     select $1, $2, $3, x.tax_year, x.amount_cents - x.refunded_cents, 'issued', '{"receipt_reference":"RS-1","donor":{"name":"Thandi"}}'::jsonb, x.id::text
     from public.donations x where x.id = $4 returning id`,
    [c, 900 + seq++, d, donation],
  );
  await run("insert into public.s18a_receipt_donations (receipt_id, donation_id) values ($1, $2)", [id, donation]);
}
const asUser = async (id: string) => {
  await run("set local role authenticated");
  await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id, role: "authenticated", aal: "aal2", amr: [{ method: "otp" }] })]);
};
const progress = (c: string) =>
  one("select public.charity_receipt_progress($1) as p", [c]).then((r) =>
    (r.p as Record<string, unknown>[]).map((y) => ({
      taxYear: Number(y.tax_year), donors: Number(y.donors), receipted: Number(y.receipted), waitingCents: Number(y.waiting_cents),
      gifts: Number(y.gifts), giftsOnIssued: Number(y.gifts_on_issued), cents: Number(y.cents),
    })),
  );

describe("charity_receipt_progress", () => {
  it("gives the figures the page counted from the rows it would read, for every tax year", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const other = await charity();
      const old = await donor(), part = await donor(), none = await donor(), both = await donor();
      const g1 = await gift(c, old, 50_000, "2025-06-01T10:00:00Z", { wants18a: true }); // 2026, receipted
      await issuedReceipt(c, old, g1);
      // (Another charity's receipt can't list this gift: the database refuses it, so the function's own charity filter on
      // receipts is a second guard and has no fixture here.)
      await gift(c, old, 18_000, "2026-03-01T08:00:00Z", { wants18a: true }); // 2027, waiting
      await gift(c, part, 100_000, "2026-04-20T09:00:00Z", { wants18a: true, refunded: 40_000 }); // 2027, R600 left
      await gift(c, part, 7_000, "2026-06-02T09:00:00Z", { wants18a: true, refunded: 7_000 }); // nothing left: no gift
      await gift(c, part, 25_000, "2026-05-02T09:00:00Z", { wants18a: true, status: "refunded" }); // refunded: no gift
      await gift(c, none, 30_000, "2026-05-02T09:00:00Z"); // didn't ask for a receipt
      const b1 = await gift(c, both, 20_000, "2025-07-01T09:00:00Z", { wants18a: true }); // 2026, receipted
      await issuedReceipt(c, both, b1);
      await gift(c, both, 5_000, "2025-08-01T09:00:00Z", { wants18a: true }); // 2026, waiting: the donor isn't done
      const v = await gift(c, both, 9_000, "2025-09-01T09:00:00Z", { wants18a: true }); // 2026, on a withdrawn receipt
      await issuedReceipt(c, both, v);
      await run("update public.s18a_receipts set status = 'void', voided_at = now(), void_reason = 'test' where id = (select receipt_id from public.s18a_receipt_donations where donation_id = $1)", [v]);
      await gift(other, old, 999_999, "2026-04-20T09:00:00Z", { wants18a: true }); // another charity's gift

      await asUser(a);
      const rows = (await run(
        "select id, donor_id, status::text, amount_cents, refunded_cents, tax_year, wants_18a from public.charity_donations where charity_id = $1 and status = 'paid' and wants_18a",
        [c],
      )).rows.map((g) => ({ ...g, amount_cents: Number(g.amount_cents), refunded_cents: Number(g.refunded_cents) }));
      const onIssued = new Set<string>((await run("select donation_id from public.charity_receipt_donations where charity_id = $1 and status = 'issued'", [c])).rows.map((r) => r.donation_id));
      const got = await progress(c);
      expect(got).toEqual(receiptCounts(rows, onIssued));
      expect(got).toEqual([
        { taxYear: 2027, donors: 2, receipted: 0, waitingCents: 78_000, gifts: 2, giftsOnIssued: 0, cents: 78_000 },
        { taxYear: 2026, donors: 2, receipted: 1, waitingCents: 14_000, gifts: 4, giftsOnIssued: 2, cents: 84_000 },
      ]);
    });
  });

  it("answers an empty list for a charity with no s18A gifts", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      await asUser(a);
      expect(await progress(c)).toEqual([]);
    });
  });

  it("is open to a Givezy admin with the second step; closed to a team member without it, another charity's owner, a stranger and a visitor", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const d = await donor();
      await gift(c, d, 25_000, "2026-05-01T10:00:00Z", { wants18a: true });
      const admin = await user();
      const stranger = await user();
      const otherOwner = await user();
      await charity(otherOwner); // owner of a different charity: on a team, but not this one
      await run("update public.profiles set role = 'platform_admin' where id = $1", [admin]);
      await asUser(admin);
      expect((await progress(c))[0]).toMatchObject({ taxYear: taxYearFor("2026-05-01T10:00:00Z"), donors: 1, waitingCents: 25_000 });
      await run("reset role");
      await run("set local role authenticated");
      await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: a, role: "authenticated", aal: "aal1", amr: [{ method: "otp" }] })]);
      await run("savepoint s1");
      await expect(progress(c)).rejects.toThrow(/Not allowed/);
      await run("rollback to savepoint s1");
      await run("reset role");
      await asUser(stranger);
      await run("savepoint s2");
      await expect(progress(c)).rejects.toThrow(/Not allowed/);
      await run("rollback to savepoint s2");
      await run("reset role");
      await asUser(otherOwner);
      await run("savepoint s3");
      await expect(progress(c)).rejects.toThrow(/Not allowed/);
      await run("rollback to savepoint s3");
      await run("reset role");
      await run("set local role anon");
      await expect(progress(c)).rejects.toThrow(/permission denied/);
    });
  });
});
