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

const org = { name_en: "Meals Fund", legal_name_en: "Meals Fund NPC" };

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

  it("accepts NPO numbers in the shape the page shows (123-456 NPO), typed loosely", () => {
    for (const npo of ["123-456 NPO", "123-456", "123 456 npo", "123456NPO", "123456", "123-456-NPO"]) {
      expect(organisationSchema.safeParse({ ...org, npo_number: npo }).success, npo).toBe(true);
    }
  });

  it("refuses an NPO number that isn't one, in plain words", () => {
    for (const npo of ["hello", "12-34", "1234567 NPO", "NPO"]) {
      expect(msgs(organisationSchema.safeParse({ ...org, npo_number: npo }), "npo_number"), npo).toEqual([
        "That doesn't look like an NPO number. It has 6 digits, for example 123-456 NPO.",
      ]);
    }
  });

  it("a PBO reference number must have digits in it", () => {
    expect(organisationSchema.safeParse({ ...org, pbo_number: "930012345" }).success).toBe(true);
    expect(msgs(organisationSchema.safeParse({ ...org, pbo_number: "hello" }), "pbo_number")).toEqual([
      "That doesn't look like a PBO reference number. Copy it from your PBO approval letter from SARS.",
    ]);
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
  const page = readFileSync("src/app/charity-admin/[id]/donors/page.tsx", "utf8");
  it("offers Email these donors only when the list has donors on it", () => {
    expect(page).toMatch(/emailableOnList && \(\(group && !tag && !q\) \|\| \(tag && !group && !q\)\)/);
  });
  it("the Sort by box sits under its label, so the chosen option has the row's width at 375px", () => {
    const label = page.match(/<label[^>]*>\s*<span[^>]*>Sort by<\/span>/)?.[0] ?? "";
    expect(label).toMatch(/flex-col/);
    expect(label).toMatch(/basis-full/);
  });
});
