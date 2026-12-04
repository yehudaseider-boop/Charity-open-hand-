import { describe, expect, it } from "vitest";
import { notFoundWords } from "@/lib/not-found-words";

/** Page not found's words (review 04/12/2026): "you don't have access" only where access applies. */
describe("Page not found", () => {
  it("says a public page doesn't exist, without talking about access", () => {
    for (const p of ["/c/no-such-charity", "/c/no-such-charity/donate?cents=5000", "/nope", "/accounting", null]) {
      expect(notFoundWords(p)).not.toMatch(/access/);
    }
  });
  it("keeps the access words in signed-in areas", () => {
    for (const p of ["/account/tax-pack/2099", "/charity-admin/x/donors/y", "/admin"]) {
      expect(notFoundWords(p)).toContain("or you don't have access to it");
    }
  });
});
