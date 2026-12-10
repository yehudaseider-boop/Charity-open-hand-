import { describe, expect, it } from "vitest";
import { amountProblem } from "../apps/mobile/src/lib/amount-input";
import { GOAL_CEILING_PER_MONTH_CENTS } from "../apps/mobile/src/lib/goals";

// The app's amount boxes (income, given elsewhere, goals). Break-it, 10/12/2026: "Given elsewhere" saved R99 999 999 999.
describe("an amount typed in the app", () => {
  const gift = (text: string) => amountProblem(text, "180 or 180.50", { cents: GOAL_CEILING_PER_MONTH_CENTS, what: "One gift" });

  it("takes an ordinary amount, with SA spaces and a decimal comma", () => {
    expect(gift("180")).toBeNull();
    expect(gift("1 250")).toBeNull();
    expect(gift("12,50")).toBeNull();
    expect(gift("1000000")).toBeNull();
  });

  it("says plainly what's wrong with nothing, zero, letters or a minus", () => {
    for (const bad of ["", "0", "abc", "-50"]) expect(gift(bad)).toBe("Enter an amount in Rand, for example 180 or 180.50");
  });

  it("asks for a space, not a comma, for thousands", () => {
    expect(gift("12,000")).toMatch(/space or nothing for thousands/);
  });

  it("calls more than the largest gift a typo, kindly, with the limit in Rand", () => {
    expect(gift("1000000.01")).toBe("That looks like a typo. One gift can be up to R1 000 000");
    expect(gift("99999999999")).toBe("That looks like a typo. One gift can be up to R1 000 000");
  });

  it("has no ceiling where none is asked for", () => {
    expect(amountProblem("99999999999", "25000")).toBeNull();
  });
});
