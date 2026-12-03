import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { APP_RETURN_LINK, givingSwitchOn, inAppGivingEnabled, openGivingPage, refreshAfterGiving, REFRESH_AFTER_GIVING_MS } from "../apps/mobile/src/lib/give-flow";
import { APP_RETURN_LINK as WEBSITE_RETURN_LINK } from "@/lib/donations/reference";

describe("the in-app giving switch", () => {
  it("is off unless it is exactly 'yes'", () => {
    expect(inAppGivingEnabled(undefined)).toBe(false);
    expect(inAppGivingEnabled("")).toBe(false);
    expect(inAppGivingEnabled("true")).toBe(false);
    expect(inAppGivingEnabled("YES")).toBe(false);
    expect(inAppGivingEnabled("yes")).toBe(true);
  });
});

describe("the giving switches outside test builds (review 02/12/2026)", () => {
  // `eas update` takes its settings from the EAS environment and the local shell, not from eas.json's build
  // profile, so anything but a test build refuses in-app giving and saved cards by itself unless the separate
  // stores-approved setting is also "yes". A test build is the app's one rule (test-build.ts): a development build,
  // Expo Go, or the preview update channel. A release build with no update channel is not one (code review 02/12/2026).
  it("stays off outside a test build even when the switch says yes", () => {
    expect(givingSwitchOn("yes", false, undefined)).toBe(false);
    expect(givingSwitchOn("yes", false, "")).toBe(false);
    expect(givingSwitchOn("yes", false, "true")).toBe(false);
  });

  it("turns on outside a test build only with the stores-approved setting too", () => {
    expect(givingSwitchOn("yes", false, "yes")).toBe(true);
    expect(givingSwitchOn("no", false, "yes")).toBe(false);
    expect(givingSwitchOn(undefined, false, "yes")).toBe(false);
  });

  it("follows the switch alone in a test build", () => {
    expect(givingSwitchOn("yes", true, undefined)).toBe(true);
    expect(givingSwitchOn("no", true, "yes")).toBe(false);
  });
});

describe("the app reads its giving switches only through the test-build check", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

  it("in-app giving follows its own setting; saved cards also need the test-build rule or the approval", () => {
    const src = readFileSync("apps/mobile/src/lib/giving-switches.ts", "utf8");
    // Yehuda, 03/12/2026: in-app giving is on in store builds from the first one.
    expect(src).toMatch(/IN_APP_GIVING = inAppGivingEnabled\(process\.env\.EXPO_PUBLIC_IN_APP_GIVING\)/);
    expect(src).toMatch(/SAVED_CARDS = givingSwitchOn\(process\.env\.EXPO_PUBLIC_SAVED_CARDS, TEST_BUILD, STORES_APPROVED\)/);
    expect(src).toMatch(/import \{ TEST_BUILD \} from "\.\/test-build"/);
    // A build with no update channel (a local release build) is not a test build.
    const rule = readFileSync("apps/mobile/src/lib/test-build.ts", "utf8");
    expect(rule).toMatch(/TEST_BUILD = __DEV__ \|\| Constants\.executionEnvironment === ExecutionEnvironment\.StoreClient \|\| Updates\.channel === "preview";/);
  });

  it("store and preview builds give inside the app, with saved cards still off (Yehuda, 03/12/2026)", () => {
    const eas = JSON.parse(readFileSync("apps/mobile/eas.json", "utf8"));
    for (const profile of ["production", "preview"]) {
      expect(eas.build[profile].env.EXPO_PUBLIC_IN_APP_GIVING, profile).toBe("yes");
      expect(eas.build[profile].env.EXPO_PUBLIC_SAVED_CARDS, profile).toBe("no");
    }
  });

  it("reads the raw settings nowhere else in the app", () => {
    const others = files("apps/mobile/src").filter((f) => !f.endsWith("giving-switches.ts"));
    for (const f of others) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/process\.env\.EXPO_PUBLIC_(IN_APP_GIVING|SAVED_CARDS|STORES_APPROVED_GIVING)\b/);
    }
  });

  it("give-flow.ts stays free of imports (the website's tests run it)", () => {
    expect(readFileSync("apps/mobile/src/lib/give-flow.ts", "utf8")).not.toMatch(/^import /m);
  });
});

/** The payment pages these tests may open. */
const OK = ["https://example.co.za", "https://pay.example"];

describe("opening the payment page", () => {
  it("uses the same return link as the website's payment page", () => {
    expect(APP_RETURN_LINK).toBe(WEBSITE_RETURN_LINK);
  });

  it("opens the page with the return link, and says 'returned' when the donor comes back from it", async () => {
    const open = vi.fn(async () => ({ type: "success" }));
    expect(await openGivingPage("https://example.co.za/c/x/donate?kind=maaser&from=app", open, OK)).toBe("returned");
    expect(open).toHaveBeenCalledWith("https://example.co.za/c/x/donate?kind=maaser&from=app", "nedivlev://giving");
  });

  it("says 'closed' when the donor closes the sheet", async () => {
    for (const type of ["cancel", "dismiss", "locked"]) {
      expect(await openGivingPage("https://example.co.za/x", async () => ({ type }), OK)).toBe("closed");
    }
  });

  it("refuses an address that is not https, without opening anything", async () => {
    const open = vi.fn();
    await expect(openGivingPage("http://example.co.za/x", open, OK)).rejects.toThrow(/secure address/);
    await expect(openGivingPage("javascript:alert(1)", open, OK)).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
  });

  it("refuses any address that isn't a known payment page, without opening anything (security review 18/11/2026)", async () => {
    const open = vi.fn();
    for (const url of [
      "https://evil.example/pay",
      "https://example.co.za.evil.example/pay",
      "https://user:pw@example.co.za/pay",
      "https://example.co.za:8443/pay",
      "not a url",
    ]) {
      await expect(openGivingPage(url, open, OK)).rejects.toThrow();
    }
    expect(open).not.toHaveBeenCalled();
    const { isAllowedPaymentPage } = await import("../apps/mobile/src/lib/give-flow");
    expect(isAllowedPaymentPage("https://checkout.paystack.com/abc", ["https://checkout.paystack.com"])).toBe(true);
  });

  it("passes on a failure to open", async () => {
    await expect(openGivingPage("https://example.co.za/x", async () => Promise.reject(new Error("no browser")), OK)).rejects.toThrow("no browser");
  });
});

describe("looking for the new gift after paying", () => {
  it("refreshes at each delay, counted from the start", async () => {
    const refresh = vi.fn(async () => {});
    const waits: number[] = [];
    await refreshAfterGiving(refresh, async (ms) => void waits.push(ms));
    expect(refresh).toHaveBeenCalledTimes(REFRESH_AFTER_GIVING_MS.length);
    expect(waits).toEqual([5_000, 10_000, 15_000]);
  });

  it("a failed refresh does not stop the later ones", async () => {
    const refresh = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    await expect(refreshAfterGiving(refresh, async () => {})).resolves.toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(4);
  });
});

describe("the payment sheet's return link", () => {
  it("is ignored by the router only while the sheet is open", async () => {
    const { isSheetReturn } = await import("../apps/mobile/src/lib/give-flow");
    expect(isSheetReturn("nedivlev://giving", false)).toBe(false);
    let during: boolean[] = [];
    await openGivingPage("https://pay.example/x", async () => {
      during = [isSheetReturn("nedivlev://giving", false), isSheetReturn("/giving", false), isSheetReturn("nedivlev://giving", true), isSheetReturn("/account", false)];
      return { type: "success" };
    }, OK);
    expect(during).toEqual([true, true, false, false]);
    expect(isSheetReturn("nedivlev://giving", false)).toBe(false);
  });
  it("is released even if the sheet fails to open", async () => {
    const { isSheetReturn } = await import("../apps/mobile/src/lib/give-flow");
    await expect(openGivingPage("https://pay.example/x", async () => { throw new Error("no browser"); }, OK)).rejects.toThrow();
    expect(isSheetReturn("nedivlev://giving", false)).toBe(false);
  });
});
