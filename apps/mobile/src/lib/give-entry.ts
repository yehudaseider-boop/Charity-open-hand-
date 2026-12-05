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
 * Whether the give screen may show its own form, or only "Give on our website". The design preview always shows the
 * form (nothing is charged there). Live, only when giving in the app is on (`giveInApp`, GIVE_IN_APP: off in store
 * builds until Apple and Google have answered) and the server hasn't closed it. Pure, so it is tested.
 */
export function giveScreenOpens(s: { giveInApp: boolean; preview: boolean; closedByServer: boolean }): boolean {
  if (s.preview) return true;
  return s.giveInApp && !s.closedByServer;
}

/** Where "Give" leads: the give screen when giving in the app is on, else the charity's page with its give sheet. Pure. */
export function giveRoute(giveInApp: boolean, slug: string, extra: { label?: string; campaign?: string } = {}) {
  return giveInApp
    ? ({ pathname: "/give/[slug]", params: { slug, ...extra } } as const)
    : ({ pathname: "/charity/[slug]", params: { slug, sheet: "give" } } as const);
}

/**
 * Every "Give" button in the app goes through here, so they all behave the same: the give screen when
 * giving in the app is on, otherwise the charity's page with its give sheet open (which hands over to
 * the website). Nothing else pushes /give/[slug] (Progress's waiting gifts included).
 */
export function openGiveScreen(slug: string, extra: { label?: string; campaign?: string } = {}) {
  router.push(giveRoute(GIVE_IN_APP, slug, extra));
}
