import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A shared phone (review 06/12/2026): when the person using the app changes, the give screen drops everything of the
// last person's. Rendering the screen isn't practical in these tests (its native packages), so this reads its source:
// every piece of state on the screen is either reset in the person-change block, or listed here as kept, with why.
const src = readFileSync(new URL("../apps/mobile/src/app/give/[slug].tsx", import.meta.url), "utf8");

const KEPT: Record<string, string> = {
  keyboardUp: "the phone's keyboard, not a person's",
  invited: "whether this phone was asked about a goal (first-run, the phone's own)",
  newDonor: "the phone's first-run answer",
  campaignClosed: "a fact about the campaign, true for anyone",
  errorsAmount: "follows the amount by itself (reset above)",
  messageBox: "a layout measurement",
  messageContent: "a layout measurement",
  messageAtEnd: "a layout measurement",
  sectionY: "layout positions",
  busy: "an earlier tap still holds the Give button, so it stays visibly busy until that tap ends",
  demoShown: "the design preview only",
  shownFor: "whose screen it is: the reset itself",
  restoreTick: "asks for the kept gift to be looked for again",
};

const states = [...src.matchAll(/const \[(\w+), (\w+)\] = useState/g)].map((m) => ({ name: m[1], setter: m[2] }));
const start = src.indexOf("// person-change reset: start");
const end = src.indexOf("// person-change reset: end");
const block = src.slice(start, end);

describe("the give screen when the person changes", () => {
  it("has the reset block", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(states.length).toBeGreaterThan(40);
  });

  it("resets every piece of state, or keeps it on purpose", () => {
    const missed = states.filter((s) => !(s.name in KEPT) && !block.includes(`${s.setter}(`)).map((s) => s.name);
    expect(missed).toEqual([]);
  });

  it("resets the last person's consent, choices and details (the ones a review found missing)", () => {
    for (const setter of ["setAgreed", "setAuthorisedTotal", "setErrors", "setWant18a", "setS18aWhen", "setUseSavedId", "setNoNews", "setDedicating", "setDedicate", "setEditingDetails", "setMore", "setOwnAmountOpen"]) {
      expect(block).toContain(`${setter}(`);
    }
  });

  it("lists as kept only state the screen still has", () => {
    const names = new Set(states.map((s) => s.name));
    expect(Object.keys(KEPT).filter((k) => !names.has(k))).toEqual([]);
  });
});
