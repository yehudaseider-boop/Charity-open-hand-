/**
 * Annual s18A receipts: who gets one, what is on it, and the job that issues
 * them. No database or Chrome needed (the store and renderer are stand-ins).
 */
import { describe, expect, it, vi } from "vitest";
import { buildReceiptDetails, missingForSars, type CharityRow, type DonorRow } from "@/lib/receipts/details";
import { buildReceiptEmail } from "@/lib/receipts/email";
import { EmailMaybeSent, getEmailTransport, maskEmail, type EmailMessage } from "@/lib/email";
import { buildReceiptHtml, esc } from "@/lib/receipts/html";
import { previewReceipts, runReceiptsJob, type IssuedReceipt, type ReceiptStore } from "@/lib/receipts/issue";
import { paidInApprovalPeriod, planReceipts, taxYearIsClosed, type PlanCharity, type PlanDonation } from "@/lib/receipts/plan";
import { certificateFingerprint, type StoredDecision } from "@/lib/receipts/review";

const charity: PlanCharity & CharityRow = {
  id: "c1", isS18a: true, mandateSignedAt: "2026-03-09T00:00:00+02:00", s18aPeriods: [{ startedAt: "2026-03-09T00:00:00+02:00", endedAt: null }], quickgive_code: "LTC",
  legal_name_en: "Linksfield Learning Centre NPC", legal_name_he: "מרכז לימוד תורה",
  npo_number: "123-456 NPO", pbo_number: "930012345", s18a_reference: "18A/2026/1",
  address_line1: "1 Test Road", address_line2: null, suburb: "Linksfield", city: "Johannesburg", postal_code: "2192",
};
const donor: DonorRow = {
  donor_type: "individual", first_name: "Sarah", last_name: "Levin", organisation_name: null, registration_number: null,
  address_line1: "5 Test Road", address_line2: null, suburb: null, city: "Johannesburg", postal_code: "2192",
  id_number_last4: "9085", tax_reference_last4: null,
};
const don = (o: Partial<PlanDonation>): PlanDonation => ({
  id: "d1", charityId: "c1", donorId: "u1", donorIdentity: "", taxYear: 2027, amountCents: 50_000, status: "paid", wants18a: true,
  paidAt: "2026-10-01T10:00:00Z", ...o,
});

/** The charity approved every certificate on its list (09/11/2026: issuing needs the charity's yes for each one). */
const approvedAll = (donations: PlanDonation[], already: Set<string> = new Set()) => async (taxYear: number): Promise<StoredDecision[]> =>
  planReceipts({ taxYear, donations, charities: [charity], alreadyReceipted: already }).receipts.map((r, i) => ({
    id: `dec${i}`, charityId: r.charityId, taxYear, donorId: r.donorId, donorIdentity: r.donorIdentity, decision: "approved",
    certificateFingerprint: certificateFingerprint(r), decidedAt: "2027-03-02T08:00:00Z",
  }));

describe("who gets a receipt", () => {
  const plan = (donations: PlanDonation[], charities = [charity], already = new Set<string>()) =>
    planReceipts({ taxYear: 2027, donations, charities, alreadyReceipted: already });

  it("makes one receipt per donor per charity, adding up the gift amounts", () => {
    const { receipts } = plan([don({ id: "a", amountCents: 50_000 }), don({ id: "b", amountCents: 18_000 }), don({ id: "c", donorId: "u2", amountCents: 3_000 })]);
    expect(receipts).toHaveLength(2);
    expect(receipts.find((r) => r.donorId === "u1")).toMatchObject({ donationIds: ["a", "b"], totalCents: 68_000 });
    expect(receipts.find((r) => r.donorId === "u2")?.totalCents).toBe(3_000);
  });

  it("does not plan a second receipt for someone who already has one this year (late donation)", () => {
    const { receipts, skipped } = plan([don({ id: "a" }), don({ id: "late" }), don({ id: "other", donorId: "u2" })], [charity], new Set(["a"]));
    expect(receipts.map((r) => r.donorId)).toEqual(["u2"]);
    expect(skipped).toEqual(expect.arrayContaining([{ donationId: "a", reason: "already_receipted" }, { donationId: "late", reason: "late_after_receipt" }]));
  });

  it("a voided receipt (its donations no longer count as receipted) is planned again in full", () => {
    const { receipts } = plan([don({ id: "a" }), don({ id: "late" })], [charity], new Set());
    expect(receipts).toHaveLength(1);
    expect(receipts[0].donationIds).toEqual(["a", "late"]);
  });

  it("never merges two people who share an email (same donor record, different s18A identity)", () => {
    const { receipts } = plan([
      don({ id: "alice", donorIdentity: "id-alice", amountCents: 500_000 }),
      don({ id: "mallory", donorIdentity: "id-mallory", amountCents: 3_000 }),
      don({ id: "alice2", donorIdentity: "id-alice", amountCents: 10_000 }),
    ]);
    expect(receipts).toHaveLength(2);
    expect(receipts.find((r) => r.donorIdentity === "id-alice")).toMatchObject({ donationIds: ["alice", "alice2"], totalCents: 510_000 });
    expect(receipts.find((r) => r.donorIdentity === "id-mallory")).toMatchObject({ donationIds: ["mallory"], totalCents: 3_000 });
  });

  it("keeps different charities apart for the same donor", () => {
    const other = { ...charity, id: "c2" };
    const { receipts } = plan([don({ id: "a" }), don({ id: "b", charityId: "c2" })], [charity, other]);
    expect(receipts).toHaveLength(2);
  });

  it("skips what cannot be receipted, and says why", () => {
    const { receipts, skipped } = plan([
      don({ id: "refunded", status: "refunded" }),
      don({ id: "pending", status: "pending", paidAt: null }),
      don({ id: "no18a", wants18a: false }),
      don({ id: "otheryear", taxYear: 2026 }),
      don({ id: "done" }),
      don({ id: "early", paidAt: "2026-03-01T10:00:00Z" }),
    ], [charity], new Set(["done"]));
    expect(receipts).toHaveLength(0);
    expect(Object.fromEntries(skipped.map((s) => [s.donationId, s.reason]))).toEqual({
      refunded: "not_paid", pending: "not_paid", no18a: "no_18a_requested", otheryear: "wrong_year",
      done: "already_receipted", early: "mandate_after_payment",
    });
  });

  it("issues nothing for a charity without s18A approval or a signed mandate", () => {
    expect(plan([don({})], [{ ...charity, isS18a: false }]).skipped[0].reason).toBe("charity_cannot_issue");
    expect(plan([don({})], [{ ...charity, mandateSignedAt: null }]).skipped[0].reason).toBe("charity_cannot_issue");
  });

  it("never receipts a gift paid while the charity couldn't issue, even once it can again (approval periods, 23/11/2026)", () => {
    const twice = { ...charity, s18aPeriods: [
      { startedAt: "2026-03-09T00:00:00+02:00", endedAt: "2026-06-01T00:00:00+02:00" },
      { startedAt: "2026-09-01T00:00:00+02:00", endedAt: null },
    ] };
    const { receipts, skipped } = plan([
      don({ id: "first", paidAt: "2026-05-01T10:00:00Z" }),
      don({ id: "gap", paidAt: "2026-07-15T10:00:00Z" }),
      don({ id: "endMoment", paidAt: "2026-05-31T22:00:00Z" }), // 00:00 on 01/06/2026 in Johannesburg: the period's end
      don({ id: "second", paidAt: "2026-10-01T10:00:00Z" }),
    ], [twice]);
    expect(receipts.map((r) => r.donationIds)).toEqual([["first", "second"]]);
    expect(Object.fromEntries(skipped.map((s) => [s.donationId, s.reason]))).toEqual({ gap: "paid_outside_approval", endMoment: "paid_outside_approval" });
  });

  it("says a gift paid in an earlier period waits for the charity, and one paid outside every period never goes on a receipt", () => {
    const removed = { ...charity, isS18a: false, s18aPeriods: [{ startedAt: "2026-03-09T00:00:00+02:00", endedAt: "2026-06-01T00:00:00+02:00" }] };
    const { skipped } = plan([don({ id: "inside", paidAt: "2026-05-01T10:00:00Z" }), don({ id: "after", paidAt: "2026-10-01T10:00:00Z" })], [removed]);
    expect(Object.fromEntries(skipped.map((s) => [s.donationId, s.reason]))).toEqual({ inside: "charity_cannot_issue", after: "paid_outside_approval" });
    // A charity with no period at all (never able to issue): nothing it was paid is receipted.
    expect(plan([don({})], [{ ...charity, s18aPeriods: [] }]).skipped[0].reason).toBe("paid_outside_approval");
  });

  it("paidInApprovalPeriod counts a period's first moment, not its last", () => {
    const p = [{ startedAt: "2026-04-01T00:00:00Z", endedAt: "2026-05-01T00:00:00Z" }];
    expect(paidInApprovalPeriod(p, "2026-03-31T23:59:59Z")).toBe(false);
    expect(paidInApprovalPeriod(p, "2026-04-01T00:00:00Z")).toBe(true);
    expect(paidInApprovalPeriod(p, "2026-05-01T00:00:00Z")).toBe(false);
    expect(paidInApprovalPeriod(p, "not a date")).toBe(false);
    expect(paidInApprovalPeriod([{ startedAt: "2026-04-01T00:00:00Z", endedAt: null }], "2030-01-01T00:00:00Z")).toBe(true);
  });

  it("only treats a tax year as closed the day after it ends", () => {
    expect(taxYearIsClosed("2027-02-28", "2027-02-28")).toBe(false);
    expect(taxYearIsClosed("2027-02-28", "2027-03-01")).toBe(true);
  });
});

describe("receipt contents", () => {
  const details = buildReceiptDetails({
    charity, donor,
    donations: [
      { paidAt: "2026-10-01T10:00:00Z", amountCents: 50_000, id: "3f9a2c71-0000-4000-8000-000000000001", recordedMethod: null },
      { paidAt: "2026-09-15T10:00:00Z", amountCents: 18_000, id: "a1b2c3d4-0000-4000-8000-000000000002", recordedMethod: "eft" },
    ],
    taxYear: 2027, periodStart: "2026-03-01", periodEnd: "2027-02-28", issuedAt: new Date("2027-03-02T08:00:00Z"),
  });

  it("lists the donations in date order, in dd/mm/yyyy, with the gift amounts only, each with its reference and how it came in", () => {
    expect(details.donations).toEqual([
      { date: "15/09/2026", amount_cents: 18_000, reference: "GZ-A1B2C3D4", nature: "EFT (bank transfer)" },
      { date: "01/10/2026", amount_cents: 50_000, reference: "GZ-3F9A2C71", nature: "Card (online)" },
    ]);
    expect(details.period).toBe("01/03/2026 to 28/02/2027");
    expect(details.issued_on).toBe("02/03/2027");
  });

  it("prints how an online gift was paid: card as card, any other method as an online payment (17/11/2026)", () => {
    const d = buildReceiptDetails({
      charity, donor,
      donations: [
        { paidAt: "2026-10-01T10:00:00Z", amountCents: 10_000, id: "3f9a2c71-0000-4000-8000-000000000001", paymentChannel: "card" },
        { paidAt: "2026-10-02T10:00:00Z", amountCents: 10_000, id: "3f9a2c71-0000-4000-8000-000000000002", paymentChannel: "apple_pay" },
        { paidAt: "2026-10-03T10:00:00Z", amountCents: 10_000, id: "3f9a2c71-0000-4000-8000-000000000003", paymentChannel: null },
      ],
      taxYear: 2027, periodStart: "2026-03-01", periodEnd: "2027-02-28", issuedAt: new Date("2027-03-02T08:00:00Z"),
    });
    expect(d.donations.map((x) => x.nature)).toEqual(["Card (online)", "Online payment", "Card (online)"]);
  });

  it("names the charity in both places in the statement, including that gifts are used for its objects", () => {
    expect(details.wording.statement).not.toContain("{charity}");
    expect(details.wording.statement).toMatch(/used exclusively for the objects/);
  });

  it("says what SARS needs that a receipt lacks: names and addresses", () => {
    expect(missingForSars(details)).toEqual([]);
    expect(missingForSars({ ...details, donor: { ...details.donor, address: [] } })).toEqual(["the donor's address"]);
    expect(missingForSars({ ...details, charity: { ...details.charity, address: [] } })).toEqual(["the charity's address"]);
  });

  it("keeps only the last 4 digits of the donor's ID number", () => {
    expect(details.donor.id_number_last4).toBe("9085");
    expect(JSON.stringify(details)).not.toMatch(/\d{13}/);
  });

  it("prints amounts in Rand, escapes everything, and marks drafts", () => {
    const html = buildReceiptHtml({ details: { ...details, donor: { ...details.donor, name: '<script>alert("x")</script>' } }, reference: "LTC-2027-0001", draft: true, platformName: "Givezy" });
    expect(html).toContain("R680");
    expect(html).toContain("R180");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("DRAFT, NOT A TAX RECEIPT");
    // Every colour and value is filled in: no template placeholder is left in the page.
    expect(html).not.toContain("${");
    // English only (30/10/2026): the charity's Hebrew name is kept in the data but never printed.
    expect(html).not.toContain('dir="rtl"');
    expect(html).not.toContain("מרכז לימוד תורה");
    expect(html).toContain("Linksfield Learning Centre NPC");
    expect(html).toContain("•••• 9085");
    expect(buildReceiptHtml({ details, reference: "LTC-2027-0001", platformName: "Givezy" })).not.toContain("DRAFT");
    expect(esc(`a&b"c'`)).toBe("a&amp;b&quot;c&#39;");
  });
});

describe("the yearly job", () => {
  function fakeStore(donations: PlanDonation[]) {
    const issued: IssuedReceipt[] = [];
    const pdfs = new Map<string, Buffer>();
    const emailed = new Set<string>();
    const claimed = new Set<string>();
    let seq = 0;
    const store: ReceiptStore = {
      listDonations: async () => donations,
      listCharities: async () => [charity],
      receiptedDonationIds: async () => new Set(issued.flatMap(() => [] as string[])),
      listDecisions: approvedAll(donations),
      donorDetailsFor: async (ids) => ids.map((id) => ({ id, paidAt: donations.find((d) => d.id === id)!.paidAt!, amountCents: donations.find((d) => d.id === id)!.amountCents, recordedMethod: null, donor })),
      issue: async (r, c, details) => {
        const receipt = { id: `r${++seq}`, reference: `${c.quickgive_code}-${r.taxYear}-000${seq}`, charityId: r.charityId, details, pdfPath: null };
        issued.push(receipt);
        return receipt;
      },
      listIssuedWithoutPdf: async () => issued.filter((r) => !pdfs.has(r.id)),
      savePdf: async (r, pdf) => void pdfs.set(r.id, pdf),
      listToEmail: async () => issued.filter((r) => pdfs.has(r.id) && !emailed.has(r.id)).map((r) => ({ ...r, email: "sarah@example.co.za" })),
      readPdf: async (r) => pdfs.get(r.id)!,
      claimEmail: async (r) => (emailed.has(r.id) || claimed.has(r.id) ? false : (claimed.add(r.id), true)),
      markEmailed: async (r) => void emailed.add(r.id),
      releaseEmail: async (r) => void claimed.delete(r.id),
    };
    return { store, issued, pdfs, emailed };
  }
  const render = vi.fn(async () => Buffer.from("%PDF-test"));
  const base = { taxYear: 2027, today: "2027-03-10", now: new Date("2027-03-10T08:00:00Z") };

  it("refuses to run before the tax year has closed", async () => {
    const { store } = fakeStore([don({})]);
    await expect(runReceiptsJob({ store, render, ...base, today: "2027-02-28", mode: "issue" })).rejects.toThrow(/after it closes/);
  });

  it("a dry run writes nothing", async () => {
    const { store, issued } = fakeStore([don({})]);
    const s = await runReceiptsJob({ store, render, ...base, mode: "dry-run" });
    expect(s.planned).toBe(1);
    expect(s.issued).toBe(0);
    expect(issued).toHaveLength(0);
  });

  it("issues each receipt and makes its PDF", async () => {
    const { store, issued, pdfs } = fakeStore([don({ id: "a" }), don({ id: "b", donorId: "u2" })]);
    const s = await runReceiptsJob({ store, render, ...base, mode: "issue" });
    expect(s).toMatchObject({ planned: 2, issued: 2, pdfsMade: 2 });
    expect(issued).toHaveLength(2);
    expect(pdfs.size).toBe(2);
  });

  it("makes the PDF on the next run if it failed the first time", async () => {
    const { store, issued, pdfs } = fakeStore([don({ id: "a" })]);
    render.mockRejectedValueOnce(new Error("Chrome crashed"));
    render.mockRejectedValueOnce(new Error("Chrome crashed"));
    const first = await runReceiptsJob({ store, render, ...base, mode: "issue" });
    expect(first.failed.map((f) => f.message)).toEqual(["Chrome crashed", "Chrome crashed"]);
    expect(issued).toHaveLength(1);
    expect(pdfs.size).toBe(0);
    // The second run finds the receipt is already issued (the store now reports its donations) and only makes the PDF.
    store.receiptedDonationIds = async () => new Set(["a"]);
    const again = await runReceiptsJob({ store, render, ...base, mode: "issue" });
    expect(again).toMatchObject({ planned: 0, issued: 0, pdfsMade: 1 });
    expect(issued).toHaveLength(1);
    expect(pdfs.size).toBe(1);
  });

  it("one failing receipt does not stop the others, and is reported", async () => {
    const { store, issued } = fakeStore([don({ id: "a" }), don({ id: "b", donorId: "u2" }), don({ id: "c", donorId: "u3" })]);
    const realIssue = store.issue;
    store.issue = async (r, c, d) => {
      if (r.donorId === "u2") throw new Error("duplicate key value violates unique constraint");
      return realIssue(r, c, d);
    };
    const s = await runReceiptsJob({ store, render, ...base, mode: "issue" });
    expect(s).toMatchObject({ planned: 3, issued: 2, pdfsMade: 2 });
    expect(issued).toHaveLength(2);
    expect(s.failed).toHaveLength(1);
    expect(s.failed[0]).toMatchObject({ message: expect.stringContaining("unique constraint") });
    expect(s.failed[0].what).toContain("u2");
  });

  it("a donation confirmed after the donor's receipt was issued is left for a person, and does not break the run", async () => {
    // Donor u1 has an issued receipt covering "a"; "late" was confirmed afterwards. Donor u2 is new.
    const { store, issued } = fakeStore([don({ id: "a" }), don({ id: "late", amountCents: 5_000 }), don({ id: "b", donorId: "u2" })]);
    store.receiptedDonationIds = async () => new Set(["a"]);
    const s = await runReceiptsJob({ store, render, ...base, mode: "issue" });
    expect(s).toMatchObject({ planned: 1, issued: 1 });
    expect(issued.map((r) => r.id)).toHaveLength(1);
    expect(s.failed).toEqual([]);
    expect(s.skippedByReason).toMatchObject({ already_receipted: 1, late_after_receipt: 1 });
    expect(s.needsAttention).toEqual([{ donationId: "late", reason: "late_after_receipt" }]);
  });

  it("flags paid donations a charity can no longer receipt", async () => {
    const { store } = fakeStore([don({ id: "a" })]);
    store.listCharities = async () => [{ ...charity, isS18a: false }];
    const s = await runReceiptsJob({ store, render, ...base, mode: "dry-run" });
    expect(s.needsAttention).toEqual([{ donationId: "a", reason: "charity_cannot_issue" }]);
  });

  it("previews receipts without writing anything", async () => {
    const { store, issued } = fakeStore([don({ id: "a" })]);
    const list = await previewReceipts({ store, taxYear: 2027, now: base.now });
    expect(list).toHaveLength(1);
    expect(list[0].reference).toMatch(/^PREVIEW-LTC-2027-0001$/);
    expect(issued).toHaveLength(0);
  });
});

describe("emailing receipts", () => {
  const base = { taxYear: 2027, today: "2027-03-10", now: new Date("2027-03-10T08:00:00Z"), mode: "issue" as const };
  const render = async () => Buffer.from("%PDF-test");
  const sentTo = () => {
    const sent: EmailMessage[] = [];
    const transport = { name: "test", send: async (m: EmailMessage) => { sent.push(m); return "sent" as const; } };
    return { sent, mailer: { transport, siteUrl: "https://example.co.za", platformName: "Givezy" } };
  };

  function setup(donations: PlanDonation[]) {
    const issued: IssuedReceipt[] = [];
    const pdfs = new Map<string, Buffer>();
    const emailed = new Set<string>();
    const claimed = new Set<string>();
    const receipted = new Set<string>();
    let seq = 0;
    const store: ReceiptStore = {
      listDonations: async () => donations,
      listCharities: async () => [charity],
      receiptedDonationIds: async () => receipted,
      listDecisions: async (y) => approvedAll(donations, receipted)(y),
      donorDetailsFor: async (ids) => ids.map((id) => ({ id, paidAt: donations.find((d) => d.id === id)!.paidAt!, amountCents: donations.find((d) => d.id === id)!.amountCents, recordedMethod: null, donor })),
      issue: async (r, c, details) => {
        r.donationIds.forEach((id) => receipted.add(id));
        const receipt = { id: `r${++seq}`, reference: `${c.quickgive_code}-${r.taxYear}-000${seq}`, charityId: r.charityId, details, pdfPath: null };
        issued.push(receipt);
        return receipt;
      },
      listIssuedWithoutPdf: async () => issued.filter((r) => !pdfs.has(r.id)),
      savePdf: async (r, pdf) => void pdfs.set(r.id, pdf),
      listToEmail: async () => issued.filter((r) => pdfs.has(r.id) && !emailed.has(r.id)).map((r) => ({ ...r, email: `donor-${r.id}@example.co.za` })),
      readPdf: async (r) => pdfs.get(r.id)!,
      claimEmail: async (r) => (emailed.has(r.id) || claimed.has(r.id) ? false : (claimed.add(r.id), true)),
      markEmailed: async (r) => void emailed.add(r.id),
      releaseEmail: async (r) => void claimed.delete(r.id),
    };
    return { store, emailed };
  }

  it("emails each donor their receipt with the PDF attached, once", async () => {
    const { store, emailed } = setup([don({ id: "a" }), don({ id: "b", donorId: "u2" })]);
    const { sent, mailer } = sentTo();
    const first = await runReceiptsJob({ store, render, ...base, mailer });
    expect(first).toMatchObject({ issued: 2, emailed: 2, emailFailed: 0 });
    expect(sent).toHaveLength(2);
    expect(sent[0].attachments?.[0]).toMatchObject({ filename: "LTC-2027-0001.pdf", contentType: "application/pdf" });
    expect(sent[0].subject).toBe("Your s18A receipt LTC-2027-0001 from Linksfield Learning Centre NPC");
    expect(emailed.size).toBe(2);
    // Running it again sends nothing more.
    const again = await runReceiptsJob({ store, render, ...base, mailer });
    expect(again.emailed).toBe(0);
    expect(sent).toHaveLength(2);
  });

  it("two runs at once (two Finish presses) still email each donor once", async () => {
    const { store } = setup([don({ id: "a" }), don({ id: "b", donorId: "u2" })]);
    const { sent, mailer } = sentTo();
    await runReceiptsJob({ store, render, ...base, mode: "issue" });
    const [x, y] = await Promise.all([runReceiptsJob({ store, render, ...base, mode: "finish", mailer }), runReceiptsJob({ store, render, ...base, mode: "finish", mailer })]);
    expect(x.emailed + y.emailed).toBe(2);
    expect(sent).toHaveLength(2);
  });

  it("sends no email unless asked to", async () => {
    const { store } = setup([don({ id: "a" })]);
    const s = await runReceiptsJob({ store, render, ...base });
    expect(s).toMatchObject({ issued: 1, emailed: 0 });
  });

  it("one failed email does not stop the others, and is tried again next run", async () => {
    const { store, emailed } = setup([don({ id: "a" }), don({ id: "b", donorId: "u2" })]);
    const sent: string[] = [];
    let fail = true;
    const transport = { name: "test", send: async (m: EmailMessage) => { if (fail && m.to.includes("r1")) throw new Error("provider down"); sent.push(m.to); return "sent" as const; } };
    const mailer = { transport, siteUrl: "https://example.co.za", platformName: "Givezy" };
    const first = await runReceiptsJob({ store, render, ...base, mailer });
    expect(first).toMatchObject({ emailed: 1, emailFailed: 1 });
    expect([...emailed]).toEqual(["r2"]);
    fail = false;
    const second = await runReceiptsJob({ store, render, ...base, mailer });
    expect(second.emailed).toBe(1);
    expect(emailed.size).toBe(2);
  });

  it("an email cut off mid-send may have gone, so it keeps its claim and is never sent again by itself (13/11/2026)", async () => {
    const { store, emailed } = setup([don({ id: "a" })]);
    const sent: string[] = [];
    let cutOff = true;
    const transport = { name: "test", send: async (m: EmailMessage) => { if (cutOff) throw new EmailMaybeSent("connection dropped"); sent.push(m.to); return "sent" as const; } };
    const flagged: unknown[] = [];
    const mailer = { transport, siteUrl: "https://example.co.za", platformName: "Givezy", onEmailFailed: async (_r: IssuedReceipt, e: unknown) => void flagged.push(e) };
    const first = await runReceiptsJob({ store, render, ...base, mailer });
    expect(first).toMatchObject({ emailed: 0, emailFailed: 1 });
    expect(flagged[0]).toBeInstanceOf(EmailMaybeSent);
    // The next run (or a second Finish press) doesn't send a second copy.
    cutOff = false;
    const second = await runReceiptsJob({ store, render, ...base, mailer });
    expect(second.emailed).toBe(0);
    expect(sent).toHaveLength(0);
    expect(emailed.size).toBe(0);
  });

  it("the email names the receipt and the total, and escapes names", () => {
    const details = buildReceiptDetails({
      charity, donor: { ...donor, first_name: "<b>Sarah</b>" },
      donations: [{ paidAt: "2026-10-01T10:00:00Z", amountCents: 50_000 }, { paidAt: "2026-09-15T10:00:00Z", amountCents: 18_000 }],
      taxYear: 2027, periodStart: "2026-03-01", periodEnd: "2027-02-28", issuedAt: new Date("2027-03-02T08:00:00Z"),
    });
    const m = buildReceiptEmail({ details, reference: "LTC-2027-0001", siteUrl: "https://example.co.za/", platformName: "Givezy" });
    expect(m.text).toContain("Total donated: R680");
    expect(m.text).toContain("https://example.co.za/account");
    expect(m.html).not.toContain("<b>Sarah</b>");
    expect(m.html).toContain("&lt;b&gt;Sarah");
    // The Givezy email look: the logo, the receipt number on a card, one blue button to the account.
    expect(m.html).toContain('src="https://example.co.za/logo.png"');
    expect(m.html).toContain('href="https://example.co.za/account"');
    expect(m.html).toContain("Download it from your account");
    // The small receipt heart above the headline (06/12/2026), alt="" so a blocked picture leaves nothing behind.
    expect(m.html).toContain('<img src="https://example.co.za/email/heart-receipt.png" alt=""');
    expect(m.html).not.toContain("${");
  });
});

describe("email adapter", () => {
  it("defaults to a console transport that only logs, with the address masked", () => {
    expect(getEmailTransport({}).name).toBe("console");
    expect(maskEmail("sarah@example.co.za")).toBe("s•••@example.co.za");
  });
  it("needs a key and a sender for Resend, and refuses unknown names", () => {
    expect(() => getEmailTransport({ EMAIL_TRANSPORT: "resend" })).toThrow(/RESEND_API_KEY/);
    expect(getEmailTransport({ EMAIL_TRANSPORT: "resend", RESEND_API_KEY: "k", EMAIL_FROM: "a@b.co.za" }).name).toBe("resend");
    expect(() => getEmailTransport({ EMAIL_TRANSPORT: "carrier-pigeon" })).toThrow(/Unknown/);
  });
});

describe("one donor record with more than one identity at a charity", () => {
  it("issues both and lists them for a person to check", async () => {
    const { planReceipts } = await import("@/lib/receipts/plan");
    const base = { charityId: "c1", donorId: "donor1", taxYear: 2027, status: "paid", wants18a: true, paidAt: "2026-06-01T08:00:00Z" };
    const { receipts, severalIdentities } = planReceipts({
      taxYear: 2027,
      charities: [{ id: "c1", isS18a: true, mandateSignedAt: "2026-01-01T00:00:00Z", s18aPeriods: [{ startedAt: "2026-01-01T00:00:00Z", endedAt: null }] }],
      alreadyReceipted: new Set(),
      donations: [
        { ...base, id: "a", donorIdentity: "id-fingerprint", amountCents: 50_000 },
        { ...base, id: "b", donorIdentity: "tax-fingerprint", amountCents: 30_000 },
        { ...base, id: "c", donorId: "donor2", donorIdentity: "x", amountCents: 10_000 },
      ],
    });
    expect(receipts).toHaveLength(3);
    expect(severalIdentities).toEqual([{ charityId: "c1", donorId: "donor1", taxYear: 2027, receipts: 2 }]);
  });
});

describe("receipt review fixes (21/11/2026)", () => {
  const base = buildReceiptDetails({
    charity, donor,
    donations: [{ paidAt: "2026-10-01T10:00:00Z", amountCents: 3_457, id: "3f9a2c71-0000-4000-8000-000000000001" }],
    taxYear: 2027, periodStart: "2026-03-01", periodEnd: "2027-02-28", issuedAt: new Date("2027-03-02T08:00:00Z"),
  });

  it("refuses a receipt without the charity's SARS reference number (s18A reference or PBO number)", () => {
    const blank = { ...base, charity: { ...base.charity, s18a_reference: " ", pbo_number: null } };
    expect(missingForSars(blank)).toEqual(["the charity's SARS reference number"]);
    expect(missingForSars({ ...base, charity: { ...base.charity, s18a_reference: null } })).toEqual([]);
  });

  it("wraps a very long unbroken name or address instead of running off the page, and lets names set their own direction", () => {
    const long = "A".repeat(120);
    const html = buildReceiptHtml({ details: { ...base, donor: { ...base.donor, name: long, address: [long] } }, reference: "LTC-2027-0001", platformName: "Givezy" });
    expect(html).toMatch(/\.f dd \{[^}]*overflow-wrap: anywhere/);
    expect(html).toMatch(/\.f dd \{[^}]*min-width: 0/);
    expect(html).toContain(`<strong dir="auto">${long}</strong>`);
    expect(html).toContain(`<span dir="auto">${long}</span>`);
    expect(html).toContain("R34.57");
    expect(html).toContain("Thirty-four rand and fifty-seven cents");
  });
});

describe("what a sign-off left out, for Givezy to see", () => {
  it("names held, late and pre-mandate gifts and several identities; says nothing when there are none", async () => {
    const { leftOutText } = await import("@/lib/receipts/issue");
    expect(leftOutText({ skippedByReason: { details_missing: 2, already_receipted: 3 }, checkIdentities: [] })).toBe("");
    const t = leftOutText({ skippedByReason: { on_hold: 1, late_after_receipt: 2, mandate_after_payment: 1 }, checkIdentities: [{ charityId: "c1", donorId: "u1", taxYear: 2027, receipts: 2 }] });
    expect(t).toContain("1 gift on hold");
    expect(t).toContain("2 gifts paid after the donor's receipt was issued");
    expect(t).toContain("1 gift paid before the charity signed its receipting mandate");
    expect(t).toContain("1 donor record was given more than one receipt");
    expect(t).not.toContain("!");
  });
});
