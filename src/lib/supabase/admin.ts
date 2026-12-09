import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseSecretKey, supabaseUrl } from "./env";
import { SUPABASE_TIME_LIMIT_MS, timedFetch } from "./timed-fetch";

/**
 * Service-role client. Bypasses row-level security, so it is server-only and
 * used only for trusted work: webhooks, receipts, checkout writes, admin jobs.
 */
export function createAdminClient() {
  return createClient(supabaseUrl(), supabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: timedFetch(SUPABASE_TIME_LIMIT_MS.server) },
  });
}
