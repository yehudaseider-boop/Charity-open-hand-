/**
 * The Payments page renders from real-shaped rows. The database is a stand-in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
let tables: Record<string, unknown[]>;
let excluded: string[];

vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "is", "not", "gte", "order", "limit", "range"]) q[m] = () => q;
      q.neq = (col: string, val: string) => (excluded.push(`${table}.${col}<>${val}`), q);
      q.then = (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: tables[table] ?? [], error: null });
      return q;
    },
  }),
}));

async function page(search: Record<string, string> = {}) {
  const { default: Page } = await import("@/app/admin/payments/page");
  return renderToStaticMarkup(await Page({ params: Promise.resolve({}), searchParams: Promise.resolve(search) }));
}

beforeEach(() => {
  tables = {};
  excluded = [];
});

describe("the Payments page", () => {
  it("says what the last button did, from our own words only (review 02/12/2026)", async () => {
    const html = await page({ done: "split_paid", d: "6f1c2a52" });
    expect(html).toContain("Donation 6f1c2a52 is marked paid.");
    expect(await page({ done: "<b>made up</b>" })).not.toContain("made up");
  });
  it("leaves gifts a charity recorded itself out of the totals compared with the payment provider", async () => {
    await page();
    expect(excluded).toContain("donations.gateway<>recorded");
  });

  it("says nothing is stuck when nothing is", async () => {
    const html = await page();
    expect(html).toContain("Nothing is stuck");
    expect(html).toContain("No confirmed payments in the last 30 days.");
    // True whichever way: compared live with today's rates, or (none set) only those flagged earlier (review 07/12/2026).
    expect(html).toMatch(/None\. Every monthly donation that covers the card charge still has the card charge the donor agreed to at today&#x27;s rates\.|None flagged\. The card-charge rates aren&#x27;t set/);
  });

  it("shows stuck payments, unfinished gateway messages, held payments, failed monthly donations and the totals", async () => {
    tables = {
      donations: [
        { id: "3f9a2c71-0b1d-4e5f-9a8b-123456789abc", created_at: ago(90), total_charged_cents: "18000", charity_id: "a", amount_cents: "18000", contribution_cents: "2000", charities: { name_en: "Meals Fund" } },
      ],
      gateway_events: [{ id: "e1", gateway: "paystack", event_type: "payment_succeeded", received_at: ago(45), payload: { data: { reference: "3f9a2c71-0b1d-4e5f-9a8b-123456789abc", customer: { email: "secret@example.co.za" } } } }],
      audit_log: [{ id: 1, action: "donation.amount_mismatch", created_at: ago(500), entity_id: "x" }],
      recurring_donations: [
        { id: "r1", status: "failed", next_charge_at: null, last_attempt_at: ago(30), amount_cents: 18000, contribution_cents: 2000, charities: [{ name_en: "Meals Fund" }] },
        { id: "r2", status: "active", next_charge_at: ago(60 * 30), last_attempt_at: null, amount_cents: 100, contribution_cents: 0, charities: { name_en: "Hall Fund" } },
      ],
    };
    const html = await page();
    expect(html).toContain("GZ-3F9A2C71");
    expect(html).toContain("Payments still pending");
    expect(html).toContain("payment_succeeded");
    expect(html).toContain("Amount did not match");
    expect(html).toContain("Stopped: Meals Fund");
    expect(html).toContain("R200 a month");
    expect(html).toContain("more than 24 hours late");
    expect(html).toContain("Meals Fund · 1 payment");
    expect(html).toContain("R180 + R20");
    expect(html).toMatch(/things need a look/);
  });

  it("lists paid gifts kept off s18A receipts, with what is left after refunds, a way to record part refunded and to release the hold", async () => {
    tables = {
      donations: [
        { id: "3f9a2c71-0b1d-4e5f-9a8b-123456789abc", status: "paid", amount_cents: 100000, refunded_cents: 40000, receipt_hold: "dispute open", paid_at: ago(600), created_at: ago(600), total_charged_cents: 100000, charity_id: "a", contribution_cents: 0, charities: { name_en: "Meals Fund" } },
      ],
    };
    const html = await page();
    expect(html).toContain("Kept off s18A receipts");
    expect(html).toContain("Dispute open · Meals Fund");
    expect(html).toContain("gift R1 000 · R600 left after refunds");
    expect(html).toContain("Release the hold");
    expect(html).toContain("Part of the gift refunded, in Rand");
    expect(html).toContain("At most R600.");
  });

  it("never prints the customer details held in a gateway record", async () => {
    tables = { gateway_events: [{ id: "e1", gateway: "paystack", event_type: "payment_succeeded", received_at: ago(45), payload: { data: { reference: "3f9a2c71-0b1d-4e5f-9a8b-123456789abc", customer: { email: "secret@example.co.za" } } } }] };
    expect(await page()).not.toContain("secret@example.co.za");
  });

  it("lists monthly donations whose card charge changed since the donor agreed, with the donor to ask (07/12/2026)", async () => {
    tables = {
      recurring_donations: [
        {
          id: "r1", status: "active", amount_cents: 20_000, contribution_cents: 1_000, covers_card_charge: true, card_charge_cents: 700, card_charge_changed_at: ago(60),
          charities: { name_en: "Meals Fund" }, donors: { email: "sarah@example.co.za", first_name: "Sarah", last_name: "Dube", donor_type: "individual" },
        },
      ],
    };
    const html = await page();
    expect(html).toContain("Card charge changed since the donor agreed");
    expect(html).toContain("Sarah Dube · sarah@example.co.za · Meals Fund");
    expect(html).toContain("Agreed R217 a month, with a card charge of R7.");
    expect(html).toMatch(/things? needs? a look/);
  });

  it("says when the card-charge list stopped at its limit, and never understates the count (review 07/12/2026)", async () => {
    // The stand-in answers every page with the same full page, so the list reads up to its limit.
    tables = {
      recurring_donations: Array.from({ length: 1_000 }, (_, i) => ({
        id: `r${i}`, status: "active", next_charge_at: null, amount_cents: 20_000, contribution_cents: 0, covers_card_charge: true, card_charge_cents: 1, card_charge_changed_at: null,
        charities: { name_en: "Meals Fund" }, donors: { email: null, first_name: "Sam", last_name: "Dube", donor_type: "individual" },
      })),
    };
    const html = await page();
    expect(html).toContain("Only the first 50 000 monthly donations that cover the card charge were checked.");
    expect(html).toMatch(/At least \d[\d ]* things need a look below\. Not every monthly donation&#x27;s card charge was checked\.|Nothing found, but not every monthly donation&#x27;s card charge was checked/);
  });
});
