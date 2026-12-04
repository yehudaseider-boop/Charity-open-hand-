/**
 * Whether this copy of the app has what it needs to run for real (store-rules check, 04/12/2026). Without the database
 * settings (EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY) or the website address
 * (EXPO_PUBLIC_SITE_URL, https), the app used to fall back to its design preview: sample charities, "Placeholder photo"
 * and the in-app give form. That is right for reviewing screens (Expo Go, the preview channel, a development build, the
 * web preview at test.givezy.co.za/app-preview), never for a store build: Apple's reviewer (guidelines 2.1 and 2.3)
 * would see a sample app, and the give form would offer what the store app must not. So outside a test build a
 * missing setting shows a plain "can't connect" screen instead. Pure, with no imports, so the website's tests run it.
 */

export type Setup = {
  /** A test build (test-build.ts) or the web preview: the design preview may stand in for missing settings. */
  previewAllowed: boolean;
  /** The database settings are present (supabase.ts made a client). */
  database: boolean;
  /** EXPO_PUBLIC_SITE_URL as set. */
  site: string | undefined;
};

const siteSet = (site: string | undefined) => Boolean(site && site.startsWith("https://"));

/** True when the app must show "can't connect" instead of the design preview. */
export function setupMissing(s: Setup): boolean {
  return !s.previewAllowed && (!s.database || !siteSet(s.site));
}

/**
 * Whether "Give" opens the app's own give screen. With the database set: only when giving in the app is switched on
 * and the website is set. Without it: only in the design preview (so the flow can be tried there), never in a store
 * build.
 */
export function giveInApp(s: Setup & { inAppGiving: boolean }): boolean {
  if (!s.database) return s.previewAllowed;
  return s.inAppGiving && siteSet(s.site);
}
