import { describe, expect, it } from "vitest";
import { applicationChecklist, applicationSteps, isComplete } from "@/lib/charity/checklist";

const charity = { name_en: "Meals", legal_name_en: "Meals NPC", npo_number: "123-456 NPO", pbo_number: "930012345", s18a_reference: "930012345", address_line1: "1 Main Rd", city: "Durban", postal_code: "4001" };
const priv = { contact_name: "Thandi", contact_email: "t@example.co.za", bank_set: true };
const papers = ["bank_confirmation", "pbo_approval", "s18a_approval"];

describe("the receipting mandate can follow after submitting (Yehuda, 25/11/2026)", () => {
  it("an s18A charity with every paper but the mandate can submit, and its Documents step is done", () => {
    const items = applicationChecklist({ charity, priv, documentTypes: papers } as never);
    expect(items.find((i) => i.key === "receipting_mandate")).toMatchObject({ done: false, optional: true });
    expect(isComplete(items)).toBe(true);
    expect(applicationSteps(items).find((s) => s.key === "documents")?.done).toBe(true);
  });

  it("the s18A approval letter is still required", () => {
    const items = applicationChecklist({ charity, priv, documentTypes: ["bank_confirmation", "pbo_approval"] } as never);
    expect(isComplete(items)).toBe(false);
  });
});

describe("the contact step for a viewer, who doesn't see the contact details (Yehuda, 07/12/2026)", () => {
  it("is done when the contact is saved, though the details are left out for them", () => {
    const hidden = { contact_name: null, contact_email: null, bank_set: true, contact_set: true };
    expect(applicationChecklist({ charity, priv: hidden, documentTypes: papers } as never).find((i) => i.key === "contact")?.done).toBe(true);
    const missing = { ...hidden, contact_set: false };
    expect(applicationChecklist({ charity, priv: missing, documentTypes: papers } as never).find((i) => i.key === "contact")?.done).toBe(false);
  });
});

describe("only organisations with s18A approval (Yehuda, 08/12/2026: \"We only taking with 18A\")", () => {
  it("an NPO number alone doesn't finish Your organisation: the PBO and s18A reference numbers are needed", () => {
    for (const missing of ["pbo_number", "s18a_reference"]) {
      const items = applicationChecklist({ charity: { ...charity, [missing]: null }, priv, documentTypes: papers } as never);
      expect(items.find((i) => i.key === "organisation")?.done, missing).toBe(false);
      expect(isComplete(items), missing).toBe(false);
    }
  });

  it("always asks for the PBO and s18A approval letters, whatever numbers were given", () => {
    const items = applicationChecklist({ charity: { ...charity, pbo_number: null, s18a_reference: null }, priv, documentTypes: [] } as never);
    for (const key of ["pbo_approval", "s18a_approval"]) expect(items.find((i) => i.key === key), key).toMatchObject({ done: false });
    expect(items.find((i) => i.key === "receipting_mandate")).toMatchObject({ optional: true });
  });
});
