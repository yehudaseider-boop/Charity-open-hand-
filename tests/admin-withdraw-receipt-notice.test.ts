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
vi.mock("@/lib/receipts/withdrawal-notice", () => ({
  notifyReceiptWithdrawn: async (id: string, why: string) => (told.push([id, why]), "sent"),
  sendWithdrawalNoticeAgain: async () => "sent",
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
const { voidReceipt } = await import("@/app/admin/receipts/actions");

describe("Withdraw receipt", () => {
  it("tells the donor even when the audit write after the withdrawal fails", async () => {
    const f = new FormData();
    f.set("reason", "Wrong address on it");
    await expect(voidReceipt(ID, { ok: false }, f)).rejects.toThrow(/Audit log/);
    expect(told).toEqual([[ID, "by_hand"]]);
  });
});
