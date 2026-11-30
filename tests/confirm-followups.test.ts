/**
 * confirmPayment's follow-ups (review of 12/11/2026): the confirmation email is noted as owed before a gift is saved
 * as paid (so a process that stops in between still sends it, once), an amount mismatch is held for a person once,
 * and the daily check closes old checkouts the payment provider says were abandoned or never received. The database,
 * the provider and the emails are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = { id: string; status: string; gateway: string; total_charged_cents: number; recurring_id: string | null; created_at: string; gateway_ref: string };
let donation: Row;
let audits: { action: string; entityId?: string | null; details?: unknown }[];
let recurring: { id: string; first_donation_id: string }[];
let otherGifts: { id: string; status: string }[] = [];
let cardUpdates: { donation_id: string }[] = [];
const events: string[] = [];
const verify = vi.fn();

vi.mock("@/lib/audit", () => ({
  logAudit: async (e: { action: string; entityId?: string | null; details?: unknown }) => {
    audits.push(e);
  },
}));
vi.mock("@/lib/gateway", () => ({ gatewayByName: () => ({ verifyTransaction: verify }), getGateway: () => ({ name: "test" }) }));
vi.mock("@/lib/donations/notify", () => ({
  oweDonorConfirmation: async () => void events.push(`owed while ${donation.status}`),
  notifyDonationPaid: async () => void events.push(`sent while ${donation.status}`),
}));
vi.mock("@/lib/donations/giving-guard", () => ({ recordDecline: async () => void events.push("decline counted") }));
vi.mock("@/lib/donations/saved-card", () => ({ cardSaveWaitingFor: async () => false, finishCardSave: async () => "none" }));
vi.mock("@/lib/donations/new-card", () => ({ newCardWaitingFor: async () => false, finishNewCard: async () => ({ finishedHere: false }) }));
vi.mock("@/lib/donations/recurring", () => ({
  FIRST_PAYMENT_FAILED: "the first payment failed",
  activateMonthlyDonation: async () => "none",
  cancelMonthlyBeforeStart: async (id: string) => void events.push(`monthly closed for ${id}`),
  monthlyHandledElsewhere: async () => false,
  monthlyWaitingFor: async () => false,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      const matches = (r: Record<string, unknown>) => filters.every(([c, v]) => (Array.isArray(v) ? v.includes(r[c]) : r[c] === v));
      const rows = (): Record<string, unknown>[] => (table === "donations" ? [donation, ...otherGifts] : table === "audit_log" ? audits.map((a) => ({ id: "a", action: a.action, entity_id: a.entityId })) : table === "recurring_donations" ? recurring : table === "monthly_card_updates" ? cardUpdates : []);
      let patch: Partial<Row> | null = null;
      const q = {
        select: () => q,
        update: (p: Partial<Row>) => ((patch = p), q),
        eq: (c: string, v: unknown) => (filters.push([c, v]), q),
        in: (c: string, v: unknown[]) => (filters.push([c, v]), q),
        limit: async () => ({ data: rows().filter(matches), error: null }),
        maybeSingle: async () => ({ data: rows().filter(matches)[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => {
          if (patch && table === "donations" && matches(donation as unknown as Record<string, unknown>)) {
            Object.assign(donation, patch);
            resolve({ data: [{ id: donation.id }], error: null });
          } else resolve({ data: patch ? [] : rows().filter(matches), error: null });
        },
      };
      return q;
    },
  }),
}));

const { confirmPayment } = await import("@/lib/donations/confirm");
const { GatewayError } = await import("@/lib/gateway/types");
const schedule = await import("@/lib/donations/schedule");
const REF = "11111111-1111-1111-1111-111111111111";
const NOW = new Date("2026-11-12T08:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const closeAbandonedBefore = new Date(NOW.getTime() - 48 * 3_600_000);

beforeEach(() => {
  donation = { id: REF, status: "pending", gateway: "test", total_charged_cents: 20_000, recurring_id: null, created_at: hoursAgo(1), gateway_ref: REF };
  audits = [];
  recurring = [];
  otherGifts = [];
  cardUpdates = [];
  events.length = 0;
  verify.mockReset();
});

describe("the confirmation email is never lost if the process stops", () => {
  it("is noted as owed before the gift is saved as paid, then sent", async () => {
    verify.mockResolvedValue({ status: "success", amountCents: 20_000, currency: "ZAR", paidAt: "2026-11-12T07:00:00Z" });
    expect(await confirmPayment(REF)).toBe("paid");
    expect(events).toEqual(["owed while pending", "sent while paid"]);
  });

  it("a later check of a gift already paid sends nothing again (the note left by the first call is what sends it)", async () => {
    donation.status = "paid";
    expect(await confirmPayment(REF)).toBe("paid");
    expect(events).toEqual([]);
  });
});

describe("a payment for a different amount", () => {
  it("is held for a person once, however often it is checked", async () => {
    verify.mockResolvedValue({ status: "success", amountCents: 19_000, currency: "ZAR" });
    expect(await confirmPayment(REF)).toBe("review");
    expect(await confirmPayment(REF)).toBe("review");
    expect(await confirmPayment(REF)).toBe("review");
    expect(audits.filter((a) => a.action === "donation.amount_mismatch")).toHaveLength(1);
    expect(donation.status).toBe("pending");
  });
});

describe("old checkouts the donor never paid (daily check only)", () => {
  const abandoned = { status: "pending", abandoned: true, amountCents: 20_000, currency: "ZAR" };

  it("an abandoned one older than 48 hours is closed as failed, never counted as a declined card", async () => {
    donation.created_at = hoursAgo(50);
    verify.mockResolvedValue(abandoned);
    expect(await confirmPayment(REF, { closeAbandonedBefore })).toBe("failed");
    expect(donation.status).toBe("failed");
    expect(events).not.toContain("decline counted");
    expect(audits).toEqual([expect.objectContaining({ action: "donation.checkout_closed", details: { why: "abandoned" } })]);
  });

  it("one the provider never received is closed the same way", async () => {
    donation.created_at = hoursAgo(80);
    verify.mockRejectedValue(new GatewayError("not found", { notFound: true }));
    expect(await confirmPayment(REF, { closeAbandonedBefore })).toBe("failed");
    expect(audits[0]).toMatchObject({ details: { why: "never_received" } });
  });

  it("a recent one, or any check that isn't the daily one, leaves it pending", async () => {
    donation.created_at = hoursAgo(20);
    verify.mockResolvedValue(abandoned);
    expect(await confirmPayment(REF, { closeAbandonedBefore })).toBe("pending");
    donation.created_at = hoursAgo(80);
    expect(await confirmPayment(REF)).toBe("pending");
    verify.mockRejectedValue(new GatewayError("not found", { notFound: true }));
    await expect(confirmPayment(REF)).rejects.toThrow(/not found/);
    expect(donation.status).toBe("pending");
  });

  it("a payment the provider is still working on (not abandoned) is never closed: the stuck-payment alert still sees it", async () => {
    donation.created_at = hoursAgo(80);
    verify.mockResolvedValue({ ...abandoned, abandoned: false });
    expect(await confirmPayment(REF, { closeAbandonedBefore })).toBe("pending");
    verify.mockRejectedValue(new GatewayError("down", { unreachable: true }));
    await expect(confirmPayment(REF, { closeAbandonedBefore })).rejects.toThrow(/down/);
    expect(donation.status).toBe("pending");
  });

  it("a monthly donation's first payment is closed, and its monthly donation with it (it still starts if paid later)", async () => {
    donation.created_at = hoursAgo(50);
    donation.recurring_id = "rec1";
    recurring = [{ id: "rec1", first_donation_id: REF }];
    verify.mockResolvedValue(abandoned);
    expect(await confirmPayment(REF, { closeAbandonedBefore })).toBe("failed");
    expect(events).toContain(`monthly closed for ${REF}`);
  });

  it("a monthly collection is never closed here (the monthly job settles it)", async () => {
    donation.created_at = hoursAgo(80);
    donation.recurring_id = "rec1";
    recurring = [{ id: "rec1", first_donation_id: "someone-else" }];
    verify.mockResolvedValue(abandoned);
    expect(await confirmPayment(REF, { closeAbandonedBefore })).toBe("pending");
    expect(donation.status).toBe("pending");
  });

  it("an abandoned 'Update my card' page is closed after 48 hours, and its monthly donation is left alone (review 30/11/2026)", async () => {
    donation.created_at = hoursAgo(50);
    donation.recurring_id = "rec1";
    recurring = [{ id: "rec1", first_donation_id: "someone-else" }];
    cardUpdates = [{ donation_id: REF }];
    verify.mockResolvedValue(abandoned);
    expect(await confirmPayment(REF, { closeAbandonedBefore })).toBe("failed");
    expect(donation.status).toBe("failed");
    expect(events).not.toContain("decline counted");
    // The return page's "left the page" check passes now as its cut-off: a card update younger than 48 hours stays open
    // then, since it may still be paid and the monthly job holds the old card for it (fresh review 30/11/2026).
    donation.status = "pending";
    donation.created_at = new Date(Date.now() - 3_600_000).toISOString();
    expect(await confirmPayment(REF, { closeAbandonedBefore: new Date() })).toBe("pending");
    expect(donation.status).toBe("pending");
    // (Closing also asks cancelMonthlyBeforeStart, which only ends a monthly donation still waiting for this gift as its
    // first payment: a new card's monthly donation is already running, so it is left alone; see recurring.ts.)
  });

  it("a closed checkout still becomes paid if the provider later says so", async () => {
    donation.created_at = hoursAgo(50);
    verify.mockResolvedValue(abandoned);
    await confirmPayment(REF, { closeAbandonedBefore });
    verify.mockResolvedValue({ status: "success", amountCents: 20_000, currency: "ZAR", paidAt: "2026-11-12T07:00:00Z" });
    expect(await confirmPayment(REF)).toBe("paid");
    expect(donation.status).toBe("paid");
  });
});

describe("the app's check of a once-off gift the provider never received (review 22/10/2026)", () => {
  const closeNeverReceivedBefore = new Date(NOW.getTime() - 15 * 60_000);
  const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

  it("is closed as failed after 15 minutes, so the app stops saying it couldn't check, and is not a declined card", async () => {
    donation.created_at = minutesAgo(20);
    verify.mockRejectedValue(new GatewayError("not found", { notFound: true }));
    expect(await confirmPayment(REF, { closeNeverReceivedBefore })).toBe("failed");
    expect(donation.status).toBe("failed");
    expect(events).not.toContain("decline counted");
    expect(audits[0]).toMatchObject({ action: "donation.checkout_closed", details: { why: "never_received" } });
  });

  it("a recent one may still be on its way to the provider: left pending", async () => {
    donation.created_at = minutesAgo(5);
    verify.mockRejectedValue(new GatewayError("not found", { notFound: true }));
    await expect(confirmPayment(REF, { closeNeverReceivedBefore })).rejects.toThrow(/not found/);
    expect(donation.status).toBe("pending");
  });

  it("only when the provider says it never received it: an outage closes nothing", async () => {
    donation.created_at = minutesAgo(60);
    verify.mockRejectedValue(new GatewayError("down", { unreachable: true }));
    await expect(confirmPayment(REF, { closeNeverReceivedBefore })).rejects.toThrow(/down/);
    expect(donation.status).toBe("pending");
  });

  it("never a monthly donation's payment", async () => {
    donation.created_at = minutesAgo(60);
    donation.recurring_id = "rec1";
    verify.mockRejectedValue(new GatewayError("not found", { notFound: true }));
    await expect(confirmPayment(REF, { closeNeverReceivedBefore })).rejects.toThrow(/not found/);
    expect(donation.status).toBe("pending");
  });
});

describe("monthly collection tries", () => {
  const { attemptDonationId } = schedule;
  const second = attemptDonationId("rec1", "2026-11", 1);
  const first = attemptDonationId("rec1", "2026-11", 0);
  const paidTx = { status: "success", amountCents: 20_000, currency: "ZAR", paidAt: "2026-11-12T07:00:00Z" };
  beforeEach(() => {
    donation = { ...donation, id: second, gateway_ref: second, recurring_id: "rec1", created_at: "2026-11-16T06:30:00Z" };
    recurring = [{ id: "rec1", first_donation_id: "the-first-gift" }];
  });

  it("two tries for the same month both paid are flagged once for a person (no automatic refund)", async () => {
    otherGifts = [{ id: first, status: "paid" }];
    verify.mockResolvedValue(paidTx);
    expect(await confirmPayment(second)).toBe("paid");
    const flagged = audits.filter((a) => a.action === "monthly.paid_twice");
    expect(flagged).toEqual([expect.objectContaining({ entityId: second, details: { recurring: "rec1", period: "2026-11", alsoPaid: [first] } })]);
    // Asked again later: still one row.
    donation.status = "pending";
    await confirmPayment(second);
    expect(audits.filter((a) => a.action === "monthly.paid_twice")).toHaveLength(1);
  });

  it("one paid try in a month is not flagged", async () => {
    otherGifts = [{ id: first, status: "failed" }];
    verify.mockResolvedValue(paidTx);
    expect(await confirmPayment(second)).toBe("paid");
    expect(audits.filter((a) => a.action === "monthly.paid_twice")).toEqual([]);
  });

  it("the monthly job may close an old try the provider says was abandoned, and is told it closed it", async () => {
    donation.created_at = "2026-11-10T06:30:00Z";
    verify.mockResolvedValue({ status: "pending", abandoned: true, amountCents: 20_000, currency: "ZAR" });
    const closed: string[] = [];
    expect(await confirmPayment(second, { closeAbandonedBefore, includeCollections: true, onClosed: (w) => closed.push(w) })).toBe("failed");
    expect(closed).toEqual(["abandoned"]);
  });

  it("the daily check never closes a collection try (only the monthly job does)", async () => {
    donation.created_at = "2026-11-10T06:30:00Z";
    verify.mockResolvedValue({ status: "pending", abandoned: true, amountCents: 20_000, currency: "ZAR" });
    expect(await confirmPayment(second, { closeAbandonedBefore })).toBe("pending");
    expect(donation.status).toBe("pending");
  });

  it("a try the provider still calls pending (not abandoned) is never closed", async () => {
    donation.created_at = "2026-11-10T06:30:00Z";
    verify.mockResolvedValue({ status: "pending", abandoned: false, amountCents: 20_000, currency: "ZAR" });
    expect(await confirmPayment(second, { closeAbandonedBefore, includeCollections: true })).toBe("pending");
  });
});
