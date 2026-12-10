import { describe, expect, it } from "vitest";
import { buildReversalEmail } from "@/lib/donations/reversal-email";

const base = {
  donorType: "individual" as const,
  donorName: "Thandi Mokoena",
  charityName: "Northcliff Meals Fund",
  charitySlug: "northcliff-meals-fund",
  giftCents: 50_000,
  paidAt: "2026-11-03T10:00:00+02:00",
  wantsS18a: true,
  siteUrl: "https://givezy.example/",
  platformName: "Givezy",
};
const all = (e: { subject: string; text: string; html: string }) => `${e.subject}\n${e.text}\n${e.html}`;

describe("refund and chargeback email to the donor", () => {
  it("full refund: amount, date, what it means for the s18A receipt, first name only", () => {
    const e = buildReversalEmail({ ...base, kind: "refunded" });
    expect(e.subject).toBe("Your donation to Northcliff Meals Fund was refunded");
    expect(e.text).toContain("Dear Thandi,");
    expect(e.text).toContain("Your donation of R500 to Northcliff Meals Fund on 03/11/2026 was refunded. It no longer counts towards your giving or your s18A receipt.");
    expect(e.text).toContain("When it shows on your statement depends on your bank.");
    expect(e.text).toContain("Your giving: https://givezy.example/account");
    expect(e.html).toContain("See your giving");
  });

  it("no s18A receipt asked for: the receipt isn't mentioned", () => {
    const e = buildReversalEmail({ ...base, kind: "refunded", wantsS18a: false });
    expect(all(e)).not.toContain("s18A");
  });

  it("part refund: the part and what still counts", () => {
    const e = buildReversalEmail({ ...base, kind: "part", partCents: 10_000, leftCents: 40_000 });
    expect(e.subject).toBe("Part of your donation to Northcliff Meals Fund was refunded");
    expect(e.text).toContain("R100 of your donation of R500 to Northcliff Meals Fund on 03/11/2026 was refunded. The other R400 still counts towards your giving and your s18A receipt.");
  });

  it("chargeback: says the bank reversed it, no statement line, and the monthly donation stopped with a link back", () => {
    const e = buildReversalEmail({ ...base, kind: "charged_back", monthlyStoppedCents: 50_000 });
    expect(e.subject).toBe("Your payment to Northcliff Meals Fund was reversed");
    expect(e.text).toContain("Your bank reversed your payment");
    expect(e.text).not.toContain("statement");
    expect(e.text).toContain("your monthly donation of R500 to Northcliff Meals Fund has been stopped and nothing more will be collected");
    expect(e.text).toContain("https://givezy.example/c/northcliff-meals-fund");
    expect(e.html).toContain('href="https://givezy.example/c/northcliff-meals-fund"');
    expect(e.text).toContain("If you didn't ask your bank for this");
  });

  it("company donor is greeted by its name; a missing date reads naturally", () => {
    const e = buildReversalEmail({ ...base, kind: "refunded", donorType: "company", donorName: "Acme (Pty) Ltd", paidAt: null });
    expect(e.text).toContain("Dear Acme (Pty) Ltd,");
    expect(e.text).toContain("Your donation of R500 to Northcliff Meals Fund was refunded.");
  });

  it("contact: the charity's details when it has them, else our support address", () => {
    const withContact = buildReversalEmail({ ...base, kind: "refunded", contact: { phone: "011 555 0100", email: "hello@northcliff.example" }, supportEmail: "help@givezy.example" });
    expect(withContact.text).toContain("Phone: 011 555 0100");
    expect(withContact.text).toContain("Email: hello@northcliff.example");
    expect(withContact.text).not.toContain("help@givezy.example");
    const fallback = buildReversalEmail({ ...base, kind: "refunded", contact: { phone: " ", email: null }, supportEmail: "help@givezy.example" });
    expect(fallback.text).toContain("or write to us at help@givezy.example and we'll put you in touch.");
    const neither = buildReversalEmail({ ...base, kind: "refunded" });
    expect(neither.text).toContain("please contact Northcliff Meals Fund.");
  });

  it("house rules: no exclamation marks, no payment provider named, names escaped in the HTML", () => {
    for (const kind of ["refunded", "part", "charged_back"] as const) {
      const e = buildReversalEmail({ ...base, kind, partCents: 10_000, leftCents: 40_000, monthlyStoppedCents: 50_000, charityName: "<b>Fund</b>" });
      expect(e.subject + e.text).not.toContain("!");
      expect(all(e)).not.toMatch(/paystack|stitch/i);
      expect(e.html).not.toContain("<b>Fund</b>");
      expect(e.text).toContain("Givezy, on behalf of <b>Fund</b>");
    }
  });

  it("a full refund after earlier parts says refunded in full, so it never reads as more money back", () => {
    const e = buildReversalEmail({ ...base, kind: "refunded", afterParts: true });
    expect(e.text).toContain("Your donation of R500 to Northcliff Meals Fund on 03/11/2026 has now been refunded in full.");
  });
});
