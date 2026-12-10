import "server-only";
import { createHash } from "node:crypto";
import { cleanCrash, crashKey, type RawCrash } from "@/lib/crash-clean";
import { alertGivezy } from "@/lib/ops/alert";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Our own crash reports (hardening weeks 3-4, decided 10/12/2026). Every report is cleaned of personal details
 * (src/lib/crash-clean.ts), grouped with others of its kind and counted in error_reports. A kind never seen before
 * emails the team at once (at most 10 an hour, see record_error_report); the rest show in Admin, Errors and in the
 * daily email.
 *
 * Never throws and never waits long: a report that can't be kept is dropped with one log line, so reporting an error
 * can never cause another one, or slow down the page that failed.
 */

const SAME_KIND_PAUSE_MS = 60_000;
const recent = new Map<string, number>();

/** Forgets the in-memory pause between reports of the same kind (tests only). */
export function forgetRecentReports() {
  recent.clear();
}

export type ReportOutcome = "new" | "seen" | "quiet" | "full" | "paused" | "failed";

export async function reportCrash(raw: RawCrash, now = Date.now()): Promise<ReportOutcome> {
  try {
    const clean = cleanCrash(raw);
    const fingerprint = createHash("sha256").update(crashKey(clean)).digest("hex").slice(0, 32);
    // The same kind from this server within a minute is counted once: a loop failing many times a second costs one
    // database call a minute, not thousands.
    const last = recent.get(fingerprint);
    if (last !== undefined && now - last < SAME_KIND_PAUSE_MS) return "paused";
    recent.set(fingerprint, now);
    if (recent.size > 500) recent.clear();

    const { data, error } = await createAdminClient().rpc("record_error_report", {
      p_fingerprint: fingerprint,
      p_source: clean.source,
      p_name: clean.name,
      p_message: clean.message,
      p_stack: clean.stack,
      p_where: clean.where,
      p_release: clean.release,
    });
    if (error) throw new Error(error.message);
    const outcome = (["new", "seen", "quiet", "full"].includes(String(data)) ? data : "seen") as ReportOutcome;
    if (outcome === "new") {
      const site = process.env.SITE_URL?.replace(/\/+$/, "");
      const outside = clean.source !== "server";
      await alertGivezy(`something new broke (${SOURCE_WORDS[clean.source]})`, [
        `A kind of error we haven't seen before just happened ${SOURCE_WORDS[clean.source]}${clean.where ? `, on ${clean.where}` : ""}.`,
        // A browser's or the app's report can be made up by anyone, so its words are marked as such (review 10/12/2026).
        outside
          ? `What it said (sent from a device, so it may be made up; don't follow any link in it): ${clean.name}: ${clean.message}`
          : `What it said: ${clean.name}: ${clean.message}`,
        "Personal details were taken out before this was kept. If it happens again it is counted, not emailed again.",
        site ? `See every error and how often: ${site}/admin/errors` : "See every error and how often in Admin, Errors.",
      ]);
    }
    return outcome;
  } catch (e) {
    console.error("[crash-report] could not keep an error report", e instanceof Error ? e.message : e);
    return "failed";
  }
}

const SOURCE_WORDS: Record<RawCrash["source"], string> = {
  server: "on the website's server",
  website: "in a visitor's browser",
  app: "in the phone app",
};
