/**
 * The Details on s18A receipts box on a charity's Admin page (06/12/2026): shown for an approved or suspended charity
 * only, says what a correction affects, and after a save says what changed and whether the charity was told.
 * The database and the page's other parts are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
vi.mock("@/app/admin/charities/[id]/actions", () => Object.fromEntries(["addCharityAdmin", "adminUploadDocument", "approveCharity", "makeCharityOwner", "removeCharityAdmin", "resetSecondStep", "setUpReceipts", "connectToGateway", "reinstateCharity", "rejectCharity", "changeBankDetails", "correctReceiptDetails", "recheckBank", "revealBankAccount", "revokeS18a", "suspendCharity"].map((n) => [n, async () => ({ ok: true })])));
vi.mock("@/lib/charity/bank-check", () => ({ loadBankCheck: async () => null, bankCheckLines: () => ({ tone: "neutral", headline: "Not checked", points: [] }) }));
vi.mock("@/lib/charity/same-number", () => ({ charitiesWithSameNumber: async () => [] }));
vi.mock("@/lib/charity/submission-version", () => ({ readSubmissionVersion: async () => ({ version: "v1" }) }));
vi.mock("@/lib/gateway", () => ({ getGateway: () => ({ name: "test" }) }));

const CHARITY = "11111111-1111-1111-1111-111111111111";
let charity: Record<string, unknown>;
let history: Record<string, unknown>[];
vi.mock("@/lib/charity/queries", () => ({
  loadCharityForManager: async () => ({ charity, priv: { contact_email: "office@meals.example.co.za" }, documents: [] }),
  publicImageUrl: () => null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => unknown) =>
        Promise.resolve(
          table === "audit_log" ? { data: history, error: null } : table === "s18a_receipts" ? { data: null, count: 3, error: null } : { data: [], error: null },
        ).then(ok);
      return q;
    },
  }),
}));

const { default: Page } = await import("@/app/admin/charities/[id]/page");
const render = async (search: Record<string, string> = {}) =>
  renderToStaticMarkup(await Page({ params: Promise.resolve({ id: CHARITY }), searchParams: Promise.resolve(search) } as never));

beforeEach(() => {
  charity = {
    id: CHARITY, slug: "meals", name_en: "Meals Fund", status: "approved", is_s18a: true, is_verified: true, mandate_signed_at: "2026-03-09T00:00:00+02:00",
    legal_name_en: "Meals Fund NPC", npo_number: "123-456 NPO", pbo_number: "930012345", s18a_reference: "930012345",
    address_line1: "12 Main Road", address_line2: null, suburb: "Sea Point", city: "Cape Town", postal_code: "8005",
    gateway: "test", gateway_subaccount_ref: "ACCT_1", rejection_reason: null,
  };
  history = [];
});

describe("the Details on s18A receipts box", () => {
  it("shows for an approved or suspended charity, with what a correction affects", async () => {
    for (const status of ["approved", "suspended"]) {
      charity.status = status;
      const html = await render();
      expect(html).toContain("Details on s18A receipts");
      expect(html).toContain("The 3 s18A receipts already issued are not changed: each keeps the details it was issued with.");
      expect(html).toContain("Save the corrected details");
    }
  });

  it("is not shown for an application (it is sent back for changes instead)", async () => {
    for (const status of ["pending_review", "draft", "rejected"]) {
      charity.status = status;
      expect(await render()).not.toContain("Details on s18A receipts");
    }
  });

  it("after a save, says what changed, whether the charity was told, and what next", async () => {
    history = [{
      id: "a1", action: "charity.receipt_details_corrected", created_at: "2026-12-06T08:04:00Z",
      details: { changes: { address_line1: { from: "12 Mian Road", to: "12 Main Road" } }, checked_against: "CIPC certificate" },
    }];
    const html = await render({ corrected: "not-emailed" });
    expect(html).toContain("Saved on 06/12/2026 10:04. The details on s18A receipts were corrected:");
    expect(html).toContain("Street address: now &quot;12 Main Road&quot; (was &quot;12 Mian Road&quot;)");
    expect(html).toContain("We couldn&#x27;t email the charity, so please tell them what changed.");
    expect(html).toContain("What next: to undo a correction, correct the details again below.");
    // An address that isn't one of ours shows nothing.
    expect(await render({ corrected: "<b>hello</b>" })).not.toContain("Saved on");
  });
});
