/**
 * Every s18A receipt action on the charity's Receipts page asks receiptRefusal (the charity's own team only), never the
 * looser refusal() under which a Givezy admin counts as an owner (review 05/12/2026). Withdrawing an approval is the
 * charity's decision too, so it follows the same rule as approving.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const touched: string[] = [];
const TEAM_ONLY = "s18A receipts are approved by someone on the charity's own team. Nothing was changed.";

vi.mock("@/lib/charity/team", () => ({
  // A Givezy admin: counts as an owner for everything else, but isn't on this charity's team.
  viewerCan: async () => true,
  refusal: async () => null,
  receiptRefusal: async () => TEAM_ONLY,
  viewerChecksReceipts: async () => ({ ok: false, givezy: true }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, refresh: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("@/lib/auth", () => ({ requireViewer: async () => ({ userId: "givezy-admin" }) }));
vi.mock("@/lib/charity/queries", () => ({
  loadCharityForManager: async () => ({ charity: { id: "c1", status: "approved" }, priv: { contact_phone: null, contact_email: null } }),
}));
vi.mock("@/lib/charities", () => ({ canIssue18a: () => true }));
vi.mock("@/lib/charity/charity-actions", () => ({ recordAction: async () => (touched.push("recordAction"), "act1") }));
const touch = (name: string) => async () => {
  touched.push(name);
  return { ok: true };
};
vi.mock("@/lib/receipts/review-store", () => ({
  approveCertificate: touch("approveCertificate"),
  declineCertificate: touch("declineCertificate"),
  reopenCertificate: touch("reopenCertificate"),
  editCertificate: touch("editCertificate"),
  reviewFailureText: () => "x",
}));
vi.mock("@/lib/receipts/runs", () => ({ approveRun: touch("approveRun"), cancelRun: touch("cancelRun"), closedTaxYears: () => [2027] }));

const a = await import("@/app/charity-admin/[id]/receipts/actions");
const f = new FormData();

beforeEach(() => {
  touched.length = 0;
});

describe("the charity's s18A receipt actions", () => {
  it("each refuses a Givezy admin with the team-only words, changing nothing", async () => {
    const runs: [string, () => Promise<unknown>][] = [
      ["approveReceipts", () => a.approveReceipts("c1", 2027, "fp", { ok: false }, f)],
      ["withdrawReceipts", () => a.withdrawReceipts("c1", "run1", { ok: false }, f)],
      ["approveCertificateAction", () => a.approveCertificateAction("c1", 2027, "k1", { ok: false }, f)],
      ["declineCertificateAction", () => a.declineCertificateAction("c1", 2027, "k1", { ok: false }, f)],
      ["reopenCertificateAction", () => a.reopenCertificateAction("c1", 2027, "k1", { ok: false }, f)],
      ["editCertificateAction", () => a.editCertificateAction("c1", 2027, "k1", { ok: false }, f)],
    ];
    for (const [, run] of runs) expect(await run()).toEqual({ ok: false, message: TEAM_ONLY });
    expect(touched).toEqual([]);
    // Every exported action is in the list above, so a new one can't skip the check unnoticed.
    expect(Object.keys(a).sort()).toEqual(runs.map(([n]) => n).sort());
  });

  it("the file never uses the looser refusal()", () => {
    const src = readFileSync("src/app/charity-admin/[id]/receipts/actions.ts", "utf8");
    expect(src).not.toMatch(/[^A-Za-z]refusal\(/);
  });
});
