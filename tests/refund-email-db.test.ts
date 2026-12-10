/**
 * The donor is told when a gift is refunded, partly refunded or charged back (Yehuda, 10/12/2026), once, on the real
 * refund code against the real local database. Only email and the audit log are stand-ins (counted).
 * Needs the local Supabase, seeded, and its settings in .env.local. Everything added is removed afterwards.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";

vi.mock("server-only", () => ({}));
const sent: { to: string; subject: string; text: string; replyTo?: string }[] = [];
const mail = { refuseNext: 0 };
vi.mock("@/lib/email", async (original) => ({
  ...(await original<typeof import("@/lib/email")>()),
  getEmailTransport: () => ({
    name: "counted",
    send: async (m: { to: string; subject: string; text: string; replyTo?: string }) => {
      if (mail.refuseNext > 0) {
        mail.refuseNext -= 1;
        throw new Error("the email service refused it (test)");
      }
      sent.push({ to: m.to, subject: m.subject, text: m.text, replyTo: m.replyTo });
      return "sent" as const;
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async () => "sent" }));

try {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const at = line.indexOf("=");
    if (at > 0 && /^(NEXT_PUBLIC_SUPABASE_URL|SUPABASE_SECRET_KEY)$/.test(line.slice(0, at)) && !process.env[line.slice(0, at)]) process.env[line.slice(0, at)] = line.slice(at + 1).trim();
  }
} catch {
  // No .env.local: the settings must already be in the environment.
}
if (!/127\.0\.0\.1|localhost/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")) throw new Error("This test runs against the local database only.");
if (process.env.TEST_DATABASE_URL && !/@(127\.0\.0\.1|localhost)[:/]/.test(process.env.TEST_DATABASE_URL)) throw new Error("This test runs against the local database only.");
process.env.SITE_URL = "https://givezy.example";

const { reverseDonation, recordPartialRefund } = await import("@/lib/donations/reverse");
const { notifyReversal, retryReversalNotices } = await import("@/lib/donations/reversal-notice");

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
const EMAIL = `refund-${Date.now()}@example.invalid`;
let charity: string, donor: string;
const gifts: string[] = [];
const monthlies: string[] = [];
const mine = () => sent.filter((m) => m.to === EMAIL);

/** A paid R500 gift to the seed charity, optionally part of a monthly donation. */
async function paidGift(opts: { monthly?: boolean; wants18a?: boolean; cardChargeCents?: number } = {}): Promise<string> {
  let recurring: string | null = null;
  if (opts.monthly) {
    recurring = (
      await run(
        `insert into public.recurring_donations (donor_id, charity_id, amount_cents, contribution_cents, gateway, status, next_charge_at, charge_day)
         values ($1, $2, 50000, 0, 'test', 'active', now() + interval '20 days', 3) returning id`,
        [donor, charity],
      )
    ).rows[0].id as string;
    monthlies.push(recurring);
  }
  const id = (
    await run(
      `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, contribution_cents,
         total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year, recurring_id, wants_18a)
       values ($1, $2, 50000, 0, $6, 0, $7, 'test', $3, 'paid', '2026-11-03T10:00:00+02:00', 2027, $4, $5) returning id`,
      [donor, charity, randomUUID(), recurring, opts.wants18a ?? false, opts.cardChargeCents ?? 0, 50000 + (opts.cardChargeCents ?? 0)],
    )
  ).rows[0].id as string;
  gifts.push(id);
  await run("insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name) values ($1, 'individual', $2, 'Refund', 'Test')", [id, EMAIL]);
  return id;
}

beforeAll(async () => {
  await client.connect();
  charity = (await run("select id from public.charities where slug = $1", ["northcliff-meals-fund"])).rows[0].id;
  donor = (await run("insert into public.donors (email, donor_type, first_name, last_name, age_confirmed_18_at, popia_consent_at) values ($1, 'individual', 'Refund', 'Test', now(), now()) returning id", [EMAIL])).rows[0].id;
});

beforeEach(() => {
  sent.length = 0;
  mail.refuseNext = 0;
});

afterAll(async () => {
  // Test rows only; the database's guards on paid gifts and refunds are set aside for this cleanup, on the local copy.
  await run("set session_replication_role = replica");
  try {
    if (gifts.length) {
      await run("delete from public.donation_reversal_notices where donation_id = any($1)", [gifts]);
      await run("delete from public.donation_refunds where donation_id = any($1)", [gifts]);
      await run("delete from public.donation_checkout_details where donation_id = any($1)", [gifts]);
      await run("delete from public.donations where id = any($1)", [gifts]);
    }
    if (monthlies.length) await run("delete from public.recurring_donations where id = any($1)", [monthlies]);
    if (donor) await run("delete from public.donors where id = $1", [donor]);
  } finally {
    await run("set session_replication_role = origin");
    await client.end();
  }
});

describe("telling the donor about a refund or chargeback", () => {
  it("a full refund: one email, and a repeat of the same refund sends nothing more", async () => {
    const g = await paidGift({ wants18a: true });
    expect(await reverseDonation(g, "refunded", null, "test")).toBe("done");
    expect(await reverseDonation(g, "refunded", null, "test again")).toBe("already");
    expect(mine()).toHaveLength(1);
    const m = mine()[0];
    expect(m.subject).toBe("Your donation to Northcliff Meals Fund (Test) was refunded");
    expect(m.text).toContain("Dear Refund,");
    expect(m.text).toContain("Your donation of R500 to Northcliff Meals Fund (Test) on 03/11/2026 was refunded.");
    expect(m.text).toContain("no longer counts towards your giving or your s18A receipt");
    expect(m.text).toContain("https://givezy.example/account");
    const row = (await run("select status, sent_at from public.donation_reversal_notices where donation_id = $1", [g])).rows;
    expect(row).toHaveLength(1);
    expect(row[0].status).toBe("sent");
  });

  it("refunds arriving at the same moment still send one email", async () => {
    const g = await paidGift();
    await Promise.all(Array.from({ length: 5 }, () => reverseDonation(g, "refunded", null, "test")));
    expect(mine()).toHaveLength(1);
  });

  it("a chargeback on a monthly donation says the payment was reversed and the monthly donation stopped", async () => {
    const g = await paidGift({ monthly: true });
    expect(await reverseDonation(g, "charged_back", null, "test")).toBe("done");
    expect(mine()).toHaveLength(1);
    const m = mine()[0];
    expect(m.subject).toBe("Your payment to Northcliff Meals Fund (Test) was reversed");
    expect(m.text).toContain("(a chargeback)");
    expect(m.text).toContain("your monthly donation of R500 to Northcliff Meals Fund (Test) has been stopped and nothing more will be collected");
    expect(m.text).toContain("https://givezy.example/c/northcliff-meals-fund");
    expect(m.text).not.toContain("s18A");
  });

  it("a part refund says how much was refunded and how much still counts", async () => {
    const g = await paidGift({ wants18a: true });
    expect(await recordPartialRefund(g, 10_000, `admin:${randomUUID()}`, null, "test")).toBe("done");
    expect(mine()).toHaveLength(1);
    expect(mine()[0].subject).toBe("Part of your donation to Northcliff Meals Fund (Test) was refunded");
    expect(mine()[0].text).toContain("R100 of your donation of R500 to Northcliff Meals Fund (Test) on 03/11/2026 was refunded. The other R400 still counts towards your giving and your s18A receipt.");
  });

  it("parts that refund the whole gift: the last part sends the full refund email instead of a part one", async () => {
    const g = await paidGift();
    await recordPartialRefund(g, 20_000, `admin:${randomUUID()}`, null, "test");
    await recordPartialRefund(g, 30_000, `admin:${randomUUID()}`, null, "test", "allow");
    expect(mine().map((m) => m.subject)).toEqual([
      "Part of your donation to Northcliff Meals Fund (Test) was refunded",
      "Your donation to Northcliff Meals Fund (Test) was refunded",
    ]);
  });

  it("a donor whose details were erased is not emailed (recorded as skipped)", async () => {
    const g = await paidGift();
    await run("update public.donation_checkout_details set email = $2 where donation_id = $1", [g, `${randomUUID()}@erased.invalid`]);
    await reverseDonation(g, "refunded", null, "test");
    expect(sent).toHaveLength(0);
    expect((await run("select status from public.donation_reversal_notices where donation_id = $1", [g])).rows[0].status).toBe("skipped");
  });

  it("parts that refund the whole of a gift with a card charge on top: the last part reads as refunded in full, never 'R0 still counts'", async () => {
    const g = await paidGift({ cardChargeCents: 1_500 });
    await recordPartialRefund(g, 20_000, `admin:${randomUUID()}`, null, "test");
    await recordPartialRefund(g, 30_000, `admin:${randomUUID()}`, null, "test", "allow");
    expect(mine().map((m) => m.subject)).toEqual([
      "Part of your donation to Northcliff Meals Fund (Test) was refunded",
      "Your donation to Northcliff Meals Fund (Test) was refunded",
    ]);
    expect(mine()[1].text).toContain("has now been refunded in full");
    expect(mine()[1].text).not.toContain("R0");
  });

  it("only this event's own receipt withdrawal holds the email back, never an earlier one", async () => {
    const g = await paidGift();
    expect(await notifyReversal(g, "refunded", { receiptWithdrawn: true })).toBe("not_needed");
    await recordPartialRefund(g, 10_000, `admin:${randomUUID()}`, null, "test");
    expect(mine().map((m) => m.subject)).toEqual(["Part of your donation to Northcliff Meals Fund (Test) was refunded"]);
  });

  it("a send that failed is tried again by the daily job and goes once", async () => {
    const g = await paidGift();
    mail.refuseNext = 1;
    await reverseDonation(g, "refunded", null, "test");
    expect(mine()).toHaveLength(0);
    expect((await run("select status from public.donation_reversal_notices where donation_id = $1", [g])).rows[0].status).toBe("failed");
    await retryReversalNotices();
    await retryReversalNotices();
    expect(mine().map((m) => m.subject)).toEqual(["Your donation to Northcliff Meals Fund (Test) was refunded"]);
    expect((await run("select status from public.donation_reversal_notices where donation_id = $1", [g])).rows[0].status).toBe("sent");
  });

  it("a repeat of a refund that withdrew a receipt sends nothing: the withdrawal email already told the donor", async () => {
    const g = await paidGift();
    await run("update public.donations set status = 'refunded', refunded_at = now() where id = $1", [g]);
    expect(await notifyReversal(g, "refunded", { receiptWithdrawn: true })).toBe("not_needed");
    // The repeat: the receipt is already withdrawn, so nothing says so this time.
    expect(await notifyReversal(g, "refunded")).toBe("already");
    expect(mine()).toHaveLength(0);
    expect((await run("select status from public.donation_reversal_notices where donation_id = $1", [g])).rows[0].status).toBe("skipped");
  });

  it("a claim left by a run that stopped part-way is marked unknown, never sent again", async () => {
    const g = await paidGift();
    await run("update public.donations set status = 'refunded', refunded_at = now() where id = $1", [g]);
    await run("insert into public.donation_reversal_notices (donation_id, event, status, claimed_at) values ($1, 'refunded', 'sending', now() - interval '20 minutes')", [g]);
    await retryReversalNotices();
    expect(await notifyReversal(g, "refunded")).toBe("already");
    expect(mine()).toHaveLength(0);
    expect((await run("select status from public.donation_reversal_notices where donation_id = $1", [g])).rows[0].status).toBe("unknown");
  });

  it("a failed part email no longer needed (a later part refunded the whole gift) is closed as skipped by the daily job", async () => {
    const g = await paidGift();
    mail.refuseNext = 1;
    await recordPartialRefund(g, 20_000, `admin:${randomUUID()}`, null, "test");
    await recordPartialRefund(g, 30_000, `admin:${randomUUID()}`, null, "test", "allow");
    await retryReversalNotices();
    const rows = (await run("select event, status from public.donation_reversal_notices where donation_id = $1 order by created_at", [g])).rows;
    expect(rows.map((r) => r.status)).toEqual(["skipped", "sent"]);
    expect(mine().map((m) => m.subject)).toEqual(["Your donation to Northcliff Meals Fund (Test) was refunded"]);
  });

  it("a repeat of the last part, after an earlier try marked the gift refunded but stopped before the email, still sends it once", async () => {
    const g = await paidGift();
    await recordPartialRefund(g, 20_000, `admin:${randomUUID()}`, null, "test");
    const last = `admin:${randomUUID()}`;
    // The earlier try: the part recorded and the gift marked refunded, then it stopped.
    await run("set session_replication_role = replica");
    try {
      await run("insert into public.donation_refunds (donation_id, amount_cents, source) values ($1, 30000, $2)", [g, last]);
      await run("update public.donations set refunded_cents = 50000, status = 'refunded', refunded_at = now() where id = $1", [g]);
    } finally {
      await run("set session_replication_role = origin");
    }
    sent.length = 0;
    await recordPartialRefund(g, 30_000, last, null, "test", "allow");
    await recordPartialRefund(g, 30_000, last, null, "test", "allow");
    expect(mine().map((m) => m.subject)).toEqual(["Your donation to Northcliff Meals Fund (Test) was refunded"]);
  });
});
