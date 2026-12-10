/**
 * The Overview's "where gifts came from" counted in the database (charity_gift_sources, 10/12/2026), against the real
 * schema: the same split the page worked out from one row per gift, for the person asking only. Builds its own
 * fixtures in a transaction that is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { leftCents } from "@/lib/donations/what-is-left";
import { giftSourceCounts, giftSourcesFromDatabase } from "@/lib/charity/overview";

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

const FROM = "2026-03-01T00:00:00+02:00";
const TO = "2027-03-01T00:00:00+02:00";

async function fromDatabase(c: string) {
  const r = await one("select public.charity_gift_sources($1, $2, $3) as s", [c, FROM, TO]);
  return giftSourceCounts(giftSourcesFromDatabase(r.s));
}

/** What the page used to work out: one row per paid gift of the period with something left. */
async function fromRows(c: string) {
  const rows = (await run(
    `select came_from, amount_cents, refunded_cents from public.charity_donations where charity_id = $1 and status = 'paid' and paid_at >= $2 and paid_at < $3`,
    [c, FROM, TO],
  )).rows;
  return giftSourceCounts(rows.filter((r) => leftCents(r) > 0).map((r) => ({ came_from: r.came_from })));
}

describe("charity_gift_sources", () => {
  it("gives the page's split of where gifts came from", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const other = await charity();
      const d1 = await donor(), d2 = await donor();
      await gift(c, d1, 50_000, "2026-07-02T10:00:00+02:00", { cameFrom: "website" });
      await gift(c, d1, 20_000, "2026-07-03T10:00:00+02:00", { cameFrom: "website", refunded: 5_000 }); // part refunded: still a gift
      await gift(c, d2, 10_000, "2026-07-04T10:00:00+02:00", { cameFrom: "app" });
      await gift(c, d2, 10_000, "2026-07-05T10:00:00+02:00", { cameFrom: "app", refunded: 10_000 }); // refunded in full in parts: not a gift
      await gift(c, d2, 30_000, "2026-07-06T10:00:00+02:00", { status: "refunded", cameFrom: "qr" }); // not a gift
      await gift(c, d2, 30_000, "2026-07-06T10:00:00+02:00", { status: "charged_back", cameFrom: "qr" }); // not a gift
      await gift(c, d2, 7_000, "2026-07-07T10:00:00+02:00", { status: "pending", cameFrom: "qr" }); // not paid
      await gift(c, d1, 15_000, "2026-02-28T23:59:00+02:00", { cameFrom: "whatsapp" }); // the day before the period
      await gift(c, d1, 15_000, "2027-03-01T00:00:00+02:00", { cameFrom: "whatsapp" }); // the period's end is not in it
      await gift(c, d1, 15_000, "2026-03-01T00:00:00+02:00", { cameFrom: "share_link" }); // the period's first moment is
      await gift(c, d1, 9_000, "2026-08-01T10:00:00+02:00"); // no source recorded
      await gift(other, d1, 999_000, "2026-07-02T10:00:00+02:00", { cameFrom: "qr" }); // another charity's gift

      await asUser(a);
      const got = await fromDatabase(c);
      expect(got).toEqual(await fromRows(c));
      // Spelled out once, so a rule both sides share can't drift unnoticed.
      expect(Object.fromEntries(got.map((s) => [s.key, s.count]))).toEqual({ website: 2, app: 1, unknown: 1, share_link: 1 });
      expect(got.reduce((t, s) => t + s.percent, 0)).toBe(100);
    });
  });

  it("keeps the website's argument names and runs as the person asking", async () => {
    // The website calls it by name (loadGiftSources); a renamed argument would quietly send the page back to the slow read.
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      await asUser(a);
      const r = await one("select public.charity_gift_sources(p_charity_id => $1, p_from => $2, p_to => $3) as s", [c, FROM, TO]);
      expect(r.s).toEqual([]);
    });
    const f = await one("select prosecdef from pg_proc where oid = 'public.charity_gift_sources(uuid, timestamptz, timestamptz)'::regprocedure");
    expect(f.prosecdef).toBe(false);
  });

  it("gives nothing for a charity with no gifts", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      await asUser(a);
      expect(await fromDatabase(c)).toEqual([]);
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
      await gift(c, d, 25_000, "2026-07-02T10:00:00+02:00", { cameFrom: "app" });
      await run("update public.profiles set role = 'platform_admin' where id = $1", [admin]);

      await asUser(admin);
      expect(Object.fromEntries((await fromDatabase(c)).map((s) => [s.key, s.count]))).toEqual({ app: 1 });
      await run("reset role");
      await asUser(a, "aal1"); // on the team, but without the second step
      expect(await fromDatabase(c)).toEqual([]);
      await run("reset role");
      await asUser(otherOwner); // owner of a different charity
      expect(await fromDatabase(c)).toEqual([]);
      await run("reset role");
      await run("set local role anon");
      await expect(fromDatabase(c)).rejects.toThrow(/permission denied/);
    });
  });
});
