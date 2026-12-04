/**
 * Store-rules check, app side (04/12/2026): a store build never falls back to the design preview's sample data or the
 * in-app give form when its settings are missing (row 1); the app never offers or mentions a contribution to Givezy
 * (row 3; Yehuda, 04/12/2026: only the card charge cover); and the Android permissions the app never uses are blocked (row 20).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { giveInApp, setupMissing } from "../apps/mobile/src/lib/setup-check";
import { PROMISE_LINE } from "../apps/mobile/src/lib/give-flow";

const app = (p: string) => readFileSync(join(__dirname, "../apps/mobile", p), "utf8");
const SITE = "https://givezy.co.za";

describe("a copy of the app without its settings (row 1)", () => {
  it("a store build with a setting missing shows can't connect, never the sample preview", () => {
    expect(setupMissing({ previewAllowed: false, database: false, site: SITE })).toBe(true);
    expect(setupMissing({ previewAllowed: false, database: true, site: undefined })).toBe(true);
    expect(setupMissing({ previewAllowed: false, database: true, site: "http://givezy.co.za" })).toBe(true);
    expect(setupMissing({ previewAllowed: false, database: true, site: "" })).toBe(true);
    expect(setupMissing({ previewAllowed: false, database: true, site: SITE })).toBe(false);
  });
  it("a test build and the web preview keep the sample preview", () => {
    expect(setupMissing({ previewAllowed: true, database: false, site: undefined })).toBe(false);
    expect(setupMissing({ previewAllowed: true, database: true, site: undefined })).toBe(false);
  });
  it("the in-app give form needs the switch, the website and the database; the preview may try it", () => {
    const store = { previewAllowed: false, database: true, site: SITE };
    expect(giveInApp({ ...store, inAppGiving: false })).toBe(false);
    expect(giveInApp({ ...store, inAppGiving: true })).toBe(true);
    expect(giveInApp({ ...store, site: undefined, inAppGiving: true })).toBe(false);
    expect(giveInApp({ ...store, database: false, inAppGiving: true })).toBe(false);
    expect(giveInApp({ previewAllowed: true, database: false, site: undefined, inAppGiving: false })).toBe(true);
    // A test build with a database follows the switch, like a store build.
    expect(giveInApp({ previewAllowed: true, database: true, site: SITE, inAppGiving: false })).toBe(false);
  });
  it("the app's root shows can't connect before anything else, and the web preview counts as a preview", () => {
    const layout = app("src/app/_layout.tsx");
    expect(layout).toMatch(/if \(SETUP_MISSING\)/);
    expect(layout).toMatch(/<SetupMissing \/>/);
    expect(app("src/lib/give-entry.ts")).toMatch(/previewAllowed: TEST_BUILD \|\| Platform\.OS === "web"/);
    const screen = app("src/components/setup-missing.tsx");
    expect(screen).toMatch(/Nothing on your account was changed/);
    expect(screen).toMatch(/Email us/);
    expect(screen).not.toMatch(/@\/data\/sample|charity-messages-live|directory/);
  });
});

describe("no contribution to Givezy anywhere in the app (row 3; Yehuda, 04/12/2026)", () => {
  it("How it works never mentions one, whether giving in the app is on or off", () => {
    expect(PROMISE_LINE).toBe("You see every line before you pay.");
    expect(app("src/app/how-it-works.tsx")).toMatch(/\{PROMISE_LINE\}/);
    expect(app("src/app/how-it-works.tsx")).not.toMatch(/contribution/i);
  });
  it("the give screen has no contribution choice: only the card charge cover, and a new gift always sends 0", () => {
    const give = app("src/app/give/[slug].tsx");
    expect(give).not.toMatch(/Contribution to Givezy|No thanks|CONTRIBUTION_EXPLAINER|contributionLabel|startingChoice|setExtraPick/);
    expect(give).not.toMatch(/@shared\/donations\/contribution/);
    expect(give).toMatch(/label="Cover the card charge"/);
    // The only contribution it can send is a held gift's own, from an older app version (asked about as it was sent).
    expect(give).toMatch(/const heldContribution = heldAttempt\?\.contributionCents \?\? 0;/);
    expect(give).toMatch(/contributionCents: heldContribution,/);
    expect(give).not.toMatch(/contributionCents: (contribution|extra)/);
  });
  it("the monthly donation lines never name Givezy", () => {
    const giving = app("src/app/(tabs)/giving.tsx");
    expect(giving).not.toMatch(/to Givezy/);
  });
});

describe("Android permissions (row 20)", () => {
  it("the overlay and shared-storage permissions are blocked, by their full names", () => {
    const android = JSON.parse(app("app.json")).expo.android;
    expect(android.blockedPermissions).toEqual(["android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE"]);
  });
});
