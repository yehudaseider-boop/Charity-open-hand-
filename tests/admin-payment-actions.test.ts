/**
 * Admin, Payments: every button says what happened (code review 02/12/2026). Each action ends on the page with a
 * plain outcome (what was done, or why nothing was, and what next), never a silent reload. The words come from a
 * fixed list keyed by the address, so nothing typed into the address is ever shown.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const redirected: string[] = [];
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirected.push(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin-1" }) }));

let reverse: string | Error = "done";
let released = true;
let monthlyReleased = true;
let closedEarly: "done" | "not_pending" = "done";
let cleared = true;
let splitClosed: "done" | "not_held" = "done";
let confirmed = "paid";
let row: Record<string, unknown> | null = { gateway_ref: "ref", status: "pending" };
vi.mock("@/lib/donations/reverse", () => ({
  reverseDonation: async () => {
    if (reverse instanceof Error) throw reverse;
    return reverse;
  },
  releaseDisputeHold: async () => released,
  releaseMonthlyHold: async () => monthlyReleased,
  closeRefundedBeforeConfirm: async () => closedEarly,
  clearReceiptHold: async () => cleared,
  closeHeldSplit: async () => splitClosed,
  recordPartialRefund: async () => "done",
  refundsOnGift: async () => [],
  sameAmountRefunds: async () => ({ provider: 0, person: 0 }),
}));
vi.mock("@/lib/donations/confirm", () => ({ confirmPayment: async () => confirmed }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      if (t === "audit_log") {
        const q = { select: () => q, in: () => q, eq: async () => ({ count: 0, error: null }) };
        return q;
      }
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: row, error: null }) };
      return q;
    },
  }),
}));

const actions = await import("@/app/admin/payments/actions");
const { paymentActionNotice } = await import("@/lib/admin/payment-action-notice");

const ID = "6f1c2a52-3b7e-4d0a-9c41-2f6e8d5b7a10";
async function press(run: () => Promise<unknown>) {
  redirected.length = 0;
  await run().catch((e: Error) => {
    if (e.message !== "NEXT_REDIRECT") throw e;
  });
  expect(redirected).toHaveLength(1);
  const url = new URL(redirected[0], "https://x.test");
  expect(url.pathname).toBe("/admin/payments");
  return { key: url.searchParams.get("done"), d: url.searchParams.get("d") };
}

beforeEach(() => {
  reverse = "done";
  released = true;
  monthlyReleased = true;
  closedEarly = "done";
  cleared = true;
  splitClosed = "done";
  confirmed = "paid";
  row = { gateway_ref: "ref", status: "pending" };
});

describe("each button ends with what happened", () => {
  it("marking refunded or charged back says so, and says when nothing changed", async () => {
    expect(await press(() => actions.markDonation(ID, "refunded"))).toEqual({ key: "refunded", d: "6f1c2a52" });
    expect((await press(() => actions.markDonation(ID, "charged_back"))).key).toBe("charged_back");
    reverse = "already";
    expect((await press(() => actions.markDonation(ID, "refunded"))).key).toBe("refunded_already");
    reverse = "not_paid";
    expect((await press(() => actions.markDonation(ID, "refunded"))).key).toBe("not_paid");
    reverse = "not_found";
    expect((await press(() => actions.markDonation(ID, "refunded"))).key).toBe("not_found");
  });
  it("a broken link or a failure on our side is said too, never a silent reload", async () => {
    expect((await press(() => actions.markDonation("nope", "refunded"))).key).toBe("out_of_date");
    reverse = new Error("database down");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await press(() => actions.markDonation(ID, "refunded"))).key).toBe("error");
  });
  it("releasing a dispute hold, closing early, clearing a hold", async () => {
    expect((await press(() => actions.releaseHold(ID))).key).toBe("hold_released");
    released = false;
    expect((await press(() => actions.releaseHold(ID))).key).toBe("no_dispute_hold");
    expect((await press(() => actions.closeRefundedEarly(ID))).key).toBe("closed_unpaid");
    closedEarly = "not_pending";
    expect((await press(() => actions.closeRefundedEarly(ID))).key).toBe("not_waiting");
    expect((await press(() => actions.clearHold(ID))).key).toBe("hold_cleared");
    cleared = false;
    expect((await press(() => actions.clearHold(ID))).key).toBe("no_hold");
  });
  it("releasing a monthly donation held for a dispute (07/12/2026): it stays paused and the donor may resume it", async () => {
    expect((await press(() => actions.releaseMonthly(ID))).key).toBe("monthly_released");
    expect(paymentActionNotice("monthly_released", "6f1c2a52")?.text).toMatch(/stays paused and nothing is charged.*resume/);
    monthlyReleased = false;
    expect((await press(() => actions.releaseMonthly(ID))).key).toBe("no_monthly_hold");
    expect((await press(() => actions.releaseMonthly("nope"))).key).toBe("out_of_date");
  });
  it("the split check: marked paid, or why not", async () => {
    expect((await press(() => actions.acceptSplit(ID))).key).toBe("split_paid");
    confirmed = "pending";
    expect((await press(() => actions.acceptSplit(ID))).key).toBe("split_pending");
    confirmed = "failed";
    expect((await press(() => actions.acceptSplit(ID))).key).toBe("split_failed");
    row = { gateway_ref: "ref", status: "paid" };
    expect((await press(() => actions.acceptSplit(ID))).key).toBe("split_handled");
    row = null;
    expect((await press(() => actions.acceptSplit(ID))).key).toBe("not_found");
    expect((await press(() => actions.closeSplit(ID))).key).toBe("split_closed");
    splitClosed = "not_held";
    expect((await press(() => actions.closeSplit(ID))).key).toBe("split_handled");
  });
});

describe("the words on the page", () => {
  it("says what happened and what next, naming the donation", () => {
    const n = paymentActionNotice("refunded", "6f1c2a52");
    expect(n?.tone).toBe("success");
    expect(n?.text).toMatch(/Donation 6f1c2a52 is marked refunded/);
    expect(n?.text).toMatch(/Receipts/);
    expect(paymentActionNotice("error", "6f1c2a52")?.tone).toBe("danger");
    expect(paymentActionNotice("not_paid", "6f1c2a52")?.text).toMatch(/nothing was changed/i);
  });
  it("every outcome an action can send has words", () => {
    for (const k of ["refunded", "refunded_already", "charged_back", "charged_back_already", "not_paid", "not_found", "hold_released", "no_dispute_hold", "monthly_released", "no_monthly_hold", "closed_unpaid", "not_waiting", "hold_cleared", "no_hold", "split_paid", "split_pending", "split_failed", "split_review", "split_reversed", "split_handled", "split_closed", "out_of_date", "error"]) {
      expect(paymentActionNotice(k, "6f1c2a52"), k).not.toBeNull();
    }
  });
  it("shows nothing for anything else in the address, and never repeats what was typed there", () => {
    expect(paymentActionNotice("<script>", "6f1c2a52")).toBeNull();
    expect(paymentActionNotice(undefined, undefined)).toBeNull();
    expect(paymentActionNotice("refunded", "<b>evil</b>")?.text).not.toContain("evil");
  });
});
