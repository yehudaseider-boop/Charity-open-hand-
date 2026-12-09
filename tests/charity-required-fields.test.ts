/** Every dashboard form says what is missing in plain words: never the validation library's own text. */
import { describe, expect, it } from "vitest";
import { addressSchema, bankSchema, contactSchema, organisationSchema, profileSchema } from "@/lib/charity/validation";

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) => (r.success ? [] : (r.error?.issues ?? []).map((i) => i.message));

describe("empty dashboard forms", () => {
  it("name every missing field plainly", () => {
    for (const [name, schema] of Object.entries({ organisationSchema, addressSchema, contactSchema, bankSchema, profileSchema })) {
      const r = schema.safeParse({});
      expect(r.success, name).toBe(false);
      const all = messages(r);
      expect(all.length, name).toBeGreaterThan(0);
      for (const m of all) expect(m, `${name}: ${m}`).not.toMatch(/Invalid input|expected string|received undefined|Required/);
    }
  });
  it("the address and bank forms ask for the postal code, account number and branch code by name", () => {
    expect(messages(addressSchema.safeParse({}))).toContain("Enter the postal code");
    const bank = messages(bankSchema.safeParse({}));
    expect(bank).toContain("Enter the account number");
    expect(bank).toContain("Enter the branch code");
  });
});

describe("a missing box's message keeps a short form as written (09/12/2026: it read \"pbo\" and \"s18a\")", () => {
  it("says PBO and s18A, and still lower-cases an ordinary first word", () => {
    const r = organisationSchema.safeParse({ name_en: "", legal_name_en: "x", pbo_number: "", s18a_reference: "" });
    expect(r.success).toBe(false);
    const messages = r.success ? [] : r.error.issues.map((i) => i.message);
    expect(messages).toContain("Enter the PBO reference number");
    expect(messages).toContain("Enter the s18A reference number");
    expect(messages).toContain("Enter the name donors will see");
    expect(messages.join(" ")).not.toMatch(/\bpbo\b|s18a /);
  });
});
