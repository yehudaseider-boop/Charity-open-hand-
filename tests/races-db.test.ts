/**
 * Everything at once (load test week, 10/12/2026): the real webhook route and the real payment code against the real
 * local database, with many copies of the same payment message arriving at the same moment, the way a payment
 * provider retries and a busy campaign day can send them. Only email, the audit log and alerts are stand-ins (counted).
 * The checks: a gift is marked paid once and its donor gets one confirmation; partial refunds that arrive together
 * add up exactly and never refund more than was given; the same refund sent many times counts once.
 * Needs the local Supabase, seeded, and its settings in .env.local (as the checks on GitHub write them). Everything
 * added is removed afterwards.
 */
import { readFileSync } from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";

vi.mock("server-only", () => ({}));
const sent: { to: string; subject: string }[] = [];
vi.mock("@/lib/email", async (original) => ({
  ...(await original<typeof import("@/lib/email")>()),
  getEmailTransport: () => ({ name: "counted", send: async (m: { to: string; subject: string }) => (sent.push({ to: m.to, subject: m.subject }), "sent" as const) }),
}));
// The audit log can't be deleted from: counted here instead.
const audits: { action: string; entityId?: string | null }[] = [];
vi.mock("@/lib/audit", () => ({ logAudit: async (e: { action: string; entityId?: string | null }) => void audits.push(e) }));
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async () => "sent" }));

// The server's settings for the local database, as the site reads them.
try {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const at = line.indexOf("=");
    if (at > 0 && /^(NEXT_PUBLIC_SUPABASE_URL|SUPABASE_SECRET_KEY)$/.test(line.slice(0, at)) && !process.env[line.slice(0, at)]) process.env[line.slice(0, at)] = line.slice(at + 1).trim();
  }
} catch {
  // No .env.local: the settings must already be in the environment.
}
if (!/127\.0\.0\.1|localhost/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")) throw new Error("This test runs against the local database only.");
// Its own connection too: this test sets the database's guards aside to clean up (review 10/12/2026).
if (process.env.TEST_DATABASE_URL && !/@(127\.0\.0\.1|localhost)[:/]/.test(process.env.TEST_DATABASE_URL)) throw new Error("This test runs against the local database only.");
process.env.PAYMENT_GATEWAY = "test";
process.env.TEST_GATEWAY_SECRET = "race-test-secret";

const { POST } = await import("@/app/api/webhooks/[gateway]/route");

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
const EMAIL = `race-${Date.now()}@example.invalid`;
let charity: string, donor: string;
const gifts: string[] = [];
const monthlies: string[] = [];

/** A gift as checkout leaves it: R500 to the charity, nothing else on top. */
async function gift(status: "pending" | "paid"): Promise<{ id: string; ref: string }> {
  const ref = randomUUID();
  const id = (
    await run(
      `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, contribution_cents,
         total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year)
       values ($1, $2, 50000, 0, 0, 0, 50000, 'test', $3, $4::text::public.donation_status, case when $4::text = 'paid' then now() end, case when $4::text = 'paid' then 2027 end) returning id`,
      [donor, charity, ref, status],
    )
  ).rows[0].id as string;
  gifts.push(id);
  // The donor's details as checkout keeps them: the confirmation goes to this address.
  await run("insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name) values ($1, 'individual', $2, 'Race', 'Test')", [id, EMAIL]);
  return { id, ref };
}

/** One signed message from the test payment provider, delivered to the real route. */
function deliver(body: Record<string, unknown>) {
  const raw = JSON.stringify(body);
  const signature = createHmac("sha256", process.env.TEST_GATEWAY_SECRET!).update(raw).digest("hex");
  const request = new Request("http://127.0.0.1/api/webhooks/test", { method: "POST", headers: { "content-type": "application/json", "x-test-signature": signature }, body: raw });
  return POST(request as never, { params: Promise.resolve({ gateway: "test" }) } as never);
}
const row = async (id: string) => (await run("select status, refunded_cents::int as refunded_cents from public.donations where id = $1", [id])).rows[0] as { status: string; refunded_cents: number };
const confirmations = () => sent.filter((m) => m.to === EMAIL);

beforeAll(async () => {
  await client.connect();
  charity = (await run("select id from public.charities where slug = $1", ["northcliff-meals-fund"])).rows[0].id;
  donor = (await run("insert into public.donors (email, donor_type, first_name, last_name, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', 'Race', 'Test', now(), now()) returning id", [EMAIL])).rows[0].id;
});

afterAll(async () => {
  // Test rows only. The database's own guards (paid gifts, refunds) are set aside for this cleanup, on the local copy.
  // That also stops "on delete cascade", so every row that points at a test gift, monthly donation or donor is
  // deleted by hand first (review 10/12/2026: rows holding the test email were being left behind).
  const linked = async (table: string, ids: string[]) => {
    if (!ids.length) return;
    const refs = (
      await run(
        `select c.conrelid::regclass::text as t, a.attname as col from pg_constraint c
           join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
         where c.contype = 'f' and c.confrelid = $1::regclass and c.conrelid <> $1::regclass`,
        [table],
      )
    ).rows as { t: string; col: string }[];
    for (const { t, col } of refs) if (!/^public\.(donations|recurring_donations)$/.test(t)) await run(`delete from ${t} where "${col.replace(/"/g, '""')}" = any($1)`, [ids]);
  };
  await run("set session_replication_role = replica");
  try {
    if (monthlies.length) {
      // Every gift the monthly runs made for these monthly donations is test data too.
      gifts.push(...(await run("select id from public.donations where recurring_id = any($1)", [monthlies])).rows.map((r) => r.id as string));
    }
    if (gifts.length) {
      const refs = (await run("select gateway_ref from public.donations where id = any($1)", [gifts])).rows.map((r) => r.gateway_ref as string);
      await run("delete from public.gateway_events where gateway = 'test' and payload->>'reference' = any($1)", [refs]);
      await run("delete from public.email_retries where ref_id = any($1)", [gifts]).catch(() => undefined);
      await run("delete from public.donation_refunds where donation_id = any($1)", [gifts]);
      await run("update public.recurring_donations set first_donation_id = null where id = any($1)", [monthlies]);
      await linked("public.donations", gifts);
      await run("delete from public.donations where id = any($1)", [gifts]);
    }
    await linked("public.recurring_donations", monthlies);
    if (monthlies.length) await run("delete from public.recurring_donations where id = any($1)", [monthlies]);
    if (donor) {
      await linked("public.donors", [donor]);
      await run("delete from public.donors where id = $1", [donor]);
    }
  } finally {
    await run("set session_replication_role = origin");
    await client.end();
  }
});

describe("payment messages arriving all at once", () => {
  it("20 copies of the same 'payment succeeded' at once: paid once, one confirmation, one stored message", async () => {
    const g = await gift("pending");
    const event = { id: randomUUID(), outcome: "success", reference: g.ref, amount: 50000 };
    const answers = await Promise.all(Array.from({ length: 20 }, () => deliver(event)));
    // Every copy is answered; any that found the first one still working may ask to be sent again (never a 4xx).
    for (const a of answers) expect([200, 500, 503]).toContain(a.status);
    expect(answers.some((a) => a.status === 200)).toBe(true);
    expect((await row(g.id)).status).toBe("paid");
    expect(confirmations()).toHaveLength(1);
    const stored = (await run("select count(*)::int as n, count(processed_at)::int as done from public.gateway_events where gateway = 'test' and event_id = $1", [event.id])).rows[0];
    expect(stored).toEqual({ n: 1, done: 1 });
    // The confirmation is no longer owed: the daily job will not send a second one.
    const owed = await run("select count(*)::int as n from public.email_retries where kind = 'donation_confirmation' and ref_id = $1 and status = 'waiting'", [g.id]).catch(() => ({ rows: [{ n: 0 }] }));
    expect(owed.rows[0].n).toBe(0);
  });

  it("10 different 'payment succeeded' messages for one gift at once: still one confirmation", async () => {
    sent.length = 0;
    const g = await gift("pending");
    await Promise.all(Array.from({ length: 10 }, () => deliver({ id: randomUUID(), outcome: "success", reference: g.ref, amount: 50000 })));
    expect((await row(g.id)).status).toBe("paid");
    expect(confirmations()).toHaveLength(1);
  });

  it("five R100 refunds on a R500 gift at once add up to exactly R500, and a sixth is refused", async () => {
    const g = await gift("paid");
    const answers = await Promise.all(Array.from({ length: 5 }, () => deliver({ id: randomUUID(), outcome: "refunded", reference: g.ref, amount: 10000 })));
    for (const a of answers) expect(a.status).toBe(200);
    const after = await row(g.id);
    expect(after.refunded_cents).toBeLessThanOrEqual(50000);
    // Each R100 is its own recorded refund, whatever the gift's status ends as: five of them, R500 in total.
    const recorded = (await run("select count(*)::int as n, coalesce(sum(amount_cents), 0)::int as total from public.donation_refunds where donation_id = $1", [g.id])).rows[0];
    expect(recorded).toEqual({ n: 5, total: 50000 });
    expect(after.refunded_cents).toBe(50000);
    await deliver({ id: randomUUID(), outcome: "refunded", reference: g.ref, amount: 10000 });
    const later = await row(g.id);
    expect(later.refunded_cents).toBeLessThanOrEqual(50000);
    expect(later.status).toBe(after.status);
  });

  it("the same R100 refund sent 10 times at once counts once", async () => {
    const g = await gift("paid");
    const event = { id: randomUUID(), outcome: "refunded", reference: g.ref, amount: 10000 };
    await Promise.all(Array.from({ length: 10 }, () => deliver(event)));
    expect((await row(g.id)).refunded_cents).toBe(10000);
    const recorded = (await run("select count(*)::int as n from public.donation_refunds where donation_id = $1", [g.id])).rows[0].n;
    expect(recorded).toBe(1);
  });
});

describe("the monthly collection run twice at the same moment", () => {
  it("three runs at once charge a monthly donor once, with one gift and one email", async () => {
    const { encrypt } = await import("@/lib/crypto");
    const { runMonthlyGiving } = await import("@/lib/donations/monthly-store");
    const { periodOf, addMonths, chargeDayOf, chargeTime } = await import("@/lib/donations/schedule");
    // Monthly gifts are collected from 08:00 Johannesburg on the charge day; before that the job rightly waits,
    // so a run early in the morning acts as if it were an hour after collection time (same day, same month).
    const real = new Date();
    const due = chargeTime(periodOf(real), chargeDayOf(real));
    const now = due.getTime() > real.getTime() ? new Date(due.getTime() + 60 * 60_000) : real;
    const first = await gift("paid");
    const r = (
      await run(
        `insert into public.recurring_donations (donor_id, charity_id, amount_cents, contribution_cents, covers_card_charge, status, gateway, charge_day,
           next_charge_at, last_paid_period, authorization_encrypted, card_last4, first_donation_id)
         values ($1, $2, 25000, 0, false, 'active', 'test', $3, $4, $5, $6, '4081', $7) returning id`,
        [donor, charity, chargeDayOf(now), new Date(now.getTime() - 60 * 60_000).toISOString(), addMonths(periodOf(now), -1), encrypt("AUTH_race_test"), first.id],
      )
    ).rows[0].id as string;
    monthlies.push(r);
    sent.length = 0;
    // Only this monthly donation is due, so the runs' counts are about it alone (and nothing else gets charged).
    const othersDue = (await run("select count(*)::int as n from public.recurring_donations where status = 'active' and next_charge_at <= now() and id <> $1", [r])).rows[0].n;
    expect(othersDue).toBe(0);

    const runs = await Promise.all([runMonthlyGiving(now), runMonthlyGiving(now), runMonthlyGiving(now)]);
    // One run collects it; the others see it is taken and step aside, with nothing reported as an error.
    expect(runs.map((s) => s.paid).sort()).toEqual([0, 0, 1]);
    expect(runs.flatMap((s) => s.errors)).toEqual([]);

    const made = (await run("select id, status, gateway_ref from public.donations where recurring_id = $1 and id <> $2", [r, first.id])).rows;
    expect(made).toHaveLength(1);
    expect(made[0].status).toBe("paid");
    // The test payment provider records every charge it takes: exactly one.
    const charges = (await run("select count(*)::int as n from public.gateway_events where gateway = 'test' and payload->>'reference' = $1", [made[0].gateway_ref])).rows[0].n;
    expect(charges).toBe(1);
    expect((await run("select last_paid_period from public.recurring_donations where id = $1", [r])).rows[0].last_paid_period).toBe(periodOf(now));
    expect(confirmations()).toHaveLength(1);
  });
});
