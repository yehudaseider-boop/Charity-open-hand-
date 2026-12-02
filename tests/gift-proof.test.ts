/**
 * Proof for gifts a charity records by hand (Yehuda, 02/12/2026): every such gift that asks for an s18A receipt waits
 * until the charity adds proof (a deposit slip, EFT confirmation or bank statement line), whatever the amount. The words
 * the charity and Givezy see, the checks on what is uploaded and chosen, and the receipt planning rule.
 */
import { describe, expect, it } from "vitest";
import {
  checkChosenGifts,
  checkNotAcceptedNote,
  coveredByProof,
  proofFileProblem,
  PROOF_COVER_ADVICE,
  proofWaitingMessage,
} from "@/lib/charity/gift-proof";
import { giftSources, planReceipts, type PlanCharity, type PlanDonation } from "@/lib/receipts/plan";
import { ADMIN_LEFT_OUT_WORDS, CHARITY_LEFT_OUT_WORDS, groupLeftOut, LEFT_OUT_REASONS } from "@/lib/receipts/left-out";
import { leftOutText } from "@/lib/receipts/issue";
import { describeDone, describeUndone, pageOf } from "@/lib/charity/done";

describe("the message where the charity manages receipts and recorded gifts", () => {
  it("says how many gifts and why, in plain words", () => {
    expect(proofWaitingMessage(3)).toBe("Add proof for these 3 gifts so they can go on s18A receipts.");
    expect(proofWaitingMessage(1)).toBe("Add proof for this gift so it can go on an s18A receipt.");
    expect(proofWaitingMessage(1_250)).toBe("Add proof for these 1 250 gifts so they can go on s18A receipts.");
  });
  it("nothing waiting: no message", () => {
    expect(proofWaitingMessage(0)).toBe("");
  });
  it("asks them to cover other people's payments before uploading, without exclamation marks", () => {
    expect(PROOF_COVER_ADVICE).toMatch(/cover or crop out/i);
    expect(PROOF_COVER_ADVICE).toMatch(/other people/);
    expect(PROOF_COVER_ADVICE).not.toMatch(/!/);
  });
});

describe("which proof counts", () => {
  it("a gift is covered while one of its documents isn't marked not accepted", () => {
    expect(coveredByProof([])).toBe(false);
    expect(coveredByProof(["not_accepted"])).toBe(false);
    expect(coveredByProof(["not_accepted", "submitted"])).toBe(true);
  });
});

describe("the file the charity uploads", () => {
  it("a PDF, JPG or PNG of at most 4 MB", () => {
    expect(proofFileProblem({ size: 0, type: "application/pdf" })).toBe("Choose a file");
    expect(proofFileProblem({ size: 5 * 1024 * 1024, type: "application/pdf" })).toBe("Files must be 4 MB or smaller");
    expect(proofFileProblem({ size: 1000, type: "image/gif" })).toBe("Upload a PDF, JPG or PNG");
    expect(proofFileProblem({ size: 1000, type: "image/png" })).toBeNull();
    expect(proofFileProblem({ size: 4 * 1024 * 1024, type: "image/jpeg" })).toBeNull();
  });
});

describe("the gifts a document covers", () => {
  const allowed = new Set(["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"]);
  it("at least one, each one of this charity's own hand-recorded gifts, once", () => {
    expect(checkChosenGifts([], allowed)).toEqual({ ok: false, message: "Choose the gifts this document is proof for." });
    expect(checkChosenGifts(["11111111-1111-1111-1111-111111111111", "11111111-1111-1111-1111-111111111111"], allowed)).toEqual({ ok: true, ids: ["11111111-1111-1111-1111-111111111111"] });
    expect(checkChosenGifts(["33333333-3333-3333-3333-333333333333"], allowed)).toMatchObject({ ok: false });
    expect(checkChosenGifts(["not an id"], allowed)).toMatchObject({ ok: false });
  });
});

describe("Givezy's note when proof isn't accepted", () => {
  it("is needed, short, and kept as typed (trimmed)", () => {
    expect(checkNotAcceptedNote("")).toEqual({ ok: false, message: "Say in a few words why, so the charity knows what to send instead" });
    expect(checkNotAcceptedNote("  The slip shows R400, not R500  ")).toEqual({ ok: true, note: "The slip shows R400, not R500" });
    expect(checkNotAcceptedNote("x".repeat(301))).toEqual({ ok: false, message: "Keep it to 300 characters or fewer" });
  });
});

// --- The receipt rule ---------------------------------------------------------------------------------------------

const charity: PlanCharity = { id: "c1", isS18a: true, mandateSignedAt: "2025-01-01T00:00:00+02:00", s18aPeriods: [{ startedAt: "2025-01-01T00:00:00+02:00", endedAt: null }] };
const gift = (id: string, o: Partial<PlanDonation> = {}): PlanDonation => ({
  id, charityId: "c1", donorId: `u-${id}`, donorIdentity: "", taxYear: 2027, amountCents: 50_000, status: "paid", wants18a: true, paidAt: "2026-06-01T10:00:00Z", ...o,
});

describe("planning the year's s18A receipts", () => {
  it("leaves out a hand-recorded gift without proof, whatever the amount; it waits", () => {
    const donations = [
      gift("online"),
      gift("small", { recordedMethod: "cash", amountCents: 100, proofMissing: true }),
      gift("big", { recordedMethod: "eft", amountCents: 10_000_000, proofMissing: true }),
      gift("proven", { recordedMethod: "eft", proofMissing: false }),
    ];
    const plan = planReceipts({ taxYear: 2027, donations, charities: [charity], alreadyReceipted: new Set() });
    expect(plan.receipts.flatMap((r) => r.donationIds).sort()).toEqual(["online", "proven"]);
    expect(plan.skipped).toEqual([
      { donationId: "small", reason: "proof_missing" },
      { donationId: "big", reason: "proof_missing" },
    ]);
  });

  it("a gift that could never be receipted isn't said to be waiting for proof", () => {
    const plan = planReceipts({
      taxYear: 2027,
      donations: [gift("early", { recordedMethod: "eft", proofMissing: true, paidAt: "2024-06-01T10:00:00Z" })],
      charities: [charity],
      alreadyReceipted: new Set(),
    });
    expect(plan.skipped).toEqual([{ donationId: "early", reason: "mandate_after_payment" }]);
  });

  it("the waiting gifts are listed first for the charity and for Givezy, with what to do", () => {
    expect(LEFT_OUT_REASONS[0]).toBe("proof_missing");
    expect(CHARITY_LEFT_OUT_WORDS.proof_missing.what).toBe("Recorded by hand, waiting for proof");
    expect(CHARITY_LEFT_OUT_WORDS.proof_missing.next).toMatch(/Add proof/);
    expect(ADMIN_LEFT_OUT_WORDS.proof_missing).toMatch(/proof/);
    const groups = groupLeftOut([{ donationId: "a", reason: "proof_missing" }], [gift("a", { amountCents: 125_000 })]);
    expect(groups).toEqual([{ reason: "proof_missing", donationIds: ["a"], amountCents: 125_000 }]);
    expect(leftOutText({ skippedByReason: { proof_missing: 2 }, checkIdentities: [] })).toMatch(/^Left out for you to look at: 2 gifts recorded by hand/);
  });

  it("Admin's list of hand-recorded gifts names each one, to open its proof", () => {
    const s = giftSources([{ donationIds: ["h1", "g1"] }], [gift("g1"), gift("h1", { recordedMethod: "eft", recordedBy: "staff-a", amountCents: 70_000 })]);
    expect(s.byHand.gifts).toEqual([{ id: "h1", method: "eft", label: "EFT (bank transfer)", amountCents: 70_000, recordedBy: "staff-a" }]);
  });
});

// --- What just happened, on the dashboard ---------------------------------------------------------------------------

describe("the dashboard's panel after recording a gift or adding proof", () => {
  const c = { base: "/charity-admin/c1", publicUrl: null, approved: true };
  it("an s18A gift without proof says it waits, and the next step is to add it", () => {
    const d = describeDone("gift_recorded", { amount: "R500", name: "Thandi Mokoena", date: "05/03/2026", s18a: true, giftId: "g1" }, c);
    expect(d.what).toMatch(/goes on their s18A receipt once you add proof/);
    expect(d.next).toEqual({ label: "Add proof for this gift", href: "/charity-admin/c1/donations/proof?gift=g1" });
  });
  it("with proof chosen, says so; a file that didn't upload is said plainly", () => {
    expect(describeDone("gift_recorded", { amount: "R500", date: "05/03/2026", s18a: true, proof: "added", proofFile: "slip.pdf" }, c).what).toMatch(/with your proof "slip.pdf"/);
    expect(describeDone("gift_recorded", { amount: "R500", date: "05/03/2026", s18a: true, proof: "failed" }, c).what).toMatch(/didn't upload, so it wasn't added/);
  });
  it("proof added: how many gifts, and the others still waiting", () => {
    const d = describeDone("proof_added", { fileName: "march.pdf", gifts: 3, waiting: 2 }, c);
    expect(d.what).toMatch(/^"march.pdf" is added as proof for 3 gifts/);
    expect(d.next?.label).toBe("Add proof for the other 2 gifts");
    expect(describeUndone("proof_added", { fileName: "march.pdf" })).toMatch(/wait for proof again/);
    expect(pageOf("proof_added")).toBe("donations");
    expect(describeUndone("proof_removed", {})).toBe("This can't be taken back.");
  });
});
