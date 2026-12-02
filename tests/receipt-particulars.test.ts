/**
 * Code review 02/12/2026: the s18A receipt snapshot can hold what SARS lists for an s18A receipt (GN 3631): the kind
 * of ID number (always), the donor's email and phone (only with RECEIPT_KEEP_DONOR_CONTACT=yes: an issued receipt
 * can't be changed, so they would outlive an erasure) and the full ID and income tax numbers, encrypted as at checkout
 * (only with RECEIPT_KEEP_FULL_ID_NUMBERS=yes). Both off until Yosef and Yehuda decide. Only what the donor gave us.
 * Nothing new is printed until Yosef confirms what must print.
 */
import { afterEach, describe, expect, it } from "vitest";
import { buildReceiptDetails, type CharityRow, type DonorRow, type ParticularsToKeep } from "@/lib/receipts/details";
import { buildReceiptHtml } from "@/lib/receipts/html";
import { supabaseReceiptStore } from "@/lib/receipts/store";
import type { SupabaseClient } from "@supabase/supabase-js";

const charity: CharityRow = {
  legal_name_en: "Linksfield Learning Centre NPC", npo_number: "123-456 NPO", pbo_number: "930012345", s18a_reference: "18A/2026/1",
  address_line1: "1 Test Road", address_line2: null, suburb: "Linksfield", city: "Johannesburg", postal_code: "2192", quickgive_code: "LTC",
};
const donor: DonorRow = {
  donor_type: "individual", first_name: "Sarah", last_name: "Levin", organisation_name: null, registration_number: null,
  address_line1: "5 Test Road", address_line2: null, suburb: null, city: "Johannesburg", postal_code: "2192",
  id_number_last4: "9085", tax_reference_last4: "4321",
  email: " Sarah@Example.co.za ", phone: " 082 555 0101 ", id_number_encrypted: "v1:cipher-id", tax_reference_encrypted: "v1:cipher-tax",
};
const ALL: ParticularsToKeep = { contact: true, fullIdNumbers: true };
const build = (d: DonorRow, keep?: ParticularsToKeep) =>
  buildReceiptDetails({
    charity, donor: d, donations: [{ paidAt: "2026-10-01T10:00:00Z", amountCents: 50_000 }],
    taxYear: 2027, periodStart: "2026-03-01", periodEnd: "2027-02-28", issuedAt: new Date("2027-03-02T08:00:00Z"), keep,
  });

afterEach(() => {
  delete process.env.RECEIPT_KEEP_DONOR_CONTACT;
  delete process.env.RECEIPT_KEEP_FULL_ID_NUMBERS;
});

describe("what the receipt snapshot holds about the donor", () => {
  it("by default (both settings off): only the kind of ID number, never the contact details or full numbers", () => {
    expect(build(donor).donor.particulars).toEqual({ id_type: "sa_id_number" });
    const all = JSON.stringify(build(donor));
    for (const s of ["cipher", "sarah@example.co.za", "082 555 0101"]) expect(all).not.toContain(s);
  });

  it("each setting keeps its own part, as the donor gave it: contact details trimmed, numbers encrypted exactly as at checkout", () => {
    process.env.RECEIPT_KEEP_DONOR_CONTACT = "yes";
    expect(build(donor).donor.particulars).toEqual({ id_type: "sa_id_number", email: "sarah@example.co.za", phone: "082 555 0101" });
    delete process.env.RECEIPT_KEEP_DONOR_CONTACT;
    process.env.RECEIPT_KEEP_FULL_ID_NUMBERS = "yes";
    expect(build(donor).donor.particulars).toEqual({ id_type: "sa_id_number", id_number_encrypted: "v1:cipher-id", tax_reference_encrypted: "v1:cipher-tax" });
  });

  it("names the kind of number: SA ID, income tax number only, company or trust registration, or none", () => {
    expect(build({ ...donor, id_number_encrypted: null }).donor.particulars?.id_type).toBe("income_tax_number");
    expect(build({ ...donor, id_number_encrypted: null, tax_reference_encrypted: null }).donor.particulars?.id_type).toBeNull();
    expect(build({ ...donor, donor_type: "company", organisation_name: "Acme (Pty) Ltd", registration_number: "2015/123456/07", id_number_encrypted: null }).donor.particulars?.id_type).toBe("company_registration");
    expect(build({ ...donor, donor_type: "trust", organisation_name: "Levin Family Trust", registration_number: "IT123/2015", id_number_encrypted: null }).donor.particulars?.id_type).toBe("trust_registration");
    expect(build({ ...donor, donor_type: "trust", organisation_name: "Levin Family Trust", registration_number: " ", id_number_encrypted: null }).donor.particulars?.id_type).toBeNull();
  });

  it("only what the donor gave: nothing given is kept as nothing, and an erased address is never kept", () => {
    const bare: DonorRow = { ...donor, email: undefined, phone: undefined, id_number_encrypted: undefined, tax_reference_encrypted: undefined };
    expect(build(bare, ALL).donor.particulars).toEqual({ id_type: null, email: null, phone: null, id_number_encrypted: null, tax_reference_encrypted: null });
    expect(build({ ...donor, email: "x1@erased.invalid", phone: "" }, ALL).donor.particulars).toMatchObject({ email: null, phone: null });
  });

  it("prints none of it yet: the PDF is unchanged until Yosef confirms what must print", () => {
    const html = buildReceiptHtml({ details: build(donor, ALL), reference: "LTC-2027-0001", platformName: "Givezy" });
    expect(html).not.toContain("sarah@example.co.za");
    expect(html).not.toContain("082 555 0101");
    expect(html).not.toContain("cipher");
    expect(html).toContain("•••• 9085");
  });
});

describe("reading the donor's details for a receipt", () => {
  it("reads the email, phone and encrypted numbers the donor gave with the gift", async () => {
    let asked = "";
    const db = {
      from: () => ({
        select: (cols: string) => {
          asked = cols;
          return {
            in: async () => ({
              data: [{ id: "g1", paid_at: "2026-10-01T10:00:00Z", amount_cents: 50_000, refunded_cents: 0, recorded_method: null, payment_channel: "card", donation_checkout_details: { ...donor } }],
              error: null,
            }),
          };
        },
      }),
    } as unknown as SupabaseClient;
    const rows = await supabaseReceiptStore(db).donorDetailsFor(["g1"]);
    for (const col of ["email", "phone", "id_number_encrypted", "tax_reference_encrypted"]) expect(asked).toContain(col);
    expect(rows[0].donor).toMatchObject({ email: donor.email, phone: donor.phone, id_number_encrypted: "v1:cipher-id" });
  });
});
