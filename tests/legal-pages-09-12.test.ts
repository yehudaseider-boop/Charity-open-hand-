import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { providerNameForPolicy } from "@/lib/gateway/active";
import { DELETED_LIST, KEPT_WHY, deletionEmail } from "@/lib/delete-account";
import { POLICY_VERSION, policyVersionLabel } from "@/lib/policy";
import { legalConfig } from "@/config/legal";

// The legal wording put on the site from the legal doc of 09/12/2026, after checking it against the code.
describe("legal pages, 09/12/2026", () => {
  it("names the payment provider that is switched on, and both on the test gateway", () => {
    expect(providerNameForPolicy("stitch")).toBe("Stitch");
    expect(providerNameForPolicy("paystack")).toBe("Paystack");
    expect(providerNameForPolicy("test")).toBe("Paystack or Stitch");
  });

  it("names no provider in the pages themselves (only the gateway folder may)", () => {
    for (const p of ["src/app/privacy/page.tsx", "src/app/terms/page.tsx"]) {
      expect(readFileSync(p, "utf8")).not.toMatch(/paystack|stitch/i);
    }
  });

  it("uses the house terms, and names Givy's provider only while Givy is on", () => {
    const terms = readFileSync("src/app/terms/page.tsx", "utf8");
    const privacy = readFileSync("src/app/privacy/page.tsx", "utf8");
    expect(terms + privacy).not.toMatch(/monthly gift/i);
    expect(terms).toMatch(/s18A receipts/);
    expect(privacy).toMatch(/assistantOn\(\)/);
  });

  it("lists everything the erasure deletes and keeps, as the code does", () => {
    expect(DELETED_LIST.some((l) => /honour or memory/.test(l) && /notes, tags or reminders/.test(l))).toBe(true);
    expect(KEPT_WHY).toMatch(/at least five years/);
    expect(deletionEmail("hello@givezy.co.za").text).toMatch(/your saved charities and the giving you logged yourself/);
  });

  it("carries the new version, so signed-in people agree again, and stays a draft until Yosef signs off", () => {
    expect(policyVersionLabel(POLICY_VERSION)).toBe("09/12/2026 (draft)");
    expect(legalConfig.reviewedByLegal).toBe(false);
  });
});
