/**
 * Real-person test of the new-charity journey (02/12/2026): the start form, the Organisation and Address steps, the
 * page address made from a name, and two words on the application and Donors pages.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addressSchema, organisationSchema } from "@/lib/charity/validation";
import { slugify } from "@/lib/charity/slug";
import { startSchema, START_NAME_MAX } from "@/lib/charity/start-schema";

const msgs = (r: { success: boolean; error?: { issues: { message: string; path: PropertyKey[] }[] } }, field?: string) =>
  r.success ? [] : (r.error?.issues ?? []).filter((i) => !field || i.path[0] === field).map((i) => i.message);

const org = { name_en: "Meals Fund", legal_name_en: "Meals Fund NPC", pbo_number: "930012345", s18a_reference: "0930/012/345" };

describe("/apply start form", () => {
  it("an empty or one-letter name asks for the name", () => {
    expect(msgs(startSchema.safeParse({}))).toEqual(["Enter your organisation's name"]);
    expect(msgs(startSchema.safeParse({ name_en: "A" }))).toEqual(["Enter your organisation's name"]);
  });
  it("a too-long name says the limit, not 'Enter your organisation's name'", () => {
    const m = msgs(startSchema.safeParse({ name_en: "A".repeat(START_NAME_MAX + 1) }));
    expect(m).toEqual([`Please keep the name to ${START_NAME_MAX} characters or fewer`]);
  });
  it("the box stops at the same limit as the check", () => {
    const form = readFileSync("src/app/apply/start-form.tsx", "utf8");
    expect(form).toMatch(/maxLength=\{START_NAME_MAX\}/);
    expect(START_NAME_MAX).toBe(120);
  });
});

describe("Organisation step", () => {
  it("an empty name uses the field's label", () => {
    expect(msgs(organisationSchema.safeParse({ legal_name_en: "X", npo_number: "123-456 NPO" }), "name_en")).toEqual(["Enter the name donors will see"]);
  });

  // 02/12/2026, Yehuda: "make rules but not so harsh so hello wouldn't work but numbers would"; every charity is still
  // checked against the public register by a person before approval.
  it("accepts any NPO number made of digits, typed loosely", () => {
    for (const npo of ["123-456 NPO", "123-456", "123 456 npo", "123456NPO", "123456", "123-456-NPO", "1234567 NPO", "012/345 NPO", "NPO 123-456", "999"]) {
      expect(organisationSchema.safeParse({ ...org, npo_number: npo }).success, npo).toBe(true);
    }
  });

  it("refuses words, letters mixed in, or too few digits, in plain words", () => {
    for (const npo of ["hello", "12", "NPO", "12a456", "123-456 ABC", "--"]) {
      expect(msgs(organisationSchema.safeParse({ ...org, npo_number: npo }), "npo_number"), npo).toEqual([
        "That doesn't look like an NPO number. Type the number from your NPO certificate, for example 123-456 NPO.",
      ]);
    }
  });

  it("a PBO reference number must be made of digits", () => {
    for (const pbo of ["930012345", "930 012 345", "PBO 930012345"]) {
      expect(organisationSchema.safeParse({ ...org, pbo_number: pbo }).success, pbo).toBe(true);
    }
    for (const pbo of ["hello", "93a0012345", "12"]) {
      expect(msgs(organisationSchema.safeParse({ ...org, pbo_number: pbo }), "pbo_number"), pbo).toEqual([
        "That doesn't look like a PBO reference number. Copy it from your PBO approval letter from SARS.",
      ]);
    }
  });
});

describe("Organisation step: s18A only (Yehuda, 08/12/2026: \"We only taking with 18A\")", () => {
  it("asks for the PBO and s18A reference numbers; the NPO number is optional", () => {
    const r = organisationSchema.safeParse({ name_en: org.name_en, legal_name_en: org.legal_name_en });
    expect(r.success).toBe(false);
    expect(msgs(r, "pbo_number").length).toBe(1);
    expect(msgs(r, "s18a_reference").length).toBe(1);
    expect(organisationSchema.safeParse({ ...org, s18a_reference: "  " }).success).toBe(false);
    expect(organisationSchema.safeParse(org).success).toBe(true);
  });
});

describe("Address step", () => {
  it("a postal code of the wrong length says postal codes have 4 digits", () => {
    const base = { address_line1: "1 Main Rd", city: "Durban" };
    for (const pc of ["12345", "123", "abcd"]) {
      expect(msgs(addressSchema.safeParse({ ...base, postal_code: pc }), "postal_code"), pc).toEqual(["Postal codes have 4 digits"]);
    }
    expect(addressSchema.safeParse({ ...base, postal_code: "4001" }).success).toBe(true);
  });
});

describe("page address from a name", () => {
  it("a name with no Latin letters gets a readable, unique address, not plain 'charity'", () => {
    expect(slugify("שלום עולם")).toMatch(/^charity-[a-z0-9]{6}$/);
    expect(slugify("مرحبا")).toMatch(/^charity-[a-z0-9]{6}$/);
    expect(new Set(Array.from({ length: 20 }, () => slugify("草"))).size).toBeGreaterThan(1);
  });
  it("Latin names are unchanged", () => {
    expect(slugify("Meals & More Fund")).toBe("meals-and-more-fund");
  });
});

describe("the application's progress card", () => {
  it("says what is true: each step saves when Save is pressed", () => {
    const page = readFileSync("src/app/charity-admin/[id]/application/page.tsx", "utf8");
    expect(page).not.toMatch(/saves as you go/);
    expect(page).toMatch(/Each step saves when you press Save/);
  });
});

describe("Donors page", () => {
  // Since 07/12/2026 the list's look (search, sort, filters, rows) is shared with the demo, in list-parts.tsx.
  const page = readFileSync("src/app/charity-admin/[id]/donors/list-parts.tsx", "utf8");
  it("offers to write an email only when someone chosen can get it", () => {
    // 02/12/2026 an empty Lapsed list offered "Email these donors"; now Email asks first and links on only with someone to email.
    const bar = readFileSync("src/app/charity-admin/[id]/donors/bulk.tsx", "utf8");
    expect(bar).toMatch(/c\.goesCount && c\.emailTo && actions\.emailBase/);
  });
  it("the Sort by box sits under its label, so the chosen option has the row's width at 375px", () => {
    const label = page.match(/<label[^>]*>\s*<span[^>]*>Sort by<\/span>/)?.[0] ?? "";
    expect(label).toMatch(/flex-col/);
    expect(label).toMatch(/basis-full/);
  });
});
