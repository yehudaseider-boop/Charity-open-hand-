/**
 * Code review 02/12/2026: Admin "Withdraw receipt" claims the donor's email straight after the receipt is withdrawn,
 * before the audit write, so an audit failure (logAudit throws) never loses it. Stand-ins for the database and email.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "11111111-1111-4111-8111-111111111111" }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => { throw new Error("Audit log write failed: test"); } }));
vi.mock("@/lib/receipts/runs", () => ({}));
const told: [string, string][] = [];
let againAnswer = "sent";
let notice: { status: string; lastError: string | null } | null = null;
vi.mock("@/lib/receipts/withdrawal-notice", () => ({
  notifyReceiptWithdrawn: async (id: string, why: string) => (told.push([id, why]), "sent"),
  sendWithdrawalNoticeAgain: async () => againAnswer,
  withdrawalNotices: async (ids: string[]) => new Map(notice ? [[ids[0], { receiptId: ids[0], sentAt: null, stuck: false, ...notice }]] : []),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const q: Record<string, unknown> = {
      update: () => q,
      eq: () => q,
      select: async () => ({ data: [{ id: ID, details: { receipt_reference: "NMF-2027-0001" } }], error: null }),
    };
    return { from: () => q };
  },
}));

const ID = "22222222-2222-4222-8222-222222222222";
const { resendWithdrawalNotice, voidReceipt } = await import("@/app/admin/receipts/actions");

describe("Withdraw receipt", () => {
  it("tells the donor even when the audit write after the withdrawal fails", async () => {
    const f = new FormData();
    f.set("reason", "Wrong address on it");
    await expect(voidReceipt(ID, { ok: false }, f)).rejects.toThrow(/Audit log/);
    expect(told).toEqual([[ID, "by_hand"]]);
  });
});

describe("Send the email again", () => {
  it("never says the email has gone when it was skipped: it says why nothing was sent (review 05/12/2026)", async () => {
    againAnswer = "already";
    notice = { status: "skipped", lastError: "no email address to send to (none given, or the donor's details were erased)" };
    expect(await resendWithdrawalNotice(ID, { ok: false }, new FormData())).toEqual({
      ok: false,
      message: "The donor can't be emailed: no email address to send to (none given, or the donor's details were erased). Nothing more was sent.",
    });
    notice = { status: "sent", lastError: null };
    expect(await resendWithdrawalNotice(ID, { ok: false }, new FormData())).toEqual({ ok: false, message: "This email has already gone, or is being sent right now. Nothing more was sent." });
  });
});
