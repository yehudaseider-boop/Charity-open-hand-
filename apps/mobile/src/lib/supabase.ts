import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { AppState } from "react-native";
import { secureStorage } from "./secure-storage";
import { timedFetch } from "./timed-fetch";

/**
 * The app talks to the same database as the website, with the public
 * (publishable) key only. Row-level security decides what a signed-in donor
 * may read: their own donations, receipts and giving records, nothing else.
 *
 * Until EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are
 * set (once the live project exists), this is null and the app shows sample data.
 */
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const supabase: SupabaseClient | null =
  url && key && url.startsWith("https://")
    ? createClient(url, key, {
        // pkce: Google and Apple sign-in come back with a one-time code, swapped for a session here.
        auth: { storage: secureStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false, flowType: "pkce" },
        // A stalled request on a weak signal fails after a time limit, so screens show "couldn't load" instead of loading for ever.
        global: { fetch: timedFetch() },
      })
    : null;

// Refresh the session only while the app is open. Started at launch too when the app opens in the front (review
// 08/12/2026): after an offline start the renewal is what brings the live sign-in back, and on a cold start no change
// of app state may come to start it. Starting it again is harmless: it replaces the one already running.
if (supabase) {
  if (AppState.currentState === "active") void supabase.auth.startAutoRefresh().catch(() => undefined);
  AppState.addEventListener("change", (s) => {
    if (s === "active") supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
