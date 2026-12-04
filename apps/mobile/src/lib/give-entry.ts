import { router } from "expo-router";
import { Platform } from "react-native";
import { IN_APP_GIVING } from "./giving-switches";
import { giveInApp, setupMissing, type Setup } from "./setup-check";
import { supabase } from "./supabase";
import { TEST_BUILD } from "./test-build";
import { SITE_URL } from "./website";

/**
 * This copy of the app's settings (setup-check.ts). The design preview may stand in for missing settings only in a
 * test build or the web preview, never in a store build.
 */
export const SETUP: Setup = { previewAllowed: TEST_BUILD || Platform.OS === "web", database: supabase !== null, site: SITE_URL };

/** Outside a test build, with a setting missing: the app shows "can't connect" (see _layout.tsx), not sample data. */
export const SETUP_MISSING = setupMissing(SETUP);

/**
 * Where "Give" leads. The app's own give screen when in-app giving is switched on (and the website is set), and in
 * the design preview (no live data) so the flow can be tried. Otherwise the give sheet, which hands over to the
 * website in the phone's browser.
 */
export const GIVE_IN_APP = giveInApp({ ...SETUP, inAppGiving: IN_APP_GIVING });

/**
 * Every "Give" button in the app goes through here, so they all behave the same: the give screen when
 * giving in the app is on, otherwise the charity's page with its give sheet open (which hands over to
 * the website).
 */
export function openGiveScreen(slug: string, extra: { label?: string; campaign?: string } = {}) {
  if (GIVE_IN_APP) router.push({ pathname: "/give/[slug]", params: { slug, ...extra } });
  else router.push({ pathname: "/charity/[slug]", params: { slug, sheet: "give" } });
}
