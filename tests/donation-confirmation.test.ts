import { describe, expect, it } from "vitest";
import { checkDonorDetails, checkoutSchema } from "@/lib/donations/validation";
import { confirmationEmail } from "@/lib/donations/confirmation-email";
import { legalConfig } from "@/config/legal";
import { donationReference } from "@/lib/donations/reference";

describe("donation reference", () => {
  it("is short, upper case and stable", () => {
    expect(donationReference("3f9a2c71-0b1d-4e5f-9a8b-123456789abc")).toBe("GZ-3F9A2C71");
  });
});

describe("confirmation email", () => {
  const base = { id: "3f9a2c71-0b1d-4e5f-9a8b-123456789abc", charityName: "Meals Fund", amountCents: 18_000, totalCents: 18_000, paidAt: "2026-10-08T10:00:00Z", wants18a: false };

  it("shows the donation, reference and no contribution line when there is none", () => {
    const m = confirmationEmail({ ...base, contributionCents: 0 });
    expect(m.subject).toContain("GZ-3F9A2C71");
    expect(m.text).toContain("Donation to Meals Fund: R180");
    expect(m.text).not.toContain("Contribution");
    expect(m.text).toContain("08/10/2026");
  });

  it("shows the contribution as its own line", () => {
    const m = confirmationEmail({ ...base, contributionCents: 2_500, totalCents: 20_500 });
    expect(m.text).toContain("Contribution to Givezy: R25");
    expect(m.text).toContain("Total paid: R205");
  });

  it("with s18A details still to add, says how to add them and that the receipt waits for them (04/11/2026)", () => {
    const m = confirmationEmail({ ...base, contributionCents: 0, wants18a: true, s18aDetailsMissing: true, accountUrl: "https://givezy.test/account" });
    expect(m.text).toContain("add your SA ID number (or registration number), income tax number and address: sign in to your Givezy account with this email address");
    expect(m.text).toContain("See or manage your gift: https://givezy.test/account");
    expect(m.text).not.toContain("This donation will be on your annual s18A receipt");
    expect(confirmationEmail({ ...base, contributionCents: 0, wants18a: true }).text).toContain("This donation will be on your annual s18A receipt");
  });
});

describe("s18A details", () => {
  const person = (extra: Record<string, string>) =>
    checkoutSchema.parse({ donor_type: "individual", email: "a@b.co.za", first_name: "A", last_name: "B", giving_kind: "maaser", age_confirmed: "on", popia_consent: "on", wants_18a: "on", ...extra });

  const home = { address_line1: "12 Main Road", city: "Johannesburg", postal_code: "2195" };

  it("needs an SA ID number (an income tax number alone is not enough, decided 03/11/2026), the income tax number (03/12/2026) and the donor's address, but not a phone", () => {
    expect(checkDonorDetails(person({ ...home }), true)).toHaveProperty("id_number");
    expect(checkDonorDetails(person({ ...home, tax_reference: "0001339050" }), true)).toEqual({ id_number: "Enter your SA ID number. SARS needs it for an s18A receipt" });
    expect(checkDonorDetails(person({ ...home, id_number: "8001015009087", tax_reference: "0001339050" }), true)).toEqual({});
    expect(checkDonorDetails(person({ ...home, id_number: "8001015009087" }), true)).toEqual({ tax_reference: "Enter your income tax number. It has to be on an s18A receipt. If you don't have one, give without an s18A receipt" });
    expect(Object.keys(checkDonorDetails(person({ id_number: "8001015009087", tax_reference: "0001339050" }), true)).sort()).toEqual(["address_line1", "city", "postal_code"]);
    expect(checkDonorDetails(person({ ...home, id_number: "8001015009087", tax_reference: "0001339050", postal_code: "21" }), true)).toEqual({ postal_code: "Postal codes are 4 digits" });
  });

  it("asks for no address when no s18A receipt is wanted", () => {
    const noReceipt = checkoutSchema.parse({ donor_type: "individual", email: "a@b.co.za", first_name: "A", last_name: "B", age_confirmed: "on", popia_consent: "on" });
    expect(checkDonorDetails(noReceipt, true)).toEqual({});
  });

  it("still checks the numbers that are given", () => {
    expect(checkDonorDetails(person({ id_number: "8001015009080" }), true)).toHaveProperty("id_number");
    expect(checkDonorDetails(person({ tax_reference: "123" }), true)).toHaveProperty("tax_reference");
  });

  it("checks the income tax number with SARS's Modulus 10 and first digit, and keeps it without spaces", () => {
    const ok = { ...home, id_number: "8001015009087" };
    expect(checkDonorDetails(person({ ...ok, tax_reference: "0001339051" }), true)).toEqual({ tax_reference: "That income tax number doesn't look right. Check the 10 digits" });
    expect(checkDonorDetails(person({ ...ok, tax_reference: "7000000005" }), true)).toEqual({ tax_reference: "That income tax number doesn't look right. Check the 10 digits" });
    expect(checkDonorDetails(person({ ...ok, tax_reference: "12345" }), true)).toEqual({ tax_reference: "Income tax numbers are 10 digits" });
    expect(checkDonorDetails(person({ ...ok, tax_reference: "000 133 9050" }), true)).toEqual({});
    expect(person({ ...ok, tax_reference: "000 133 9050" }).tax_reference).toBe("0001339050");
    // Not asked for with "Add my details after paying" (it is added then), or when the charity can't issue receipts.
    expect(checkDonorDetails(person({ s18a_when: "later" }), true)).toEqual({});
    expect(checkDonorDetails(person({}), false)).toEqual({});
  });

  it("asks a company for its CIPC number and a trust for any registration number", () => {
    const org = (type: "company" | "trust", reg?: string) =>
      checkoutSchema.parse({ donor_type: type, email: "a@b.co.za", organisation_name: "Acme", contact_person: "A B", age_confirmed: "on", popia_consent: "on", wants_18a: "on", tax_reference: "9000000001", ...home, ...(reg ? { registration_number: reg } : {}) });
    expect(checkDonorDetails(org("company"), true)).toEqual({ registration_number: "Needed for an s18A receipt" });
    expect(checkDonorDetails(org("company", "12345"), true)).toEqual({ registration_number: "Use the company's CIPC number, for example 2015/123456/07" });
    expect(checkDonorDetails(org("company", "2015/123456/07"), true)).toEqual({});
    expect(checkDonorDetails(org("trust"), true)).toEqual({ registration_number: "Needed for an s18A receipt" });
    expect(checkDonorDetails(org("trust", "IT1234/2015"), true)).toEqual({});
    // A company or trust needs its income tax number too.
    expect(checkDonorDetails({ ...org("company", "2015/123456/07"), tax_reference: undefined }, true)).toEqual({ tax_reference: "Enter its income tax number. It has to be on an s18A receipt. If you don't have one, give without an s18A receipt" });
  });
});

describe("donate form wording", () => {
  it("says plainly when a field is too long, instead of the library's own words", () => {
    const r = checkoutSchema.safeParse({ donor_type: "individual", email: "a@b.co", first_name: "x".repeat(81), postal_code: "21960" });
    expect(r.success).toBe(false);
    const byField = Object.fromEntries((r.success ? [] : r.error.issues).map((i) => [String(i.path[0]), i.message]));
    expect(byField.first_name).toBe("Please keep your first name to 80 characters or fewer");
    expect(byField.postal_code).toBe("Postal codes are 4 digits");
  });
});

import { vi } from "vitest";
vi.mock("server-only", () => ({}));
const { quoteDonation } = await import("@/lib/donations/checkout");

describe("the website's amount check", () => {
  it("refuses more than R1 000 000 in one go, as a typo guard", () => {
    expect(quoteDonation(100_000_000, 0, false, null).ok).toBe(true);
    const r = quoteDonation(100_000_001, 0, false, null);
    expect(r.ok === false && r.message).toMatch(/most you can give online in one go is R1 000 000/);
  });
});

describe("the confirmation email after the design review (09/12/2026)", async () => {
  const { confirmationEmail } = await import("@/lib/donations/confirmation-email");
  const { textEmailHtml } = await import("@/lib/email/html");
  const base = { id: "3f9a2c71-0000-4000-8000-000000000000", charityName: "Meals Fund", amountCents: 18_000, contributionCents: 0, totalCents: 18_000, paidAt: "2026-10-08T10:00:00Z", wants18a: false, accountUrl: "https://givezy.test/account", manageUrl: "https://givezy.test/account" };

  it("headline is Thank you; the reference stays in the subject and the summary", () => {
    const m = confirmationEmail(base);
    expect(m.headline).toBe("Thank you");
    expect(m.subject).toMatch(/^Your donation to Meals Fund \(GZ-/);
    const html = textEmailHtml({ subject: m.subject, headline: m.headline, text: m.text, siteUrl: "https://givezy.test" });
    expect(html).toMatch(/<h1[^>]*>Thank you<\/h1>/);
  });

  it("one button to the account, the address never written out twice, and a way to reach a person", () => {
    const m = confirmationEmail({ ...base, monthly: { kind: "first", chargeDay: 9, cardLast4: "4081" } });
    expect(m.text.match(/https:\/\/givezy\.test\/account/g)).toHaveLength(1);
    expect(m.text).toContain(`Need a person? ${legalConfig.supportEmail} or WhatsApp ${legalConfig.supportWhatsApp}.`);
    const html = textEmailHtml({ subject: m.subject, headline: m.headline, text: m.text, siteUrl: "https://givezy.test" });
    expect(html).toContain("See or manage your gift");
    expect(html.match(/href="https:\/\/givezy\.test\/account"/g)).toHaveLength(1);
  });

  it("says monthly in the subject, and never mentions the app while it isn't in the stores", () => {
    for (const monthly of [{ kind: "first", chargeDay: 9, cardLast4: null }, { kind: "repeat" }] as const) {
      const m = confirmationEmail({ ...base, monthly });
      expect(m.subject).toMatch(/^Your monthly donation to Meals Fund/);
      expect(m.text).not.toMatch(/\bapp\b/i);
    }
    expect(confirmationEmail({ ...base, monthly: { kind: "not_started" } }).subject).toMatch(/^Your donation to/);
    expect(confirmationEmail(base).text).not.toMatch(/\bapp\b/i);
  });
});
