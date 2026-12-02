/** Search forgives one typing slip in a cause's name, only when nothing was found as typed (01/12/2026, Yehuda). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canForgive, matchesCauseName, matchesCauseNameForgiving, matchesSearchForgiving, nearCausesLine, nearNamesLine, oneSlipApart } from "@/lib/charity/search-text";

/** The causes on the test site (01/12/2026). */
const CAUSES = ["Animals", "Arts and culture", "Children and youth", "Disability", "Disaster relief", "Education", "Elderly care", "Environment", "Faith communities", "Food and welfare", "Health", "Housing and shelter", "Medical support"];
const forgiven = (typed: string) => CAUSES.filter((c) => matchesCauseNameForgiving(typed, c));

describe("one typing slip", () => {
  it("is one letter wrong, missing, extra, or two neighbours swapped", () => {
    expect(oneSlipApart("good", "food")).toBe(true);
    expect(oneSlipApart("welfre", "welfare")).toBe(true);
    expect(oneSlipApart("foood", "food")).toBe(true);
    expect(oneSlipApart("fodo", "food")).toBe(true);
    expect(oneSlipApart("food", "food")).toBe(true);
    expect(oneSlipApart("goad", "food")).toBe(false);
    expect(oneSlipApart("fd", "food")).toBe(false);
  });
});

describe("a cause named with one slip", () => {
  it("finds the cause the person meant", () => {
    expect(forgiven("good")).toEqual(["Food and welfare"]);
    expect(forgiven("welfre")).toEqual(["Food and welfare"]);
    expect(forgiven("helth")).toEqual(["Health"]);
    expect(forgiven("animls")).toEqual(["Animals"]);
    expect(forgiven("educaton")).toEqual(["Education"]);
    expect(forgiven("elderly cair")).toEqual(["Elderly care"]);
    expect(forgiven("chidren")).toEqual(["Children and youth"]);
  });

  it("still finds what the exact rule finds, and never forgives short words", () => {
    for (const typed of ["food", "welfare", "food welfare", "child", "anim"]) {
      expect(forgiven(typed)).toEqual(CAUSES.filter((c) => matchesCauseName(typed, c)));
    }
    expect(forgiven("men")).toEqual([]);
    expect(forgiven("fod")).toEqual([]);
    expect(forgiven("ar")).toEqual(CAUSES.filter((c) => matchesCauseName("ar", c)));
  });

  it("doesn't turn unrelated words into a cause", () => {
    for (const typed of ["zebra", "johannesburg", "soweto", "kids", "pets", "church"]) expect([typed, forgiven(typed)]).toEqual([typed, []]);
  });

  it("is why it is only a fallback: 'south' is one slip from 'youth'", () => {
    expect(forgiven("south")).toEqual(["Children and youth"]);
    expect(matchesCauseName("south", "Children and youth")).toBe(false);
  });

  it("says plainly what was shown instead", () => {
    expect(nearCausesLine(" good ", ["Food and welfare"])).toBe("Nothing matched “good”, so here are charities in Food and welfare.");
    expect(nearCausesLine("x", ["Health", "Animals", "Education"])).toBe("Nothing matched “x”, so here are charities in Health, Animals and Education.");
  });
});

describe("charity names and areas, one typing slip forgiven (02/12/2026)", () => {
  const name = ["Northcliff Meals Fund", "Northcliff", "Johannesburg"];
  it("finds a name or area with one slip in a word of four letters or more", () => {
    expect(matchesSearchForgiving("Nortcliff", name)).toBe(true);
    expect(matchesSearchForgiving("northclif meals", name)).toBe(true);
    expect(matchesSearchForgiving("Johanesburg", name)).toBe(true);
    expect(matchesSearchForgiving("meals fnud", name)).toBe(true);
    expect(matchesSearchForgiving("Café", ["Cafe Hope"])).toBe(true);
  });
  it("short words must be there as typed, and two slips in one word are too many", () => {
    expect(matchesSearchForgiving("fnd", name)).toBe(false);
    expect(matchesSearchForgiving("nrthclff", name)).toBe(false);
    expect(matchesSearchForgiving("zebra", name)).toBe(false);
    expect(matchesSearchForgiving("   ", name)).toBe(false);
  });
  it("words stay in order", () => {
    expect(matchesSearchForgiving("fund meals", ["Northcliff Meals Fund"])).toBe(false);
  });
  it("says plainly that these are the closest names", () => {
    expect(nearNamesLine(" Nortcliff ")).toBe("Nothing matched “Nortcliff” exactly, so here are the closest names.");
  });
});

describe("the Find a charity search box (02/12/2026)", () => {
  it("shows what was typed in ink, not white on its white box", () => {
    const box = readFileSync("src/components/charity-search.tsx", "utf8");
    expect(box).toMatch(/<input[\s\S]*?name="q"[\s\S]*?className="[^"]*\btext-navy\b/);
  });
  it("the website shows the closest names before a near cause", () => {
    const view = readFileSync("src/app/charities/view.tsx", "utf8");
    expect(view).toContain("matchesSearchForgiving(search, [r.name_en, r.suburb, r.city])");
    expect(view).toContain("nearNames ? nearNamesLine(q)");
  });
});

describe("a search with no word long enough to forgive (code review 02/12/2026)", () => {
  it("can't find anything new by forgiving, so the whole list isn't read for it", () => {
    expect(canForgive("fod")).toBe(false);
    expect(canForgive("ab cd efg")).toBe(false);
    expect(canForgive("")).toBe(false);
    expect(canForgive("good")).toBe(true);
    expect(canForgive("an Nortcliff")).toBe(true);
    const view = readFileSync("src/app/charities/view.tsx", "utf8");
    expect(view).toContain("if (search && charities.length === 0 && canForgive(search))");
  });
});
