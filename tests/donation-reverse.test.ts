/**
 * Refunds and chargebacks: a full refund marks a paid donation refunded; a partial refund, an unknown
 * payment or any dispute is held for a person; an issued s18A receipt with the donation is withdrawn and flagged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Donation = {
  id: string;
  gateway: string;
  gateway_ref: string;
  status: string;
  amount_cents: number;
  total_charged_cents: number;
  refunded_cents: number;
  receipt_hold: string | null;
  recurring_id?: string | null;
};
let donations: Donation[];
let recurring: { id: string; status: string; authorization_encrypted: string | null; ended_reason?: string | null; held_reason?: string | null; paused_at?: string | null }[];
let voided: string[];
let receiptLinks: { receipt_id: string; donation_id: string; s18a_receipts?: { status: string; issued_at: string } }[];
/** When the faked refund (donation_refunds) was recorded. */
const refundRecordedAt = "2027-03-10T08:00:00Z";
/** The refunds record_partial_refund has counted, by source (the database's unique key). */
let refundSources: Map<string, number>;
const audits: { action: string; entityId?: string | null; details?: Record<string, unknown> }[] = [];
/** Donors told by email that their s18A receipt was withdrawn (faked): receipt id and why. */
const notices: [string, string][] = [];
const alerts: { subject: string; lines: string[] }[] = [];
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async (subject: string, lines: string[]) => (alerts.push({ subject, lines }), "sent") }));
vi.mock("@/lib/receipts/withdrawal-notice", () => ({ notifyReceiptWithdrawn: async (id: string, why: string) => void notices.push([id, why]) }));
// The donor's refund email has its own tests on the real database (refund-email-db.test.ts): here only what it is told.
const reversalEmails: unknown[][] = [];
vi.mock("@/lib/donations/reversal-notice", () => ({ notifyReversal: async (...a: unknown[]) => (reversalEmails.push(a), "sent") }));

/** record_partial_refund (migration 20261201000002), as the database answers it. */
function recordPartialRefundInDb(a: { p_donation_id: string; p_amount_cents: number; p_source: string; p_same_amount?: string }): string {
  const d = donations.find((x) => x.id === a.p_donation_id);
  if (!d) return "not_found";
  if (refundSources.has(a.p_source)) return "already";
  if (d.status !== "paid") return "not_paid";
  // (One gift in these tests, so every recorded refund is on it.)
  const all = [...refundSources];
  const byHand = all.filter(([source]) => source.startsWith("admin:"));
  const rule = a.p_same_amount ?? "refuse";
  // Any refund already on the gift (an admin entry without "a second, separate refund" ticked); any recorded by hand
  // (the provider's report): the same amount or another, never counted without a person (01/12/2026).
  if (rule === "refuse" && all.length) return all.some(([, cents]) => cents === a.p_amount_cents) ? "same_amount" : "other_amount";
  if (rule === "hold_if_by_hand" && byHand.length) return byHand.some(([, cents]) => cents === a.p_amount_cents) ? "same_amount" : "other_amount";
  if (d.refunded_cents + a.p_amount_cents > d.amount_cents) return "too_much";
  refundSources.set(a.p_source, a.p_amount_cents);
  d.refunded_cents += a.p_amount_cents;
  return "done";
}

/** An audit entry whose write fails (logAudit throws), to check nothing that matters hangs on it. */
let auditFailsOn: string | null = null;
vi.mock("@/lib/audit", () => ({
  logAudit: async (a: { action: string; entityId?: string | null; details?: Record<string, unknown> }) => {
    if (a.action === auditFailsOn) throw new Error("Audit log write failed: test");
    audits.push(a);
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: { p_donation_id: string; p_amount_cents: number; p_source: string; p_same_amount?: string }) => {
      if (name !== "record_partial_refund") throw new Error(`unexpected rpc ${name}`);
      return { data: recordPartialRefundInDb(args), error: null };
    },
    from: (table: string) => {
      const f: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {
        select: () => q,
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (c: string, v: unknown) => ((f[c] = v), q),
        is: (c: string, v: unknown) => ((f[`${c}:is`] = v), q),
        order: () => q,
        maybeSingle: async () => {
          if (table === "donation_refunds") {
            // The refund's own record (looked up by its source) exists only once record_partial_refund counted it.
            if (f.source !== undefined) return { data: refundSources.has(String(f.source)) ? { id: "r", created_at: refundRecordedAt } : null, error: null };
            return { data: { created_at: refundRecordedAt }, error: null };
          }
          const d = donations.find((x) => (f.gateway_ref === undefined || x.gateway_ref === f.gateway_ref) && (f.gateway === undefined || x.gateway === f.gateway) && (f.id === undefined || x.id === f.id));
          return { data: d ?? null, error: null };
        },
        in: (c: string, v: unknown[]) => ((f[`${c}:in`] = v), q),
        limit: () => q,
        not: (c: string) => ((f[`${c}:set`] = true), q),
        then: (ok: (v: unknown) => unknown) => {
          if (table === "donation_refunds") {
            const rows = [...refundSources].filter(([, cents]) => f.amount_cents === undefined || cents === f.amount_cents).map(([source, amount_cents]) => ({ source, amount_cents }));
            return Promise.resolve({ data: rows, error: null }).then(ok);
          }
          if (table === "s18a_receipt_donations") return Promise.resolve({ data: receiptLinks.filter((l) => l.donation_id === f.donation_id), error: null }).then(ok);
          if (table === "s18a_receipts") {
            if (patch?.status === "void" && f.status === "issued") {
              voided.push(String(f.id));
              return Promise.resolve({ data: [{ id: f.id }], error: null }).then(ok);
            }
            return Promise.resolve({ data: [], error: null }).then(ok);
          }
          if (table === "recurring_donations") {
            const allowed = (f["status:in"] as string[] | undefined) ?? (f.status ? [f.status] : null);
            const hit = recurring.filter((r) => r.id === f.id && (!allowed || allowed.includes(r.status)) && (!f["held_reason:set"] || r.held_reason != null));
            if (patch) for (const r of hit) Object.assign(r, patch);
            return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null }).then(ok);
          }
          // donations: update ... eq(id) with any of eq(status), eq(receipt_hold), is(receipt_hold, null), not(receipt_hold, is, null)
          const hit = donations.filter(
            (d) =>
              d.id === f.id &&
              (f.gateway === undefined || d.gateway === f.gateway) &&
              (f.status === undefined || d.status === f.status) &&
              (f.receipt_hold === undefined || d.receipt_hold === f.receipt_hold) &&
              (!("receipt_hold:is" in f) || d.receipt_hold === f["receipt_hold:is"]) &&
              (!f["receipt_hold:set"] || d.receipt_hold !== null),
          );
          if (patch) for (const d of hit) Object.assign(d, patch);
          return Promise.resolve({ data: hit.map((d) => ({ id: d.id })), error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));

/** What checking with the provider does to a donation not yet recorded paid (confirmPayment, faked). */
let confirmAnswer: "paid" | "pending" | "failed" | Error = "pending";
const confirmed: string[] = [];
/** What the provider itself says about the payment (verifyTransaction, faked). */
let providerSays: "success" | "reversed" | "pending" | "not_found" | Error = "pending";
const verified: string[] = [];
class FakeGatewayError extends Error {
  notFound = false;
  refused = false;
}
vi.mock("@/lib/gateway", () => ({
  GatewayError: FakeGatewayError,
  gatewayForEvents: () => ({
    verifyTransaction: async (reference: string) => {
      verified.push(reference);
      if (providerSays instanceof Error) throw providerSays;
      if (providerSays === "not_found") {
        const e = new FakeGatewayError("not found");
        e.notFound = true;
        throw e;
      }
      return { reference, status: providerSays === "success" ? "success" : providerSays === "reversed" ? "failed" : "pending", amountCents: 20_000, currency: "ZAR" };
    },
  }),
}));
vi.mock("@/lib/donations/confirm", () => ({
  confirmPayment: async (reference: string) => {
    confirmed.push(reference);
    if (confirmAnswer instanceof Error) throw confirmAnswer;
    if (confirmAnswer === "paid") for (const d of donations) if (d.gateway_ref === reference) d.status = "paid";
    return confirmAnswer;
  },
}));

const { clearReceiptHold, closeHeldSplit, closeRefundedBeforeConfirm, handleDispute, handleRefund, lostDisputeGuards, recordPartialRefund, releaseDisputeHold, releaseMonthlyHold, reverseDonation } = await import("@/lib/donations/reverse");

const gift = (over: Partial<Donation> = {}): Donation => ({
  id: "d1", gateway: "paystack", gateway_ref: "ref-1", status: "paid", amount_cents: 20_000, total_charged_cents: 20_000, refunded_cents: 0, receipt_hold: null, ...over,
});

beforeEach(() => {
  reversalEmails.length = 0;
  donations = [gift()];
  refundSources = new Map();
  providerSays = "pending";
  verified.length = 0;
  recurring = [];
  receiptLinks = [];
  voided = [];
  audits.length = 0;
  notices.length = 0;
  auditFailsOn = null;
  confirmAnswer = "pending";
  confirmed.length = 0;
});

describe("refunds", () => {
  it("a full refund marks the donation refunded; a repeat changes nothing else", async () => {
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(donations[0].status).toBe("refunded");
    expect(audits.map((a) => a.action)).toEqual(["donation.refunded"]);
    // Only an unfinished event is ever processed again (finished ones are skipped by the webhook route).
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(donations[0].status).toBe("refunded");
    expect(audits.map((a) => a.action)).not.toContain("donation.refund_review");
  });

  it("an unknown amount changes nothing, is held for a person and keeps the gift off s18A receipts", async () => {
    await handleRefund("paystack", "ref-1", null, "evt");
    expect(donations[0]).toMatchObject({ status: "paid", refunded_cents: 0, receipt_hold: "refund being reviewed" });
    expect(audits.map((a) => a.action)).toEqual(["donation.refund_review"]);
  });

  it("a paid donation is not checked again with the provider", async () => {
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(confirmed).toEqual([]);
  });

  it("a refund that arrives before the payment was recorded paid: checked with the provider first, then refunded", async () => {
    for (const before of ["pending", "failed"]) {
      donations[0].status = before;
      audits.length = 0;
      providerSays = "success";
      confirmAnswer = "paid";
      await handleRefund("paystack", "ref-1", 20_000, "evt");
      expect(donations[0].status).toBe("refunded");
      expect(audits.map((a) => a.action)).toEqual(["donation.refunded"]);
    }
    expect(confirmed).toEqual(["ref-1", "ref-1"]);
    // The late success event then changes nothing: a refunded donation never goes back to paid.
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(confirmed).toHaveLength(2);
    expect(donations[0].status).toBe("refunded");
  });

  it("a refund for a payment the provider doesn't confirm is held for a person, as before", async () => {
    donations[0].status = "pending";
    providerSays = "pending";
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(donations[0].status).toBe("pending");
    expect(confirmed).toEqual([]);
    expect(audits.map((a) => a.action)).toEqual(["donation.refund_review"]);
    expect(audits[0].details).toMatchObject({ status: "pending" });
  });

  it("a payment the provider already reversed is held, never recorded as a declined card", async () => {
    donations[0].status = "pending";
    providerSays = "reversed";
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(donations[0].status).toBe("pending");
    expect(confirmed).toEqual([]);
    expect(audits.map((a) => a.action)).toEqual(["donation.refund_review"]);
  });

  it("a payment the provider has never seen is held too", async () => {
    donations[0].status = "pending";
    providerSays = "not_found";
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(confirmed).toEqual([]);
    expect(audits.map((a) => a.action)).toEqual(["donation.refund_review"]);
  });

  it("an outage while checking is thrown, so the event is sent again", async () => {
    donations[0].status = "pending";
    providerSays = new Error("provider down");
    await expect(handleRefund("paystack", "ref-1", 20_000, "evt")).rejects.toThrow("provider down");
    expect(audits).toEqual([]);
  });

  it("a refund for a payment we don't know is held, and changes nothing", async () => {
    await handleRefund("paystack", "nope", 20_000, "evt-9");
    await handleRefund("paystack", null, 20_000, "evt-9");
    expect(audits.map((a) => a.action)).toEqual(["refund.unmatched", "refund.unmatched"]);
  });

  it("withdraws an issued s18A receipt that had the donation on it, and flags it for re-issue", async () => {
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    expect(await reverseDonation("d1", "charged_back", "admin-1", "marked by an admin")).toBe("done");
    expect(donations[0].status).toBe("charged_back");
    expect(voided).toEqual(["rcpt-1"]);
    expect(audits.map((a) => [a.action, a.entityId])).toEqual([["donation.charged_back", "d1"], ["receipt.voided", "rcpt-1"], ["receipt.needs_reissue", "rcpt-1"]]);
    // The withdrawal email already told the donor: the refund email is told so, and holds back.
    expect(reversalEmails.at(-1)).toEqual(["d1", "charged_back", { receiptWithdrawn: true }]);
  });

  it("a retry after a failed first try still flags the receipt", async () => {
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    donations[0].status = "refunded"; // the first try changed it, then failed before logging
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(voided).toEqual(["rcpt-1"]);
    expect(audits.map((a) => a.action)).toEqual(["donation.refunded", "receipt.voided", "receipt.needs_reissue"]);
  });

  it("only a paid donation can be reversed", async () => {
    donations[0].status = "failed";
    expect(await reverseDonation("d1", "refunded", "admin-1", "x")).toBe("not_paid");
    expect(await reverseDonation("zzz", "refunded", "admin-1", "x")).toBe("not_found");
  });
});

describe("partial refunds (20/11/2026)", () => {
  it("a partial refund of a gift charged on its own comes off the gift, once per gateway event", async () => {
    donations = [gift({ amount_cents: 100_000, total_charged_cents: 100_000 })];
    await handleRefund("paystack", "ref-1", 40_000, "evt-a");
    expect(donations[0]).toMatchObject({ status: "paid", refunded_cents: 40_000, receipt_hold: null });
    // The same event delivered again (it failed part-way the first time) is not counted twice.
    await handleRefund("paystack", "ref-1", 40_000, "evt-a");
    expect(donations[0].refunded_cents).toBe(40_000);
    expect(audits.map((a) => a.action)).toEqual(["donation.partly_refunded"]);
    expect(audits[0].details).toMatchObject({ amountCents: 40_000, source: "gateway_event:evt-a" });
    // A second refund of the same amount is its own event, and counts.
    await handleRefund("paystack", "ref-1", 40_000, "evt-b");
    expect(donations[0].refunded_cents).toBe(80_000);
  });

  it("a provider refund matching one an admin already recorded by hand is held for a person, not counted twice (fresh review, 25/11/2026)", async () => {
    donations = [gift({ amount_cents: 100_000, total_charged_cents: 100_000, refunded_cents: 40_000 })];
    refundSources.set("admin:entry-1", 40_000);
    await handleRefund("paystack", "ref-1", 40_000, "evt-a");
    expect(donations[0]).toMatchObject({ status: "paid", refunded_cents: 40_000, receipt_hold: "refund being reviewed" });
    expect(audits).toEqual([expect.objectContaining({ action: "donation.refund_review", details: expect.objectContaining({ matchesRecordedByHand: true }) })]);
  });

  it("a provider refund at a different amount from one recorded by hand is held too, with both amounts for the person (01/12/2026)", async () => {
    // It may be the same refund typed in at the wrong amount (R400 by hand, the provider says R100): never counted twice.
    donations = [gift({ amount_cents: 100_000, total_charged_cents: 100_000, refunded_cents: 40_000 })];
    refundSources.set("admin:entry-1", 40_000);
    await handleRefund("paystack", "ref-1", 10_000, "evt-b");
    expect(donations[0]).toMatchObject({ status: "paid", refunded_cents: 40_000, receipt_hold: "refund being reviewed" });
    expect(refundSources.has("gateway_event:evt-b")).toBe(false);
    expect(audits).toEqual([
      expect.objectContaining({
        action: "donation.refund_review",
        entityId: "d1",
        details: expect.objectContaining({ amountCents: 10_000, differsFromRecordedByHand: true, recordedByHandCents: [40_000] }),
      }),
    ]);
  });

  it("two refunds the provider reported are two refunds: only one recorded by hand holds the gift", async () => {
    donations = [gift({ amount_cents: 100_000, total_charged_cents: 100_000 })];
    await handleRefund("paystack", "ref-1", 40_000, "evt-a");
    await handleRefund("paystack", "ref-1", 10_000, "evt-b");
    expect(donations[0]).toMatchObject({ refunded_cents: 50_000, receipt_hold: null });
  });

  it("refunded in full in parts: the gift is marked refunded", async () => {
    donations = [gift({ amount_cents: 10_000, total_charged_cents: 10_000 })];
    await handleRefund("paystack", "ref-1", 6_000, "evt-a");
    await handleRefund("paystack", "ref-1", 4_000, "evt-b");
    expect(donations[0]).toMatchObject({ status: "refunded", refunded_cents: 10_000 });
    expect(audits.map((a) => a.action)).toEqual(["donation.partly_refunded", "donation.partly_refunded", "donation.refunded"]);
  });

  it("a partial refund of a payment with a contribution or card charge on it is held: it can't tell how much came off the gift", async () => {
    donations = [gift({ amount_cents: 100_000, total_charged_cents: 105_000 })];
    await handleRefund("paystack", "ref-1", 40_000, "evt-a");
    expect(donations[0]).toMatchObject({ status: "paid", refunded_cents: 0, receipt_hold: "refund being reviewed" });
    expect(audits.map((a) => a.action)).toEqual(["donation.refund_review"]);
  });

  it("an issued s18A receipt with the gift on it is withdrawn for re-issue, also on a repeat", async () => {
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    await handleRefund("paystack", "ref-1", 5_000, "evt-a");
    expect(voided).toEqual(["rcpt-1"]);
    expect(audits.map((a) => a.action)).toEqual(["donation.partly_refunded", "receipt.voided", "receipt.needs_reissue"]);
  });

  it("an admin records part of a gift once per entry, never past what is left, and only on a paid gift", async () => {
    expect(await recordPartialRefund("d1", 5_000, "admin:e1", "admin-1", "recorded by a platform admin")).toBe("done");
    expect(await recordPartialRefund("d1", 5_000, "admin:e1", "admin-1", "recorded by a platform admin")).toBe("already");
    expect(donations[0].refunded_cents).toBe(5_000);
    // Another amount already on the gift is asked about first; ticked "a second, separate refund", it can't pass what is left.
    expect(await recordPartialRefund("d1", 15_001, "admin:e2", "admin-1", "x")).toBe("other_amount");
    expect(await recordPartialRefund("d1", 15_001, "admin:e2", "admin-1", "x", "allow")).toBe("too_much");
    expect(donations[0].refunded_cents).toBe(5_000);
    expect(await recordPartialRefund("zzz", 100, "admin:e3", "admin-1", "x")).toBe("not_found");
    donations[0].status = "charged_back";
    expect(await recordPartialRefund("d1", 100, "admin:e4", "admin-1", "x")).toBe("not_paid");
    await expect(recordPartialRefund("d1", 0, "admin:e5", "admin-1", "x")).rejects.toThrow();
    await expect(recordPartialRefund("d1", 1.5, "admin:e5", "admin-1", "x")).rejects.toThrow();
  });

  it("a too-big refund is held for a person, never recorded", async () => {
    donations = [gift({ amount_cents: 10_000, total_charged_cents: 10_000, refunded_cents: 8_000 })];
    await handleRefund("paystack", "ref-1", 5_000, "evt-a");
    expect(donations[0]).toMatchObject({ refunded_cents: 8_000, receipt_hold: "refund being reviewed" });
    expect(audits.map((a) => a.action)).toEqual(["donation.refund_review"]);
  });

  it("an admin clears a receipt hold; clearing again changes nothing", async () => {
    donations[0].receipt_hold = "refund being reviewed";
    expect(await clearReceiptHold("d1", "admin-1")).toBe(true);
    expect(donations[0].receipt_hold).toBeNull();
    expect(await clearReceiptHold("d1", "admin-1")).toBe(false);
    expect(audits.map((a) => a.action)).toEqual(["donation.receipt_hold_cleared"]);
  });
});

describe("the message's payment provider must be the gift's (code review 02/12/2026)", () => {
  it("a refund from another provider with the same reference is refused and logged, and changes nothing", async () => {
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    await handleRefund("stitch", "ref-1", 20_000, "evt-x");
    expect(donations[0]).toMatchObject({ status: "paid", refunded_cents: 0, receipt_hold: null });
    expect(voided).toEqual([]);
    expect(notices).toEqual([]);
    expect(audits.map((a) => [a.action, a.entityId])).toEqual([["refund.gateway_mismatch", "evt-x"]]);
    expect(audits[0].details).toMatchObject({ reference: "ref-1", messageGateway: "stitch", giftGateway: "paystack", donationId: "d1" });
  });

  it("a part refund from another provider is refused too, never counted", async () => {
    await handleRefund("stitch", "ref-1", 5_000, "evt-x");
    expect(refundSources.size).toBe(0);
    expect(audits.map((a) => a.action)).toEqual(["refund.gateway_mismatch"]);
  });

  it("a dispute from another provider never holds the gift", async () => {
    await handleDispute("stitch", "ref-1", "opened", null, "evt-x");
    expect(donations[0].receipt_hold).toBeNull();
    expect(audits.map((a) => [a.action, a.entityId])).toEqual([["dispute.gateway_mismatch", "evt-x"], ["donation.dispute_opened", "evt-x"]]);
  });

  it("reverseDonation itself refuses a message from another provider, and logs it", async () => {
    expect(await reverseDonation("d1", "refunded", null, "the payment provider refunded the full amount", { gateway: "stitch" })).toBe("wrong_gateway");
    expect(donations[0].status).toBe("paid");
    expect(audits.map((a) => [a.action, a.entityId])).toEqual([["donation.reverse_wrong_gateway", "d1"]]);
    // The same provider goes through.
    expect(await reverseDonation("d1", "refunded", null, "x", { gateway: "paystack" })).toBe("done");
    expect(donations[0].status).toBe("refunded");
  });
});

describe("the donor is told when an s18A receipt is withdrawn", () => {
  it("each receipt withdrawn because of a refund or chargeback gets one notice, saying why", async () => {
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    await reverseDonation("d1", "charged_back", "admin-1", "marked by an admin");
    expect(notices).toEqual([["rcpt-1", "charged_back"]]);
  });

  it("the donor is told even when the audit log can't be written after the receipt was withdrawn (code review 02/12/2026)", async () => {
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    auditFailsOn = "receipt.voided";
    await expect(reverseDonation("d1", "charged_back", "admin-1", "marked by an admin")).rejects.toThrow(/Audit log/);
    // The receipt was withdrawn, and its notice claimed before the audit write that failed: a retry, which finds the
    // receipt already withdrawn, can no longer lose it.
    expect(notices).toEqual([["rcpt-1", "charged_back"]]);
  });

  it("a repeat that withdraws nothing new sends nothing", async () => {
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    receiptLinks = [];
    await handleRefund("paystack", "ref-1", 20_000, "evt");
    expect(notices).toEqual([["rcpt-1", "refunded"]]);
  });
});

describe("disputes", () => {
  it("never change a donation's status by themselves: held for a person, and kept off s18A receipts while open", async () => {
    await handleDispute("paystack", "ref-1", "opened", null, "evt");
    expect(donations[0].receipt_hold).toBe("dispute open");
    await handleDispute("paystack", "ref-1", "resolved", "declined", "evt");
    expect(donations[0].status).toBe("paid");
    // Who won is for a person to read: the hold stays until they release it.
    expect(donations[0].receipt_hold).toBe("dispute open");
    expect(audits.map((a) => [a.action, a.entityId])).toEqual([["donation.dispute_opened", "d1"], ["donation.dispute_resolved", "d1"]]);
  });

  it("a closed dispute tells the team its outcome and what to do next (payment check, 10/12/2026)", async () => {
    alerts.length = 0;
    await handleDispute("paystack", "ref-1", "resolved", "lost", "evt");
    expect(donations[0].status).toBe("paid");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].subject).toBe("a payment dispute (chargeback) was closed");
    const words = alerts[0].lines.join(" ");
    expect(words).toMatch(/ref-1.*Its outcome: lost/);
    expect(words).toMatch(/mark the gift charged back in Admin, Payments/);
    expect(words).not.toMatch(/stitch|paystack/i);
    alerts.length = 0;
    await handleDispute("paystack", "ref-unknown", "resolved", null, "evt");
    expect(alerts[0].lines.join(" ")).toMatch(/Its outcome: not given\. We could not match it to a donation/);
  });

  it("an open dispute is added to a hold set for another reason, never replaces it, and isn't added twice", async () => {
    donations[0].receipt_hold = "refund being reviewed";
    await handleDispute("paystack", "ref-1", "opened", null, "evt");
    expect(donations[0].receipt_hold).toBe("refund being reviewed; dispute open");
    await handleDispute("paystack", "ref-1", "opened", null, "evt-again");
    expect(donations[0].receipt_hold).toBe("refund being reviewed; dispute open");
  });

  it("releasing a won dispute keeps the gift held for a refund that came in meanwhile (review 20/11/2026)", async () => {
    await handleDispute("paystack", "ref-1", "opened", null, "evt");
    // The provider refunded part of a gift with a contribution: this needs a person, and must outlast the dispute.
    donations[0].total_charged_cents = 22_000;
    await handleRefund("paystack", "ref-1", 3_000, "ev-part", "ZAR");
    expect(donations[0].receipt_hold).toBe("dispute open; refund being reviewed");
    expect(await releaseDisputeHold("d1", "admin-1")).toBe(true);
    expect(donations[0].receipt_hold).toBe("refund being reviewed");
    expect(audits.find((a) => a.action === "donation.receipt_hold_cleared")?.details).toMatchObject({ reason: "dispute open", stillHeldFor: ["refund being reviewed"] });
  });

  it("once a person releases it after a won dispute, the gift may be receipted again (no monthly donation needed)", async () => {
    await handleDispute("paystack", "ref-1", "opened", null, "evt");
    expect(await releaseDisputeHold("d1", "admin-1")).toBe(true);
    expect(donations[0].receipt_hold).toBeNull();
    expect(audits.at(-1)).toMatchObject({ action: "donation.receipt_hold_cleared", entityId: "d1" });
    expect(await releaseDisputeHold("d1", "admin-1")).toBe(false);
  });
});

describe("monthly donations behind a reversed payment", () => {
  beforeEach(() => {
    donations = [gift({ recurring_id: "rec1" })];
    recurring = [{ id: "rec1", status: "active", authorization_encrypted: "card" }];
  });

  it("a chargeback ends the monthly donation and drops the card, so it is never charged again", async () => {
    expect(await reverseDonation("d1", "charged_back", "admin", "the bank reversed it")).toBe("done");
    expect(recurring[0]).toMatchObject({ status: "cancelled", authorization_encrypted: null, ended_reason: "the payment was charged back" });
    expect(audits.map((a) => a.action)).toContain("recurring.cancelled");
  });

  it("a refund leaves the monthly donation running (a goodwill refund is not a dispute)", async () => {
    expect(await reverseDonation("d1", "refunded", null, "refunded")).toBe("done");
    expect(recurring[0].status).toBe("active");
  });

  it("an opened dispute pauses and holds it until a person has looked; a resolved one changes nothing", async () => {
    await handleDispute("paystack", "ref-1", "opened", null, "ev1");
    expect(recurring[0].status).toBe("paused");
    expect(recurring[0].held_reason).toBe("a payment was disputed");
    expect(typeof recurring[0].paused_at).toBe("string");
    expect(donations[0].status).toBe("paid");
    recurring[0].status = "active";
    await handleDispute("paystack", "ref-1", "resolved", "won", "ev2");
    expect(recurring[0].status).toBe("active");
  });

  it("a dispute holds a donation the donor had paused too (keeping when they paused it); a person releases the hold once it is won", async () => {
    recurring[0].status = "paused";
    recurring[0].paused_at = "2026-09-01T08:00:00.000Z";
    await handleDispute("paystack", "ref-1", "opened", null, "ev1");
    expect(recurring[0].held_reason).toBe("a payment was disputed");
    expect(recurring[0].paused_at).toBe("2026-09-01T08:00:00.000Z");
    expect(audits.map((a) => a.action)).toContain("recurring.paused");
    expect(await releaseDisputeHold("d1", "admin-1")).toBe(true);
    expect(recurring[0]).toMatchObject({ status: "paused", held_reason: null });
    expect(await releaseDisputeHold("d1", "admin-1")).toBe(false);
    expect(audits.at(-1)?.action).toBe("recurring.hold_released");
  });

  it("held until Givezy releases it (07/12/2026): Admin's Release clears only the monthly hold, keeps it paused, and is logged", async () => {
    await handleDispute("paystack", "ref-1", "opened", null, "ev1");
    expect(recurring[0]).toMatchObject({ status: "paused", held_reason: "a payment was disputed" });
    // A resolved dispute never releases it by itself.
    await handleDispute("paystack", "ref-1", "resolved", "won", "ev2");
    expect(recurring[0].held_reason).toBe("a payment was disputed");
    expect(await releaseMonthlyHold("rec1", "admin-1")).toBe(true);
    expect(recurring[0]).toMatchObject({ status: "paused", held_reason: null });
    // The gift's own s18A receipt hold is a separate decision.
    expect(donations[0].receipt_hold).toBe("dispute open");
    expect(audits.at(-1)).toMatchObject({ action: "recurring.hold_released", entityId: "rec1", actorUserId: "admin-1" });
    // Pressed twice: nothing more happens and nothing more is logged.
    const logged = audits.length;
    expect(await releaseMonthlyHold("rec1", "admin-1")).toBe(false);
    expect(audits.length).toBe(logged);
  });

  it("a refund in another currency is never matched by its number alone", async () => {
    await handleRefund("paystack", "ref-1", 20_000, "ev3", "USD");
    expect(donations[0].status).toBe("paid");
    expect(donations[0].receipt_hold).toBe("refund being reviewed");
    expect(audits.at(-1)?.action).toBe("donation.refund_review");
    await handleRefund("paystack", "ref-1", 20_000, "ev4", null);
    expect(donations[0].status).toBe("paid");
  });
});

describe("a payment refunded before it was confirmed (review 20/11/2026)", () => {
  it("a person closes it unpaid: logged, never a declined card, and only while it is still waiting", async () => {
    donations = [gift({ status: "pending" })];
    expect(await closeRefundedBeforeConfirm("d1", "admin-1")).toBe("done");
    expect(donations[0].status).toBe("failed");
    expect(audits.map((a) => a.action)).toEqual(["donation.closed_refunded_before_confirm"]);
    // A paid gift is never closed this way (that is "Mark refunded").
    donations = [gift({ status: "paid" })];
    expect(await closeRefundedBeforeConfirm("d1", "admin-1")).toBe("not_pending");
    expect(donations[0].status).toBe("paid");
  });
});

describe("a part refund and receipts issued around it (review 20/11/2026)", () => {
  it("withdraws a receipt issued before the refund, never one issued after it (which already counts what is left)", async () => {
    receiptLinks = [
      { receipt_id: "before", donation_id: "d1", s18a_receipts: { status: "issued", issued_at: "2027-03-01T08:00:00Z" } },
      { receipt_id: "after", donation_id: "d1", s18a_receipts: { status: "issued", issued_at: "2027-03-11T08:00:00Z" } },
    ];
    await recordPartialRefund("d1", 5_000, "admin:entry-1", "admin-1", "test");
    expect(voided).toEqual(["before"]);
  });
});

describe("a held split payment refunded to the donor (code review 27/11/2026)", () => {
  it("closes one still waiting as failed, and logs one already marked failed without changing it", async () => {
    donations = [gift({ status: "pending" })];
    expect(await closeHeldSplit("d1", "admin-1")).toBe("done");
    expect(donations[0].status).toBe("failed");
    expect(audits.map((a) => a.action)).toEqual(["donation.split_closed"]);

    // A monthly try the job had already marked failed: it had no button before; now it is closed, status kept.
    audits.length = 0;
    donations = [gift({ status: "failed" })];
    expect(await closeHeldSplit("d1", "admin-1")).toBe("done");
    expect(donations[0].status).toBe("failed");
    expect(audits.map((a) => a.action)).toEqual(["donation.split_closed"]);
  });

  it("logs the close before changing the row, so a check pressed at the same moment can't overrule it", async () => {
    donations = [gift({ status: "pending" })];
    // What the row said at the moment the close was logged.
    let statusWhenLogged: string | null = null;
    const push = audits.push.bind(audits);
    audits.push = (...a) => ((statusWhenLogged = donations[0].status), push(...a));
    try {
      await closeHeldSplit("d1", "admin-1");
    } finally {
      delete (audits as { push?: unknown }).push;
    }
    expect(statusWhenLogged).toBe("pending");
    expect(donations[0].status).toBe("failed");
  });

  it("never touches a paid, refunded or charged-back gift", async () => {
    for (const status of ["paid", "refunded", "charged_back"]) {
      audits.length = 0;
      donations = [gift({ status })];
      expect(await closeHeldSplit("d1", "admin-1")).toBe("not_held");
      expect(donations[0].status).toBe(status);
      expect(audits).toEqual([]);
    }
  });
});

describe("a lost dispute the provider confirms is marked charged back by itself (Yehuda, 10/12/2026)", () => {
  const lost = (over: Record<string, unknown> = {}) => ({ outcome: "lost" as const, reference: "ref-1", amountCents: 20_000, currency: "ZAR", word: "lost", ...over });

  it("marks the gift charged back, withdraws its receipt, stops its monthly donation and tells the team once", async () => {
    donations = [gift({ recurring_id: "rec1" })];
    recurring = [{ id: "rec1", status: "active", authorization_encrypted: "enc" }];
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    alerts.length = 0;
    await handleDispute("paystack", "ref-1", "resolved", "lost", "evt", lost());
    expect(donations[0].status).toBe("charged_back");
    expect(notices).toEqual([["rcpt-1", "charged_back"]]);
    expect(recurring[0].status).toBe("cancelled");
    expect(alerts.map((a) => a.subject)).toEqual(["a payment dispute (chargeback) was lost"]);
    expect(alerts[0].lines.join(" ")).not.toMatch(/stitch|paystack/i);
    expect(audits.map((a) => a.action)).toContain("donation.dispute_lost_marked");
  });

  it("a repeat after a failed audit write finishes the job without telling the team to do it by hand (the lost email may come twice, never lost)", async () => {
    alerts.length = 0;
    auditFailsOn = "donation.dispute_lost_marked";
    await expect(handleDispute("paystack", "ref-1", "resolved", "lost", "evt", lost())).rejects.toThrow(/Audit log/);
    auditFailsOn = null;
    await handleDispute("paystack", "ref-1", "resolved", "lost", "evt", lost());
    expect(donations[0].status).toBe("charged_back");
    expect(alerts.map((a) => a.subject)).toEqual(["a payment dispute (chargeback) was lost", "a payment dispute (chargeback) was lost"]);
    expect(alerts[1].lines.join(" ")).toMatch(/already marked charged back/);
    expect(alerts.flatMap((a) => a.lines).join(" ")).not.toMatch(/mark the gift charged back in Admin/);
  });

  it("a retry whose lookup fails still finishes withdrawing the receipt of a gift an earlier try marked (review 10/12/2026)", async () => {
    // The first try marked the gift, then failed before the receipt was withdrawn.
    donations = [gift({ status: "charged_back" })];
    receiptLinks = [{ receipt_id: "rcpt-1", donation_id: "d1" }];
    await handleDispute("paystack", "ref-1", "resolved", "lost", "evt", null);
    expect(notices).toEqual([["rcpt-1", "charged_back"]]);
    expect(donations[0].status).toBe("charged_back");
  });

  it("a gift already charged back whose dispute then closes as won: the team is asked to check it, nothing claims it was lost", async () => {
    donations = [gift({ status: "charged_back" })];
    alerts.length = 0;
    await handleDispute("paystack", "ref-1", "resolved", "won", "evt", lost({ outcome: "other", word: "won" }));
    expect(donations[0].status).toBe("charged_back");
    expect(alerts.map((a) => a.subject)).toEqual(["a payment dispute (chargeback) was closed"]);
    const words = alerts[0].lines.join(" ");
    expect(words).toMatch(/Its outcome: won\. The gift is already marked charged back here/);
    expect(words).toMatch(/marked charged back by mistake/);
    expect(words).not.toMatch(/release the hold/);
    expect(audits.filter((a) => a.action === "donation.charged_back").map((a) => a.details?.how)).toEqual(["finishing the follow-up of a gift already marked charged back"]);
  });

  it("the provider says lost but the gift isn't paid any more: left with a person, and the reason logged", async () => {
    donations = [gift({ status: "refunded" })];
    // (The guards refuse a refunded gift before any change is tried.)
    await handleDispute("paystack", "ref-1", "resolved", "lost", "evt", lost());
    expect(audits.find((a) => a.action === "donation.dispute_left_for_person")?.details).toMatchObject({ why: "gift_not_paid" });
  });

  const leftWithPerson: [string, ReturnType<typeof lost> | null, Partial<Donation>][] = [
    ["not looked up", null, {}],
    ["won", lost({ outcome: "other", word: "won" }), {}],
    ["about another payment", lost({ reference: "ref-2" }), {}],
    ["part of the amount", lost({ amountCents: 10_000 }), {}],
    ["no amount", lost({ amountCents: null }), {}],
    ["more than was charged", lost({ amountCents: 30_000 }), {}],
    ["another currency", lost({ currency: "USD" }), {}],
    ["no currency", lost({ currency: null }), {}],
    ["a gift already refunded", lost(), { status: "refunded" }],
    ["a gift with a part refund on it", lost(), { refunded_cents: 5_000 }],
  ];
  for (const [what, finding, over] of leftWithPerson) {
    it(`is left with a person: ${what}`, async () => {
      donations = [gift(over)];
      const before = donations[0].status;
      alerts.length = 0;
      await handleDispute("paystack", "ref-1", "resolved", "lost", "evt", finding);
      expect(donations[0].status).toBe(before);
      expect(alerts.map((a) => a.subject)).toEqual(["a payment dispute (chargeback) was closed"]);
      expect(alerts[0].lines.join(" ")).toMatch(/mark the gift charged back in Admin, Payments/);
      if (finding) expect(audits.find((a) => a.action === "donation.dispute_left_for_person")?.details).toMatchObject({ reference: "ref-1" });
    });
  }

  it("a lost dispute signed by another provider never touches the gift", async () => {
    alerts.length = 0;
    await handleDispute("stitch", "ref-1", "resolved", "lost", "evt", lost());
    expect(donations[0].status).toBe("paid");
    expect(alerts.map((a) => a.subject)).toEqual(["a payment dispute (chargeback) was closed"]);
  });

  it("an opened dispute is never marked, whatever the lookup says", async () => {
    await handleDispute("paystack", "ref-1", "opened", null, "evt", lost());
    expect(donations[0].status).toBe("paid");
  });

  it("the guards name why (a person reads it in the log)", () => {
    const paid = { status: "paid", total_charged_cents: 20_000, refunded_cents: 0 };
    expect(lostDisputeGuards(paid, "ref-1", lost())).toBe("ok");
    expect(lostDisputeGuards({ ...paid, status: "charged_back" }, "ref-1", lost())).toBe("ok");
    expect(lostDisputeGuards({ ...paid, status: "pending" }, "ref-1", lost())).toBe("gift_not_paid");
    expect(lostDisputeGuards(paid, "ref-1", lost({ amountCents: 19_999 }))).toBe("not_whole_amount");
    expect(lostDisputeGuards(paid, "ref-1", null)).toBe("not_looked_up");
  });
});
