/**
 * Code review 02/12/2026: before Givezy signs off a charity's s18A receipt list, Admin, s18A receipts shows the gifts
 * the charity recorded by hand (EFT, cash and so on) apart from the gifts paid online, with how many, the total, how
 * they came in and who recorded them, and each gift with its proof (every one needs proof since 02/12/2026). The
 * database is a stand-in.
 */
import { describe, expect, it, vi } from "vitest";
import type { CharityRow } from "@/lib/receipts/details";
import { giftSources, type PlanCharity, type PlanDonation } from "@/lib/receipts/plan";

vi.mock("server-only", () => ({}));

const gift = (id: string, o: Partial<PlanDonation> = {}): PlanDonation => ({
  id, charityId: "c1", donorId: `u-${id}`, donorIdentity: "", taxYear: 2027, amountCents: 50_000, status: "paid", wants18a: true, paidAt: "2026-06-01T10:00:00Z", ...o,
});

describe("where the gifts on a list came from", () => {
  const donations = [
    gift("g1"),
    gift("g2", { amountCents: 20_000, refundedCents: 5_000 }),
    gift("h1", { recordedMethod: "eft", recordedBy: "staff-a", amountCents: 100_000 }),
    gift("h2", { recordedMethod: "cash", recordedBy: "staff-a", amountCents: 30_000 }),
    gift("h3", { recordedMethod: "eft", recordedBy: "staff-b", amountCents: 70_000 }),
    gift("h4", { recordedMethod: "eft", recordedBy: null, amountCents: 1_000 }),
    gift("d1", { recordedMethod: "cash", recordedBy: "staff-b", amountCents: 999_000 }),
  ];
  const receipts = [
    { donationIds: ["g1", "h1"], status: "approved" },
    { donationIds: ["g2", "h2", "h3"], status: "to_check" },
    { donationIds: ["h4"] },
    // A declined certificate is not issued, so it isn't counted.
    { donationIds: ["d1"], status: "declined" },
  ];

  it("splits online gifts from hand-recorded ones, counting what the receipts will count", () => {
    const s = giftSources(receipts, donations);
    expect(s.online).toEqual({ count: 2, totalCents: 65_000 });
    expect(s.byHand.count).toBe(4);
    expect(s.byHand.totalCents).toBe(201_000);
  });

  it("says how they came in and who recorded them, biggest first", () => {
    const s = giftSources(receipts, donations);
    expect(s.byHand.methods).toEqual([
      { method: "eft", label: "EFT (bank transfer)", count: 3, totalCents: 171_000 },
      { method: "cash", label: "Cash", count: 1, totalCents: 30_000 },
    ]);
    expect(s.byHand.recorders).toEqual([
      { userId: "staff-a", count: 2, totalCents: 130_000 },
      { userId: "staff-b", count: 1, totalCents: 70_000 },
      { userId: null, count: 1, totalCents: 1_000 },
    ]);
  });

  it("nothing recorded by hand: an empty part, never left out", () => {
    expect(giftSources([{ donationIds: ["g1"] }], donations).byHand).toEqual({ count: 0, totalCents: 0, methods: [], recorders: [], gifts: [] });
  });
});

// --- loadPlan gives Admin the same, with the recorders' names ------------------------------------------------------

const charity: PlanCharity & CharityRow = {
  id: "c1", isS18a: true, mandateSignedAt: "2026-04-01T00:00:00+02:00", s18aPeriods: [{ startedAt: "2026-04-01T00:00:00+02:00", endedAt: null }], quickgive_code: "NMF",
  legal_name_en: "Northcliff Meals Fund NPC", npo_number: "1", pbo_number: "930012345", s18a_reference: "18A/1",
  address_line1: "1 Main Road", address_line2: null, suburb: null, city: "Johannesburg", postal_code: "2192",
};
const planGifts = [gift("g1"), gift("h1", { recordedMethod: "eft", recordedBy: "staff-a" }), gift("h2", { recordedMethod: "cash", recordedBy: "staff-gone" })];
vi.mock("@/lib/receipts/store", () => ({
  supabaseReceiptStore: () => ({
    listDonations: async () => planGifts,
    listCharities: async () => [charity],
    receiptedDonationIds: async () => new Set<string>(),
    listDecisions: async () => [],
  }),
}));
function query(table: string) {
  let ids: string[] = [];
  const answer = () => {
    if (table === "donations") return { data: ids.map((id) => ({ id, paid_at: "2026-06-01T10:00:00Z", donation_checkout_details: { donor_type: "individual", first_name: "Ann", last_name: id, organisation_name: null } })), error: null };
    if (table === "profiles") return { data: ids.filter((id) => id === "staff-a").map((id) => ({ id, full_name: "Naledi Dube", email: "naledi@example.org" })), error: null };
    return { data: null, error: null };
  };
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order", "range"]) b[m] = () => b;
  b.in = (_c: string, v: string[]) => ((ids = v), b);
  b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(answer()).then(res, rej);
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));

describe("the plan Admin reads before signing off", () => {
  it("carries the hand-recorded gifts with each recorder's name (or that the account is gone)", async () => {
    const { loadPlan } = await import("@/lib/receipts/runs");
    const plan = await loadPlan("c1", 2027);
    expect(plan.sources.online).toEqual({ count: 1, totalCents: 50_000 });
    expect(plan.sources.byHand).toMatchObject({ count: 2, totalCents: 100_000 });
    expect(plan.sources.byHand.recorders).toEqual([
      { userId: "staff-a", name: "Naledi Dube", count: 1, totalCents: 50_000 },
      { userId: "staff-gone", name: "an account no longer on Givezy", count: 1, totalCents: 50_000 },
    ]);
    // Each gift, to open its proof before signing off (02/12/2026).
    expect(plan.sources.byHand.gifts.map((g) => [g.id, g.donorName, g.recorderName, g.proofs])).toEqual([
      ["h1", "Ann h1", "Naledi Dube", []],
      ["h2", "Ann h2", "an account no longer on Givezy", []],
    ]);
  });
});
