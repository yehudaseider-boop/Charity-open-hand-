// A store build refuses to build without the settings it needs to run for real (review 29/10/2026, built 11/12/2026).
// Without them the app would only show its "can't connect" screen (src/lib/setup-check.ts), so the mistake would
// first be seen by Apple's reviewer or a donor. EAS sets EAS_BUILD_PROFILE while it builds; only "production" is
// checked, so the preview profile, Expo Go and the web preview are unchanged. Pure, so the website's tests run it.

const NEEDED = ["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "EXPO_PUBLIC_SITE_URL"];

/** The settings a production build is missing, in plain words; empty when it may build. */
function storeBuildMissing(env) {
  if (env.EAS_BUILD_PROFILE !== "production") return [];
  const missing = NEEDED.filter((name) => !(env[name] || "").trim()).map((name) => `${name} is not set`);
  const site = (env.EXPO_PUBLIC_SITE_URL || "").trim();
  if (site && !site.startsWith("https://")) missing.push("EXPO_PUBLIC_SITE_URL must start with https://");
  if ((env.EXPO_PUBLIC_IN_APP_GIVING || "").trim() !== "no") missing.push('EXPO_PUBLIC_IN_APP_GIVING must be "no" in store builds (donors pay on the website, 04/12/2026)');
  return missing;
}

module.exports = { storeBuildMissing };
