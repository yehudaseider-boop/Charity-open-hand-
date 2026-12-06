import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A shared phone (review 06/12/2026): when the person using the app changes, the give screen drops everything of the
// last person's. Rendering the screen isn't practical in these tests (its native packages), so this reads its source:
// every piece of state on the screen is either reset in the person-change block, or listed here as kept, with why.
// Comments are taken out first, so a setter named in a comment never counts as a reset.
const src = readFileSync(new URL("../apps/mobile/src/app/give/[slug].tsx", import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "")
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
const raw = readFileSync(new URL("../apps/mobile/src/app/give/[slug].tsx", import.meta.url), "utf8");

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
// The block is found by its marker comments (in the source as written), then read without comments.
const start = raw.indexOf("// person-change reset: start");
const end = raw.indexOf("// person-change reset: end");
const block = raw
  .slice(start, end)
  .split("\n")
  .filter((l) => !l.trim().startsWith("//"))
  .join("\n");
// Only a line that is the call itself counts: `setX(` at the start of the line.
const resets = (setter: string) => new RegExp(`^\\s*${setter}\\(`, "m").test(block);

// Refs that hold something of a person's: each is let go of when the person changes (the layout effect that moves the
// person counter on), or kept with a reason.
const REFS_RESET = ["attemptRef", "rememberTouched", "restoredFor"];
const REFS_KEPT: Record<string, string> = {
  filledFrom: "which remembered details filled the form: the details effect takes them off again for the next person",
};
// Refs that never hold anything of a person's.
const REFS_NO_PERSON: Record<string, string> = {
  scrollRef: "the scroll view",
  amountRef: "the amount box",
  busyRef: "whether a tap holds the screen",
  leftRef: "whether the screen was left",
  personEpoch: "counts person changes",
  attemptOwner: "whose screen the attempt id belonged to: the reset's own bookkeeping",
  ownerNow: "who is signed in now, for code still running",
  restoreSkipped: "whether a pick-up waits for the screen to be free",
};
const refs = [...src.matchAll(/const (\w+) = useRef\b/g)].map((m) => m[1]);
const personEffect = (() => {
  const i = src.indexOf("if (personChanged(attemptOwner.current, person))");
  return src.slice(i, src.indexOf("}", i));
})();

describe("the give screen when the person changes", () => {
  it("has the reset block", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(states.length).toBeGreaterThan(40);
  });

  it("resets every piece of state, or keeps it on purpose", () => {
    const missed = states.filter((s) => !(s.name in KEPT) && !resets(s.setter)).map((s) => s.name);
    expect(missed).toEqual([]);
  });

  it("resets the last person's consent, choices and details (the ones a review found missing)", () => {
    for (const setter of ["setAgreed", "setAuthorisedTotal", "setErrors", "setWant18a", "setS18aWhen", "setUseSavedId", "setNoNews", "setDedicating", "setDedicate", "setEditingDetails", "setMore", "setOwnAmountOpen"]) {
      expect(resets(setter)).toBe(true);
    }
  });

  it("lists as kept only state the screen still has", () => {
    const names = new Set(states.map((s) => s.name));
    expect(Object.keys(KEPT).filter((k) => !names.has(k))).toEqual([]);
  });

  it("lets go of the last person's refs, or keeps them on purpose", () => {
    expect(personEffect.length).toBeGreaterThan(0);
    for (const ref of REFS_RESET) expect(personEffect).toMatch(new RegExp(`${ref}\\.current = `));
    for (const ref of Object.keys(REFS_KEPT)) expect(src).toContain(`const ${ref} = useRef`);
  });

  it("every ref on the screen is let go of, kept with a reason, or holds nothing of a person's", () => {
    expect(refs.length).toBeGreaterThan(8);
    const listed = new Set([...REFS_RESET, ...Object.keys(REFS_KEPT), ...Object.keys(REFS_NO_PERSON)]);
    expect(refs.filter((r) => !listed.has(r))).toEqual([]);
    expect([...listed].filter((r) => !refs.includes(r))).toEqual([]);
  });
});
