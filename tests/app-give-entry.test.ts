/**
 * Where "Give" leads in the app, and when the give screen may show its own form (review 05/12/2026). In-app giving is
 * off in store builds (Yehuda, 04/12/2026): there the give screen only says "Give on our website", and every way into
 * it, Progress's waiting gifts included, goes through openGiveScreen.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SAVED_CARD_REMOVE_LATER, SAVED_CARD_UNCHECKED } from "../apps/mobile/src/lib/give-checks";

const pushed = vi.hoisted(() => [] as unknown[]);
// The phone app's own copy of expo-router (the website has none), replaced so nothing native loads.
vi.mock("../apps/mobile/node_modules/expo-router/build/index.js", () => ({ router: { push: (r: unknown) => void pushed.push(r) } }));
vi.mock("../apps/mobile/src/lib/supabase", () => ({ supabase: null }));
vi.mock("../apps/mobile/src/lib/test-build", () => ({ TEST_BUILD: false }));
vi.mock("../apps/mobile/src/lib/website", () => ({ SITE_URL: "https://test.givezy.co.za" }));
vi.mock("../apps/mobile/src/lib/giving-switches", () => ({ IN_APP_GIVING: false, SAVED_CARDS: false }));

// Loaded by a path the website's type check doesn't follow: give-entry.ts reaches test-build.ts, whose __DEV__ only the
// phone app's own type check knows (that check covers give-entry.ts itself).
type GiveEntry = {
  giveScreenOpens(s: { giveInApp: boolean; preview: boolean; closedByServer: boolean }): boolean;
  giveRoute(giveInApp: boolean, slug: string, extra?: { label?: string; campaign?: string }): unknown;
  openGiveScreen(slug: string, extra?: { label?: string; campaign?: string }): void;
};
const giveEntryPath = "../apps/mobile/src/lib/give-entry";
const { giveScreenOpens, giveRoute, openGiveScreen } = (await import(/* @vite-ignore */ giveEntryPath)) as GiveEntry;
const app = (f: string) => readFileSync(path.resolve(import.meta.dirname, "../apps/mobile", f), "utf8");

describe("whether the give screen shows its form", () => {
  it("never live with giving in the app switched off, as in store builds", () => {
    expect(giveScreenOpens({ giveInApp: false, preview: false, closedByServer: false })).toBe(false);
    expect(giveScreenOpens({ giveInApp: false, preview: false, closedByServer: true })).toBe(false);
  });
  it("live with it on, unless the server has closed it", () => {
    expect(giveScreenOpens({ giveInApp: true, preview: false, closedByServer: false })).toBe(true);
    expect(giveScreenOpens({ giveInApp: true, preview: false, closedByServer: true })).toBe(false);
  });
  it("always in the design preview, where nothing is charged", () => {
    expect(giveScreenOpens({ giveInApp: false, preview: true, closedByServer: false })).toBe(true);
    expect(giveScreenOpens({ giveInApp: false, preview: true, closedByServer: true })).toBe(true);
  });
  it("is what the give screen uses, with the in-app switch", () => {
    expect(app("src/app/give/[slug].tsx")).toMatch(/const closedHere = !giveScreenOpens\(\{ giveInApp: GIVE_IN_APP, preview,/);
  });
});

describe("where Give leads", () => {
  it("the give screen only when giving in the app is on, else the charity's page with its give sheet", () => {
    expect(giveRoute(true, "soup-kitchen", { campaign: "c1" })).toEqual({ pathname: "/give/[slug]", params: { slug: "soup-kitchen", campaign: "c1" } });
    expect(giveRoute(false, "soup-kitchen", { campaign: "c1" })).toEqual({ pathname: "/charity/[slug]", params: { slug: "soup-kitchen", sheet: "give" } });
  });
  it("openGiveScreen follows the switch (off here, as in a store build)", () => {
    pushed.length = 0;
    openGiveScreen("soup-kitchen");
    expect(pushed).toEqual([{ pathname: "/charity/[slug]", params: { slug: "soup-kitchen", sheet: "give" } }]);
  });
  it("nothing else pushes the give screen directly: Progress's waiting gifts go through openGiveScreen", () => {
    expect(app("src/components/pending-gifts.tsx")).not.toMatch(/pathname: "\/give\/\[slug\]"/);
    expect(app("src/components/pending-gifts.tsx")).toContain("openGiveScreen(g.slug)");
  });
});

describe("a saved-card gift whose answer was lost, on Progress (reviews 05 and 06/12/2026)", () => {
  const src = app("src/components/pending-gifts.tsx");
  const card = src.slice(src.indexOf("if (!g.reference) {"), src.indexOf("const checking = s.kind"));
  // The card: the in-app words, the switched-off words, then what both share (Done and the contact line).
  const shared = card.indexOf("{/* Always a way out");
  const on = card.slice(card.indexOf("{GIVE_IN_APP ? ("), card.indexOf(") : ("));
  const off = card.slice(card.indexOf(") : ("), shared);
  const both = card.slice(shared);
  it("promises a check and no double charge only with giving in the app on, the only way that check exists", () => {
    expect(on).toContain("we check first, and never charge twice");
    expect(on).toContain('label="Open your gift"');
    // Nowhere else in the file: not in the "off" words, nor anywhere outside the card.
    expect(src.split("never charge twice").length - 1).toBe(1);
    expect(src.split('label="Open your gift"').length - 1).toBe(1);
  });
  it("with it off (store builds), no button: says it can't be checked here and not to give again yet", () => {
    // Nothing alerts the team, so it never says we will look at it: the donor checks with us (contact line below).
    expect(off).toContain("${SAVED_CARD_UNCHECKED}");
    expect(SAVED_CARD_UNCHECKED).toBe("We can't check it from this app, so please don't give again until you've checked with us.");
    expect(off).not.toMatch(/we've looked at it|we'll look/);
    expect(off).not.toContain("<Button");
    expect(both).toContain("{helpLine()}");
  });
  it("always has a way out, on or off: Done, asked first like the other waiting card, removing only this attempt", () => {
    // With the switch on but giving switched off on the server, the give screen can't settle it, so Done is for both.
    expect(shared).toBeGreaterThan(0);
    expect(both).toContain('label="Done"');
    expect(on + off).not.toContain('label="Done"');
    expect(both).toMatch(/confirmThen\(\s*"Remove this gift\?",[\s\S]*"Remove",\s*\(\) => void \(g\.attemptId \? dropPendingAttempt\(owner, g\.slug, g\.attemptId\) : undefined\),\s*"Keep it",/);
    // The other waiting card asks the same question.
    expect(src.split('"Remove this gift?"').length - 1).toBe(2);
  });
});

describe("the give screen's website-only view with a saved-card gift still unanswered (review 06/12/2026)", () => {
  // Giving here off in this build, or switched off on the server for everyone: the website knows nothing of the attempt.
  const src = app("src/app/give/[slug].tsx");
  const held = src.slice(src.indexOf("if (closedHere && heldAttempt) {"), src.indexOf("  if (closedHere) {"));
  it("comes before the plain website view, so it is the one shown", () => {
    expect(src.indexOf("if (closedHere && heldAttempt) {")).toBeGreaterThan(0);
    expect(src.indexOf("if (closedHere && heldAttempt) {")).toBeLessThan(src.indexOf("  if (closedHere) {"));
  });
  it("warns plainly, with a person to reach, and offers no way to give on the website", () => {
    expect(held).toContain("${SAVED_CARD_UNCHECKED} ${SAVED_CARD_REMOVE_LATER}");
    expect(SAVED_CARD_REMOVE_LATER).toBe("Once you've checked with us, you can remove it on Progress.");
    expect(held).toContain("{helpLine()}");
    expect(held).not.toContain("Give on our website");
    expect(held).not.toContain("openUrl(");
    expect(held).not.toMatch(/never charge twice/);
  });
});
