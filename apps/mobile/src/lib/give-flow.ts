/**
 * Giving from inside the app. The app never sees a card number or builds a payment form:
 * the donor enters the amount and pays on our own secure payment page, shown in the phone's
 * in-app browser sheet. When they finish, that page sends them back to the app.
 *
 * This file has no imports on purpose: the website's tests run it too.
 */

/** Where the payment page sends the donor back to (the app's own link; the website uses the same). */
export const APP_RETURN_LINK = "nedivlev://giving";

/**
 * The in-app payment sheet is a switch, off unless EXPO_PUBLIC_IN_APP_GIVING is "yes" when the
 * app is built or published. Off, "Give" opens the phone's browser instead. On in store builds from the
 * first one (Yehuda, 03/12/2026); turn it off only if Apple or Google say no.
 * Saving a card for once-off gifts is a second switch, EXPO_PUBLIC_SAVED_CARDS (and the server's SAVED_CARDS).
 * The app reads both through `giving-switches.ts`.
 */
export const inAppGivingEnabled = (value: string | undefined): boolean => value === "yes";

/**
 * Whether the saved-cards switch is on (in-app giving no longer goes through this, 03/12/2026). `testBuild` is the app's one test-build rule
 * (test-build.ts: a development build, Expo Go, or the preview update channel), passed in so this file keeps no
 * imports. Anywhere else (the store app, a local release build with no update channel, any other channel) a switch
 * also needs EXPO_PUBLIC_STORES_APPROVED_GIVING to be "yes": `eas update` takes its settings from the EAS environment
 * and the local shell, never from eas.json's build profile, so a "yes" left in either would otherwise reach every
 * store phone over the air (review 02/12/2026). A build with no channel used to count as a test build, which let a
 * local release build turn giving on without the approval (code review 02/12/2026). Set the approval only once Yosef
 * has approved the saved-card consent wording and Apple and Google have not objected.
 *
 * The "preview" build profile in eas.json pins both switches to "no" on purpose (Yossi's Android test build,
 * 02/12/2026). Only a preview over-the-air update published with the preview environment (the preview channel, with
 * the switch set to "yes" in that environment) can switch giving on in that build.
 */
export function givingSwitchOn(value: string | undefined, testBuild: boolean, storesApproved: string | undefined): boolean {
  if (!inAppGivingEnabled(value)) return false;
  if (testBuild) return true;
  return storesApproved === "yes";
}

export type BrowserOutcome = { type: string };
export type OpenInAppBrowser = (url: string, returnTo: string) => Promise<BrowserOutcome>;

/**
 * Show the payment page. Resolves when the donor comes back (finished or closed the sheet);
 * rejects if the sheet could not open. A refusal to open a non-https address is built in.
 */
export async function openGivingPage(url: string, open: OpenInAppBrowser, allowedOrigins: readonly string[]): Promise<"returned" | "closed"> {
  if (!url.startsWith("https://")) throw new Error("The payment page must be on a secure address");
  // Only the payment provider's own page (or our site, for the test gateway): never an address the server was
  // tricked into sending, shown in a sheet that looks trusted (security review 18/11/2026).
  if (!isAllowedPaymentPage(url, allowedOrigins)) throw new Error("The payment page is not one we know");
  sheetOpen = true;
  try {
    const result = await open(url, APP_RETURN_LINK);
    return result.type === "success" ? "returned" : "closed";
  } finally {
    sheetOpen = false;
  }
}

/** An https address whose exact origin is on the list, with no user name, password or port. */
export function isAllowedPaymentPage(url: string, allowedOrigins: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  return allowedOrigins.includes(u.origin);
}

/** True while the payment sheet is open (set and cleared by openGivingPage). */
let sheetOpen = false;

/**
 * On Android the payment page's return link (nedivlev://giving) also reaches the app's router, which would
 * jump to the Giving tab and close the give screen while it is still checking the payment: the donor would
 * never see "nothing was charged" or the thank-you. While the sheet is open, that link is the sheet's own
 * and the router must ignore it (src/app/+native-intent.tsx). Opened any other time, it goes to Giving as usual.
 */
export function isSheetReturn(path: string, initial: boolean): boolean {
  return sheetOpen && !initial && /^(nedivlev:\/\/)?\/?giving\/?(\?.*)?$/.test(path);
}

/** The payment is confirmed by the gateway a moment after the donor returns: look a few times. */
export const REFRESH_AFTER_GIVING_MS = [0, 5_000, 15_000, 30_000];

/** Reload the donor's giving at each delay (counted from the start), so a new gift and the thank-you appear without a manual refresh. */
export async function refreshAfterGiving(
  refresh: () => Promise<void>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  delays: number[] = REFRESH_AFTER_GIVING_MS,
): Promise<void> {
  let waited = 0;
  for (const at of delays) {
    if (at > waited) await wait(at - waited);
    waited = at;
    try {
      await refresh();
    } catch {
      // A failed look is tried again at the next delay.
    }
  }
}
