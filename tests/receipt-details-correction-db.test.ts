/**
 * Correcting a charity's receipt details after approval (06/12/2026), in the database: the server (service role) can
 * save the correction, the charity's own people cannot, a receipt already issued keeps the details it was issued with
 * (its snapshot, which the database refuses to change), and a receipt issued afterwards prints the corrected details.
 * Fixtures live inside a transaction that is rolled back. Run: npm test
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildReceiptDetails, type CharityRow, type DonorRow } from "@/lib/receipts/details";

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
async function refused(sql: string, args: unknown[], pattern: RegExp) {
  await run("savepoint attempt");
  await expect(run(sql, args)).rejects.toThrow(pattern);
  await run("rollback to savepoint attempt");
}

let seq = 0;
const stamp = () => `${++seq}-${Date.now()}`;
async function charity() {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at,
       npo_number, pbo_number, address_line1, suburb, city, postal_code)
     values ($1, $2, 'Meals Fund', 'Meals Fund NPC', 'approved', true, '930012345', '2026-03-09T00:00:00+02:00',
       '123-456 NPO', '930012345', '12 Mian Road', 'Sea Point', 'Cape Town', '8005') returning id`,
    [`rdc-${stamp()}`, `R${seq}${String(Date.now()).slice(-5)}`],
  );
  return id as string;
}
async function donor() {
  const { id } = await one(
    `insert into public.donors (email, donor_type, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', now(), now()) returning id`,
    [`rdc${stamp()}@x.test`],
  );
  return id as string;
}
async function donation(c: string, d: string) {
  const { id } = await one(
    `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents,
       gateway, gateway_ref, wants_18a, status, paid_at, tax_year)
     values ($1, $2, 50000, 2000, 0, 52000, 'test', gen_random_uuid()::text, true, 'paid', '2026-10-01T10:00:00Z', 2027) returning id`,
    [d, c],
  );
  return id as string;
}
const DONOR: DonorRow = {
  donor_type: "individual", first_name: "Thandi", last_name: "Mokoena", organisation_name: null, registration_number: null,
  address_line1: "1 Long Street", address_line2: null, suburb: null, city: "Cape Town", postal_code: "8001", id_number_last4: "1234", tax_reference_last4: null,
};
const CHARITY_COLUMNS = "legal_name_en, npo_number, pbo_number, s18a_reference, address_line1, address_line2, suburb, city, postal_code, quickgive_code";
/** Issue a receipt the way the yearly job does: the details are built from the charity as it is now, and kept with the receipt. */
async function issueNow(c: string, d: string) {
  const row = (await one(`select ${CHARITY_COLUMNS} from public.charities where id = $1`, [c])) as CharityRow;
  const details = buildReceiptDetails({
    charity: row, donor: DONOR, donations: [{ paidAt: "2026-10-01T10:00:00Z", amountCents: 50_000 }],
    taxYear: 2027, periodStart: "2026-03-01", periodEnd: "2027-02-28", issuedAt: new Date("2027-03-05T10:00:00Z"), keep: { contact: false, fullIdNumbers: false },
  });
  const r = await one("select * from public.issue_s18a_receipt($1, $2, 2027, $3::uuid[], 'RDC', $4::jsonb)", [c, d, [await donation(c, d)], JSON.stringify(details)]);
  return r.receipt_id as string;
}
const correction = (c: string) =>
  run("update public.charities set address_line1 = '12 Main Road', pbo_number = '930012346', legal_name_en = 'Meals Fund NPC (RF)' where id = $1", [c]);

describe("correcting an approved charity's receipt details", () => {
  it("the server (service role) can correct them; the charity's own people can't", async () => {
    await tx(async () => {
      const c = await charity();
      const { id: u } = await one("insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id", [`rdc${stamp()}@x.test`]);
      await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'owner')", [c, u]);
      await run("savepoint browser");
      await run("set local role authenticated");
      await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: u, role: "authenticated", aal: "aal2", amr: [{ method: "otp" }] })]);
      await refused("update public.charities set address_line1 = '12 Main Road' where id = $1", [c], /only be changed by a platform admin/);
      await refused("update public.charities set pbo_number = '930012346' where id = $1", [c], /only be changed by a platform admin/);
      await run("rollback to savepoint browser");

      await run("set local role service_role");
      await correction(c);
      await run("reset role");
      expect(await one("select address_line1, pbo_number, legal_name_en from public.charities where id = $1", [c])).toEqual({
        address_line1: "12 Main Road", pbo_number: "930012346", legal_name_en: "Meals Fund NPC (RF)",
      });
    });
  });

  it("leaves a receipt already issued exactly as it was; the next receipt prints the corrected details", async () => {
    await tx(async () => {
      const c = await charity(), d1 = await donor(), d2 = await donor();
      const old = await issueNow(c, d1);
      const before = (await one("select details from public.s18a_receipts where id = $1", [old])).details;
      expect(before.charity).toMatchObject({ legal_name_en: "Meals Fund NPC", pbo_number: "930012345", address: ["12 Mian Road", "Sea Point", "Cape Town", "8005"] });

      await run("set local role service_role");
      await correction(c);
      await run("reset role");

      // The issued receipt still says what it said when it went to the donor.
      expect((await one("select details from public.s18a_receipts where id = $1", [old])).details).toEqual(before);
      // And nothing can bring the new details into it: the database refuses to change an issued receipt's details.
      await refused("update public.s18a_receipts set details = jsonb_set(details, '{charity,pbo_number}', '\"930012346\"') where id = $1", [old], /immutable/);

      const fresh = await issueNow(c, d2);
      expect((await one("select details from public.s18a_receipts where id = $1", [fresh])).details.charity).toMatchObject({
        legal_name_en: "Meals Fund NPC (RF)", pbo_number: "930012346", address: ["12 Main Road", "Sea Point", "Cape Town", "8005"],
      });
    });
  });
});
