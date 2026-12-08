/**
 * "Update my card" while an old-card monthly try is still held by the payment provider (review 20/11/2026): the try
 * may still be paid, so a new-card payment is refused with a plain message however old the try is, rather than
 * letting the donor pay the month twice. The database and the charity are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");

const RID = "6f52c335-dd9e-4ee2-8843-7eee93fceb76";
const FIRST = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-11-20T08:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

let gifts: { id: string; recurring_id: string; status: string; created_at: string }[];
let cardUpdates: { donation_id: string; recurring_id: string; finished_at: string | null; "donations.status": string; period?: string }[];
let notes: { action: string; entity_id: string }[];
const monthly = {
  id: RID,
  status: "active",
  amount_cents: 20_000,
  contribution_cents: 0,
  covers_card_charge: false,
  card_last4: "4081",
  charge_day: 15,
  last_paid_period: "2026-10",
  attempt_period: "2026-11",
  failed_attempts: 1,
  last_attempt_at: daysAgo(4),
  ended_reason: null,
  first_donation_id: FIRST,
  gateway: "test",
  charities: { id: "charity-a", slug: "a-charity", name_en: "A Charity" },
};

vi.mock("@/lib/gateway", () => ({ getGateway: () => ({ name: "test" }) }));
vi.mock("@/lib/donations/charity", () => ({ loadDonatableCharityById: async () => ({ acceptingPayments: true, splitAccountRef: null }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const tests: ((r: Record<string, unknown>) => boolean)[] = [];
      const rows = (): Record<string, unknown>[] => (table === "donations" ? gifts : table === "monthly_card_updates" ? cardUpdates : table === "recurring_donations" ? [monthly] : table === "audit_log" ? notes : []);
      const found = () => rows().filter((r) => tests.every((t) => t(r)));
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
        neq: (c: string, v: unknown) => (tests.push((r) => r[c] !== v), q),
        is: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
        gte: (c: string, v: string) => (tests.push((r) => String(r[c]) >= v), q),
        limit: async () => ({ data: found(), error: null }),
        maybeSingle: async () => ({ data: found()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: found(), error: null }),
      };
      return q;
    },
  }),
}));

const { loadNewCardOffer, offerMessage } = await import("@/lib/donations/new-card");
const { attemptDonationId } = await import("@/lib/donations/schedule");
const NOV_TRY = attemptDonationId(RID, "2026-11", 0);

beforeEach(() => {
  gifts = [{ id: FIRST, recurring_id: RID, status: "paid", created_at: daysAgo(60) }];
  cardUpdates = [];
  notes = [];
});

describe("an old-card try still waiting on the payment provider", () => {
  it("is offered when nothing is unsettled", async () => {
    expect(await loadNewCardOffer(RID, NOW)).toMatchObject({ ok: true, totalCents: 20_000 });
  });

  it("blocks a new-card payment while it is recent", async () => {
    gifts.push({ id: NOV_TRY, recurring_id: RID, status: "pending", created_at: daysAgo(1) });
    expect(await loadNewCardOffer(RID, NOW)).toEqual({ ok: false, reason: "busy" });
  });

  it("a try from months ago left for a person to settle never blocks it (review 20/11/2026)", async () => {
    gifts.push({ id: attemptDonationId(RID, "2026-08", 0), recurring_id: RID, status: "pending", created_at: daysAgo(90) });
    expect(await loadNewCardOffer(RID, NOW)).toMatchObject({ ok: true });
  });

  it("still blocks it after 48 hours: it may yet be paid, and the month would be paid twice", async () => {
    gifts.push({ id: NOV_TRY, recurring_id: RID, status: "pending", created_at: daysAgo(4) });
    expect(await loadNewCardOffer(RID, NOW)).toEqual({ ok: false, reason: "busy" });
    expect(offerMessage("busy")).toMatch(/Nothing more was charged/);
  });

  it("a settled try, or an old new-card page the donor left unpaid, doesn't block", async () => {
    gifts.push({ id: "try-1", recurring_id: RID, status: "failed", created_at: daysAgo(4) });
    gifts.push({ id: "old-page", recurring_id: RID, status: "pending", created_at: daysAgo(4) });
    cardUpdates.push({ donation_id: "old-page", recurring_id: RID, finished_at: null, "donations.status": "pending" });
    expect(await loadNewCardOffer(RID, NOW)).toMatchObject({ ok: true });
  });
});

describe("a new-card payment a person at Givezy is checking (review 04/12/2026)", () => {
  const HELD = "held-page";
  const holdFor = (status: string, period = "2026-11", action = "donation.amount_mismatch") => {
    gifts.push({ id: HELD, recurring_id: RID, status, created_at: daysAgo(3) });
    cardUpdates.push({ donation_id: HELD, recurring_id: RID, finished_at: null, "donations.status": status, period });
    notes.push({ action, entity_id: HELD });
  };

  it("blocks a new card long after the half-hour page window, with its own message", async () => {
    holdFor("pending");
    expect(await loadNewCardOffer(RID, NOW)).toEqual({ ok: false, reason: "held" });
    expect(offerMessage("held")).toMatch(/Someone at Givezy is checking your last payment.*Nothing more was charged/);
  });

  it("blocks for each note confirm.ts holds a gift with, and for last month's page", async () => {
    const { HELD_FOR_PERSON_ACTIONS } = await import("@/lib/donations/new-card");
    for (const action of HELD_FOR_PERSON_ACTIONS) {
      gifts.length = 1; cardUpdates = []; notes = [];
      holdFor("pending", "2026-10", action);
      expect(await loadNewCardOffer(RID, NOW)).toEqual({ ok: false, reason: "held" });
    }
  });

  it("no longer blocks once the person has settled it", async () => {
    holdFor("failed");
    expect(await loadNewCardOffer(RID, NOW)).toMatchObject({ ok: true });
  });

  it("an unpaid page with no note, or one from months ago, doesn't block", async () => {
    holdFor("pending", "2026-08");
    expect(await loadNewCardOffer(RID, NOW)).toMatchObject({ ok: true });
    notes = [];
    cardUpdates[0].period = "2026-11";
    expect(await loadNewCardOffer(RID, NOW)).toMatchObject({ ok: true });
  });

  it("names only notes confirm.ts really writes", async () => {
    const { HELD_FOR_PERSON_ACTIONS } = await import("@/lib/donations/new-card");
    const { readFileSync } = await import("node:fs");
    const confirm = readFileSync("src/lib/donations/confirm.ts", "utf8");
    for (const action of HELD_FOR_PERSON_ACTIONS) expect(confirm).toContain(`action: "${action}"`);
  });
});
