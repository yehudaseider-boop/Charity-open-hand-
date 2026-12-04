/**
 * Store-rules check, app side (04/12/2026): a store build never falls back to the design preview's sample data or the
 * in-app give form when its settings are missing (row 1); the contribution to Givezy is mentioned only where giving in
 * the app is on (row 3); and the Android permissions the app never uses are blocked (row 20).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { giveInApp, setupMissing } from "../apps/mobile/src/lib/setup-check";
import { promiseLine } from "../apps/mobile/src/lib/give-flow";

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

describe("the contribution to Givezy in store builds (row 3)", () => {
  it("How it works mentions it only when giving in the app is on", () => {
    expect(promiseLine(false)).toBe("You see every line before you pay.");
    expect(promiseLine(false)).not.toMatch(/Givezy|contribution/i);
    expect(promiseLine(true)).toMatch(/contribution to Givezy/);
    expect(app("src/app/how-it-works.tsx")).toMatch(/promiseLine\(GIVE_IN_APP\)/);
    expect(app("src/app/how-it-works.tsx")).not.toMatch(/contribution/i);
  });
});

describe("Android permissions (row 20)", () => {
  it("the overlay and shared-storage permissions are blocked, by their full names", () => {
    const android = JSON.parse(app("app.json")).expo.android;
    expect(android.blockedPermissions).toEqual(["android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE"]);
  });
});
