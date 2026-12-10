/**
 * The Overview's donor figures worked out in the database (charity_donor_summary, 10/12/2026), against the real schema:
 * the same counts, groups, top donors and recent donors the page worked out from the whole donor list, for the same
 * person, with the same contact rules. Builds its own fixtures in a transaction that is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { donorSummaryArgs, donorSummaryFromDatabase, summariseDonors } from "@/lib/charity/donor-summary";
import type { DonorRow } from "@/lib/charity/dashboard-queries";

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
async function charity(adminUser?: string, role = 'owner') {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/TEST', now()) returning id`,
    [`dt-${stamp()}`, `D${String(Date.now()).slice(-6)}${seq}`],
  );
  if (adminUser) await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, $3)", [id, adminUser, role]);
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

const NOW = new Date("2026-07-15T10:00:00+02:00");
const DAY = 86_400_000;
const ago = (days: number, extraMs = 0) => new Date(NOW.getTime() - days * DAY - extraMs).toISOString();
const SINCE = new Date(NOW.getTime() - 7 * DAY);

async function fromDatabase(c: string, lapsedDays = 180) {
  const a = donorSummaryArgs(c, NOW, lapsedDays, SINCE);
  const r = await one(
    "select public.charity_donor_summary(p_charity_id => $1, p_now => $2, p_lapsed_days => $3, p_new_days => $4, p_recent_since => $5, p_top => $6) as s",
    [a.p_charity_id, a.p_now, a.p_lapsed_days, a.p_new_days, a.p_recent_since, a.p_top],
  );
  return donorSummaryFromDatabase(r.s);
}

/** What the page worked out before: the whole list (as loadDonors reads it), then the same rules on the website. */
async function fromList(c: string, lapsedDays = 180) {
  const r = await one("select public.charity_donor_list_all($1) as l", [c]);
  // tax_year_cents is the list's own extra (empty unless a tax year is asked for); the Overview never used it.
  const rows = (r.l as DonorRow[]).map(({ tax_year_cents: _unused, ...d }) => ({ ...d, donation_count: Number(d.donation_count), total_cents: Number(d.total_cents) }));
  return summariseDonors(rows, NOW, lapsedDays, SINCE);
}

/** Donors with gifts at the given moments (amounts in cents). */
async function donorWith(c: string, gifts: [number, string][]) {
  const d = await donor();
  for (const [cents, at] of gifts) await gift(c, d, cents, at);
  return d;
}

describe("charity_donor_summary", () => {
  it("gives the figures the page worked out from the whole list", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const other = await charity();
      await donorWith(c, [[10_000, ago(3)]]); // new, recent
      await donorWith(c, [[20_000, ago(7)]]); // new, first gift exactly at the "recent" edge: still recent
      await donorWith(c, [[5_000, ago(30)]]); // first gift exactly 30 days ago: still new
      await donorWith(c, [[5_000, ago(30, 1_000)]]); // a second past 30 days: gave once
      await donorWith(c, [[5_000, ago(100)], [5_000, ago(40)]]); // coming back
      await donorWith(c, [[30_000, ago(180)]]); // exactly 180 days: not yet lapsed
      await donorWith(c, [[30_000, ago(180, 1_000)]]); // a second past 180 days: lapsed
      await donorWith(c, [[40_000, ago(400)], [10_000, ago(300)]]); // lapsed, gave twice
      // Two donors tied on total, gifts and latest gift: the donor id decides, as on the list.
      await donorWith(c, [[25_000, ago(50)]]);
      await donorWith(c, [[25_000, ago(50)]]);
      await gift(c, await donor(), 99_000, ago(2), { status: "refunded" }); // not a paying donor
      await gift(other, await donor(), 999_000, ago(2)); // another charity's donor

      await asUser(a);
      const got = await fromDatabase(c);
      expect(got).toEqual(await fromList(c));
      // Spelled out once, so a rule both sides share can't drift unnoticed.
      expect(got.donorCount).toBe(10);
      expect(got.giftCount).toBe(12);
      expect(got.groups).toEqual({ new: 3, repeat: 1, once: 4, lapsed: 2 });
      expect(got.top.map((d) => d.total_cents)).toEqual([50_000, 30_000, 30_000, 25_000, 25_000]);
      expect(got.recent).toHaveLength(2);
      // Another lapsed period moves donors between groups the same way on both sides.
      expect(await fromDatabase(c, 90)).toEqual(await fromList(c, 90));
    });
  });

  it("hides emails and phone numbers from a role that may not see them, as the list does", async () => {
    await tx(async () => {
      const owner = await user();
      const c = await charity(owner);
      const viewer = await user();
      await run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, 'viewer')", [c, viewer]);
      await donorWith(c, [[10_000, ago(2)]]);

      await asUser(owner);
      expect((await fromDatabase(c)).recent[0].email).toMatch(/@x\.test$/);
      await run("reset role");
      await asUser(viewer);
      const seen = await fromDatabase(c);
      expect(seen).toEqual(await fromList(c));
      expect(seen.donorCount).toBe(1);
      expect(seen.recent[0].email).toBeNull();
      expect(seen.recent[0].phone).toBeNull();
      expect(seen.top[0].email).toBeNull();
    });
  });

  it("gives nothing for a charity with no donors", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      await asUser(a);
      expect(await fromDatabase(c)).toEqual({ donorCount: 0, giftCount: 0, groups: { new: 0, repeat: 0, once: 0, lapsed: 0 }, top: [], recent: [] });
    });
  });

  it("sees only what the person asking may see", async () => {
    await tx(async () => {
      const a = await user();
      const c = await charity(a);
      const otherOwner = await user();
      await charity(otherOwner);
      const admin = await user();
      await donorWith(c, [[25_000, ago(2)]]);
      await run("update public.profiles set role = 'platform_admin' where id = $1", [admin]);

      await asUser(admin);
      expect((await fromDatabase(c)).donorCount).toBe(1);
      await run("reset role");
      // A refusal ends the statement, so each one runs inside its own savepoint (the list refuses the same way).
      const refused = async (who: string, aal: string, why: RegExp) => {
        await run("savepoint s");
        await asUser(who, aal);
        await expect(fromDatabase(c)).rejects.toThrow(why);
        await run("rollback to savepoint s");
        await run("reset role");
      };
      await refused(a, "aal1", /Not allowed/); // on the team, but without the second step
      await refused(otherOwner, "aal2", /Not allowed/); // owner of a different charity
      await run("set local role anon");
      await expect(fromDatabase(c)).rejects.toThrow(/permission denied/);
    });
  });

  it("runs as the person asking", async () => {
    const f = await one("select prosecdef from pg_proc where oid = 'public.charity_donor_summary(uuid, timestamptz, integer, integer, timestamptz, integer)'::regprocedure");
    expect(f.prosecdef).toBe(false);
  });
});
