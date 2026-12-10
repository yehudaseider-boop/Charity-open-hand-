/**
 * The Donations page's totals added up in the database (charity_donation_totals, 10/12/2026), against the real
 * schema: for each filter, the same five figures the page added up from the rows charity_donations gave the same person.
 * It runs as the person asking, so it sees only what they may see. Builds its own fixtures in a transaction that is
 * rolled back.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { countsAsGift, leftCents, partRefundedCents, refundedInParts } from "@/lib/donations/what-is-left";
import { donationTotalsArgs, parseDonationFilters } from "@/lib/charity/donation-filters";
import { totalsFromDatabase, type Totals } from "@/lib/charity/donation-totals";

vi.mock("server-only", () => ({}));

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
  const { id } = await one("insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id", [`dt${stamp()}@x.test`]);
  return id as string;
}
async function charity(adminUser?: string) {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/TEST', now()) returning id`,
    [`dt-${stamp()}`, `D${String(Date.now()).slice(-6)}${seq}`],
  );
  if (adminUser) await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'owner')", [id, adminUser]);
  return id as string;
}
async function campaign(c: string) {
  const { id } = await one(
    `insert into public.campaigns (charity_id, slug, title, target_cents, status) values ($1, $2, 'Winter', 100000, 'active') returning id`,
    [c, `w-${stamp()}`],
  );
  return id as string;
}
async function donor() {
  const { id } = await one(
    `insert into public.donors (email, donor_type, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', now(), now()) returning id`,
    [`dtd${stamp()}@x.test`],
  );
  return id as string;
}
type GiftOpts = { status?: string; refunded?: number; campaignId?: string; cameFrom?: string | null; first?: string; last?: string; org?: string | null };
async function gift(c: string, d: string, amount: number, paidAt: string, o: GiftOpts = {}) {
  const status = o.status ?? "paid";
  const { id } = await one(
    `insert into public.donations (donor_id, charity_id, amount_cents, refunded_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year, campaign_id, came_from,
       refunded_at, charged_back_at)
     values ($1, $2, $3::bigint, $4::bigint, 0, 0, $3::bigint, 'test', gen_random_uuid()::text, $5, $6, 2027, $7, $8, $9, $10) returning id`,
    [d, c, amount, o.refunded ?? 0, status, status === "pending" || status === "failed" ? null : paidAt, o.campaignId ?? null, o.cameFrom ?? null,
      status === "refunded" ? paidAt : null, status === "charged_back" ? paidAt : null],
  );
  await run(
    `insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name, organisation_name, phone) values ($1, $2, $3, $4, $5, $6, '0821234567')`,
    [id, o.org ? "company" : "individual", `g${seq}@x.test`, o.first ?? "Thandi", o.last ?? "Mokoena", o.org ?? null],
  );
  return id as string;
}
const asUser = async (id: string, aal = "aal2") => {
  await run("set local role authenticated");
  await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id, role: "authenticated", aal, amr: [{ method: "otp" }] })]);
};

type Params = Record<string, string>;
const NOW = new Date("2026-07-15T10:00:00+02:00");

/** What the database answers for these page filters. */
async function fromDatabase(c: string, params: Params): Promise<Totals> {
  const a = donationTotalsArgs(c, parseDonationFilters(params, NOW));
  const r = await one("select public.charity_donation_totals($1, $2, $3, $4, $5, $6, $7) as t", [a.p_charity_id, a.p_status, a.p_from, a.p_before, a.p_campaign, a.p_source, a.p_search]);
  return totalsFromDatabase(r.t);
}

/** What the page used to add up: the rows charity_donations gives this person for these filters, with the page's rules. */
async function addedUp(c: string, params: Params): Promise<Totals> {
  const a = donationTotalsArgs(c, parseDonationFilters(params, NOW));
  const like = a.p_search ? `%${a.p_search.replace(/[\\%_]/g, (x) => `\\${x}`)}%` : null;
  const rows = (await run(
    `select donor_id, status::text as status, amount_cents, refunded_cents from public.charity_donations
     where charity_id = $1 and ($2::text is null or status::text = $2) and ($3::timestamptz is null or paid_at >= $3) and ($4::timestamptz is null or paid_at < $4)
       and ($5::text is null or ($5 = 'none' and campaign_id is null) or campaign_id::text = $5)
       and ($6::text is null or ($6 = 'unknown' and came_from is null) or came_from = $6)
       and ($7::text is null or first_name ilike $7 or last_name ilike $7 or organisation_name ilike $7 or email::text ilike $7)`,
    [c, a.p_status, a.p_from, a.p_before, a.p_campaign, a.p_source, like],
  )).rows;
  const t: Totals = { paidCents: 0, paidCount: 0, reversedCents: 0, reversedCount: 0, donorCount: 0 };
  const donors = new Set<string>();
  for (const r of rows) {
    if (countsAsGift(r)) {
      t.paidCents += leftCents(r);
      t.paidCount++;
      donors.add(r.donor_id);
      t.reversedCents += partRefundedCents(r);
    } else if (refundedInParts(r)) {
      t.reversedCents += partRefundedCents(r);
      t.reversedCount++;
    } else if (r.status === "refunded" || r.status === "charged_back") {
      t.reversedCents += Number(r.amount_cents);
      t.reversedCount++;
    }
  }
  t.donorCount = donors.size;
  return t;
}

describe("charity_donation_totals", () => {
  it("gives the page's totals for every filter", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const other = await charity();
      const w = await campaign(c);
      const d1 = await donor(), d2 = await donor(), d3 = await donor();
      await gift(c, d1, 50_000, "2026-07-02T10:00:00+02:00", { cameFrom: "website", campaignId: w }); // this month
      await gift(c, d1, 20_000, "2026-06-30T23:30:00+02:00", { cameFrom: "app", refunded: 5_000 }); // last month, last half-hour
      await gift(c, d2, 10_000, "2026-07-01T00:10:00+02:00", { refunded: 10_000 }); // refunded in full in parts
      await gift(c, d2, 30_000, "2026-05-10T10:00:00+02:00", { status: "refunded", cameFrom: "qr" });
      await gift(c, d3, 40_000, "2026-07-05T10:00:00+02:00", { status: "charged_back", campaignId: w });
      await gift(c, d3, 15_000, "2026-03-03T10:00:00+02:00", { org: "Ubuntu_Trust 100% Ltd", first: "Sipho", last: "Dlamini" }); // last tax year
      await gift(c, d3, 7_000, "2026-07-06T10:00:00+02:00", { status: "pending" }); // never shown: not paid
      await gift(c, d3, 9_000, "2026-07-07T10:00:00+02:00", { status: "failed" });
      await gift(other, d1, 999_000, "2026-07-02T10:00:00+02:00", { cameFrom: "website" }); // another charity's gift

      await asUser(a);
      const cases: Params[] = [
        {},
        { status: "paid" },
        { status: "refunded" },
        { status: "charged_back" },
        { period: "this-month" },
        { period: "last-month" },
        { period: "this-tax-year" },
        { period: "last-tax-year" },
        { period: "custom", from: "01/07/2026", to: "01/07/2026" },
        { campaign: w },
        { campaign: w.toUpperCase() },
        { campaign: "none" },
        { source: "website" },
        { source: "unknown" },
        { q: "thandi" },
        { q: "MOKO" },
        { q: "ubuntu_trust" },
        { q: "100%" },
        { q: "u_untu" }, // "_" is a plain character, not any one character
        { q: "%" },
        { q: "nobody" },
        { q: "g1" }, // the email is shown to an owner
        { status: "paid", period: "this-tax-year", source: "app" },
      ];
      for (const p of cases) expect(await fromDatabase(c, p), JSON.stringify(p)).toEqual(await addedUp(c, p));

      // Spelled out once, so a rule both sides share can't drift unnoticed.
      expect(await fromDatabase(c, {})).toEqual({ paidCents: 80_000, paidCount: 3, reversedCents: 85_000, reversedCount: 3, donorCount: 2 });
      expect(await fromDatabase(c, { q: "u_untu" })).toEqual({ paidCents: 0, paidCount: 0, reversedCents: 0, reversedCount: 0, donorCount: 0 });
      expect(await fromDatabase(c, { q: "ubuntu_trust" })).toMatchObject({ paidCents: 15_000, paidCount: 1 });
      expect(await fromDatabase(c, { period: "last-month" })).toEqual({ paidCents: 15_000, paidCount: 1, reversedCents: 5_000, reversedCount: 0, donorCount: 1 });
    });
  });

  it("sees only what the person asking may see", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const otherOwner = await user();
      await charity(otherOwner);
      const admin = await user();
      const d = await donor();
      await gift(c, d, 25_000, "2026-07-02T10:00:00+02:00");
      await run("update public.profiles set role = 'platform_admin' where id = $1", [admin]);
      const none = { paidCents: 0, paidCount: 0, reversedCents: 0, reversedCount: 0, donorCount: 0 };

      await asUser(admin);
      expect(await fromDatabase(c, {})).toMatchObject({ paidCents: 25_000, paidCount: 1 });
      await run("reset role");
      await asUser(a, "aal1"); // on the team, but without the second step
      expect(await fromDatabase(c, {})).toEqual(none);
      await run("reset role");
      await asUser(otherOwner); // owner of a different charity
      expect(await fromDatabase(c, {})).toEqual(none);
      await run("reset role");
      await run("set local role anon");
      await expect(fromDatabase(c, {})).rejects.toThrow(/permission denied/);
    });
  });
});
