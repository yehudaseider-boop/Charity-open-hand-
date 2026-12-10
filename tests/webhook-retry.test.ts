/**
 * Webhook: unfinished payments stay retryable and are never marked processed.
 * Supabase client and gateway are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type EventRow = { id: string; processed_at: string | null; event_type?: string; payload?: unknown };
const events = new Map<string, EventRow>();
const audits: unknown[] = [];
let validSignature = true;
let eventType = "payment_succeeded";
let processedWriteFails = false;
const confirmPayment = vi.fn(async (_ref: string): Promise<string> => "paid");
/** An event that is only looked up at the gateway once it is stored (a refund or dispute), and the lookup. */
let needsLookup = false;
/** What the message alone says it is, before the lookup. */
let lookupType = "refund_processed";
const alerts: { subject: string; lines: string[] }[] = [];
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async (subject: string, lines: string[]) => (alerts.push({ subject, lines }), "sent") }));
const completeWebhook = vi.fn(async (e: { type: string; reference: string | null }) => ({ ...e, type: "refund_processed", reference: "ref-1", amountCents: 5_000, currency: "ZAR", needsLookup: false, raw: { looked: "up" } }));
const handleRefund = vi.fn(async (..._args: unknown[]) => {});
const handleDispute = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/donations/reverse", () => ({ handleRefund: (...a: unknown[]) => handleRefund(...a), handleDispute: (...a: unknown[]) => handleDispute(...a) }));
/** The provider's direct answer about a closed dispute (lookupDispute), or an outage. */
const lookupDispute = vi.fn(async (_e: unknown): Promise<unknown> => ({ outcome: "lost", reference: "ref-1", amountCents: 5_000, currency: "ZAR", word: "lost" }));

vi.mock("@/lib/donations/confirm", () => ({ confirmPayment: (ref: string) => confirmPayment(ref) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (e: unknown) => void audits.push(e) }));
vi.mock("@/lib/gateway", () => ({
  getGateway: () => ({ name: "test" }),
  gatewayForEvents: () => ({
    name: "test",
    parseWebhook: async (raw: string) => {
      if (!validSignature) return null;
      const body = JSON.parse(raw) as { id: string; reference: string };
      return needsLookup ? { eventId: body.id, type: lookupType, reference: null, needsLookup: true, raw: body } : { eventId: body.id, type: eventType, reference: body.reference, raw: body };
    },
    completeWebhook: (e: { type: string; reference: string | null }) => completeWebhook(e),
    lookupDispute: (e: unknown) => lookupDispute(e),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      upsert: (row: { event_id: string; event_type: string; payload: unknown }) => ({
        select: async () => {
          if (events.has(row.event_id)) return { data: [], error: null };
          const stored: EventRow = { id: `row-${row.event_id}`, processed_at: null, event_type: row.event_type, payload: row.payload };
          events.set(row.event_id, stored);
          return { data: [{ id: stored.id }], error: null };
        },
      }),
      select: () => {
        const filters: Record<string, string> = {};
        const q = {
          eq: (c: string, v: string) => ((filters[c] = v), q),
          single: async () => {
            const row = events.get(filters.event_id);
            return row ? { data: row, error: null } : { data: null, error: { message: "nope" } };
          },
        };
        return q;
      },
      update: (patch: Partial<EventRow>) => ({
        eq: async (_c: string, id: string) => {
          if (processedWriteFails) return { error: { message: "write refused" } };
          for (const r of events.values()) if (r.id === id) Object.assign(r, patch);
          return { error: null };
        },
      }),
    }),
  }),
}));

async function deliver(id: string) {
  const { POST } = await import("@/app/api/webhooks/[gateway]/route");
  const request = new Request("http://localhost/api/webhooks/test", { method: "POST", body: JSON.stringify({ id, reference: "ref-1" }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return POST(request as any, { params: Promise.resolve({ gateway: "test" }) } as any);
}

beforeEach(() => {
  events.clear();
  audits.length = 0;
  validSignature = true;
  eventType = "payment_succeeded";
  processedWriteFails = false;
  confirmPayment.mockReset();
  confirmPayment.mockResolvedValue("paid");
  needsLookup = false;
  lookupType = "refund_processed";
  alerts.length = 0;
  completeWebhook.mockClear();
  handleRefund.mockClear();
});

describe("webhook retries", () => {
  it("a signed success event that is still pending is not marked processed, and confirms on the retry", async () => {
    confirmPayment.mockResolvedValueOnce("pending");
    const first = await deliver("evt-1");
    expect(first.status).toBe(503);
    expect(events.get("evt-1")?.processed_at).toBeNull();

    const retry = await deliver("evt-1");
    expect(retry.status).toBe(200);
    expect(confirmPayment).toHaveBeenCalledTimes(2);
    expect(events.get("evt-1")?.processed_at).not.toBeNull();
  });

  it("a failed payment event that is still pending at the gateway is retried too", async () => {
    eventType = "payment_failed";
    confirmPayment.mockResolvedValueOnce("pending");
    expect((await deliver("evt-2")).status).toBe(503);
    expect(events.get("evt-2")?.processed_at).toBeNull();
  });

  it("a temporary database or gateway error gives an error status and stays unprocessed", async () => {
    confirmPayment.mockRejectedValueOnce(new Error("db down"));
    expect((await deliver("evt-3")).status).toBe(500);
    expect(events.get("evt-3")?.processed_at).toBeNull();
    expect((await deliver("evt-3")).status).toBe(200);
  });

  it("does not acknowledge when marking the event processed fails", async () => {
    processedWriteFails = true;
    expect((await deliver("evt-4")).status).toBe(500);
    expect(events.get("evt-4")?.processed_at).toBeNull();
    processedWriteFails = false;
    expect((await deliver("evt-4")).status).toBe(200);
  });

  it("a finished event delivered again is acknowledged without confirming again", async () => {
    await deliver("evt-5");
    const again = await deliver("evt-5");
    expect(await again.json()).toEqual({ ok: true, duplicate: true });
    expect(confirmPayment).toHaveBeenCalledTimes(1);
  });

  it("a payment held for review is finished here, with its audit entry made by the confirmation", async () => {
    confirmPayment.mockResolvedValueOnce("review");
    expect((await deliver("evt-6")).status).toBe(200);
    expect(events.get("evt-6")?.processed_at).not.toBeNull();
  });

  it("a payment we can't match is recorded for follow-up, not silently finished", async () => {
    confirmPayment.mockResolvedValueOnce("not_found");
    expect((await deliver("evt-7")).status).toBe(200);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "webhook.unmatched_payment" });
  });

  it("rejects an invalid signature without storing or confirming anything", async () => {
    validSignature = false;
    expect((await deliver("evt-8")).status).toBe(401);
    expect(events.size).toBe(0);
    expect(confirmPayment).not.toHaveBeenCalled();
  });
});

describe("an event looked up at the gateway is stored first (code review 27/11/2026)", () => {
  it("a lookup that fails (a missing permission, an outage) leaves the event stored and unhandled, never lost", async () => {
    needsLookup = true;
    completeWebhook.mockRejectedValueOnce(new Error("Stitch transaction lookup failed: 403"));
    const first = await deliver("evt-r1");
    expect(first.status).toBeGreaterThanOrEqual(500);
    // Stored, not handled: listed in Admin, Payments ("Gateway messages not finished") and the daily email.
    expect(events.get("evt-r1")).toMatchObject({ processed_at: null, event_type: "refund_processed" });
    expect(handleRefund).not.toHaveBeenCalled();
  });

  it("the gateway's next delivery looks it up again and handles it once, with what the lookup found", async () => {
    needsLookup = true;
    completeWebhook.mockRejectedValueOnce(new Error("not finished"));
    await deliver("evt-r2");
    expect((await deliver("evt-r2")).status).toBe(200);
    expect(handleRefund).toHaveBeenCalledTimes(1);
    expect(handleRefund).toHaveBeenCalledWith("test", "ref-1", 5_000, "row-evt-r2", "ZAR");
    expect(events.get("evt-r2")).toMatchObject({ event_type: "refund_processed", payload: { looked: "up" } });
    expect(events.get("evt-r2")?.processed_at).not.toBeNull();
    // A later repeat is acknowledged without looking up or counting again.
    expect(await (await deliver("evt-r2")).json()).toEqual({ ok: true, duplicate: true });
    expect(completeWebhook).toHaveBeenCalledTimes(2);
    expect(handleRefund).toHaveBeenCalledTimes(1);
  });

  it("an event that needs no lookup is never looked up", async () => {
    await deliver("evt-r3");
    expect(completeWebhook).not.toHaveBeenCalled();
  });
});

describe("a dispute whose lookup fails still reaches the team at once (code review 02/12/2026)", () => {
  it("alerts on the first delivery, not on every retry, and still asks to be sent again", async () => {
    needsLookup = true;
    lookupType = "dispute_opened";
    completeWebhook.mockRejectedValueOnce(new Error("Stitch transaction lookup failed: 403"));
    completeWebhook.mockRejectedValueOnce(new Error("Stitch transaction lookup failed: 403"));
    expect((await deliver("evt-d1")).status).toBe(503);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].subject).toBe("a donor disputed a payment (chargeback)");
    expect(alerts[0].lines.join(" ")).toMatch(/couldn't look up/);
    expect(alerts[0].lines.join(" ")).toMatch(/Admin, Payments/);
    expect(alerts[0].lines.join(" ")).not.toMatch(/stitch|paystack/i);
    // The retry fails too: no second alert.
    expect((await deliver("evt-d1")).status).toBe(503);
    expect(alerts).toHaveLength(1);
    expect(events.get("evt-d1")?.processed_at).toBeNull();
  });

  it("a refund or a closed dispute whose lookup fails sends no alert", async () => {
    needsLookup = true;
    for (const t of ["refund_processed", "dispute_resolved"]) {
      lookupType = t;
      completeWebhook.mockRejectedValueOnce(new Error("down"));
      expect((await deliver(`evt-${t}`)).status).toBe(503);
    }
    expect(alerts).toEqual([]);
  });
});

describe("a refund that failed at the payment provider (code review 02/12/2026)", () => {
  it("changes nothing, is recorded for a person, and is finished (not sent again)", async () => {
    needsLookup = true;
    completeWebhook.mockResolvedValueOnce({ eventId: "evt-f1", type: "refund_failed", reference: "ref-1", amountCents: 5_000, currency: "ZAR", needsLookup: false, raw: { looked: "up" } } as never);
    expect((await deliver("evt-f1")).status).toBe(200);
    expect(handleRefund).not.toHaveBeenCalled();
    expect(audits).toEqual([expect.objectContaining({ action: "refund.failed_at_provider", entityType: "gateway_event", entityId: "row-evt-f1", details: expect.objectContaining({ reference: "ref-1", amountCents: 5_000 }) })]);
    expect(events.get("evt-f1")).toMatchObject({ event_type: "refund_failed" });
    expect(events.get("evt-f1")?.processed_at).not.toBeNull();
    // The donor is waiting for money: the team hears at once, once, in plain words (payment check, 10/12/2026).
    expect(alerts).toHaveLength(1);
    expect(alerts[0].subject).toBe("a refund failed at the payment provider");
    expect(alerts[0].lines.join(" ")).toMatch(/ref-1.*hasn't had the money back/);
    expect(alerts[0].lines.join(" ")).not.toMatch(/stitch|paystack/i);
  });
});

describe("a closed dispute: the provider is asked how it ended (Yehuda, 10/12/2026)", () => {
  it("passes the provider's answer on, and finishes the event", async () => {
    eventType = "dispute_resolved";
    expect((await deliver("evt-dr1")).status).toBe(200);
    expect(lookupDispute).toHaveBeenCalledTimes(1);
    expect(handleDispute).toHaveBeenLastCalledWith("test", "ref-1", "resolved", null, "row-evt-dr1", expect.objectContaining({ outcome: "lost", amountCents: 5_000 }));
    expect(events.get("evt-dr1")?.processed_at).not.toBeNull();
  });

  it("an outage when asking leaves it with a person (no answer passed on), never retried or guessed", async () => {
    eventType = "dispute_resolved";
    lookupDispute.mockRejectedValueOnce(new Error("down"));
    expect((await deliver("evt-dr2")).status).toBe(200);
    expect(handleDispute).toHaveBeenLastCalledWith("test", "ref-1", "resolved", null, "row-evt-dr2", null);
  });

  it("an opened dispute is never looked up this way", async () => {
    eventType = "dispute_opened";
    lookupDispute.mockClear();
    await deliver("evt-do1");
    expect(lookupDispute).not.toHaveBeenCalled();
  });
});
