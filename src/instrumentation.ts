import { installLogScrub } from "@/lib/log-scrub";

/** Runs once when a server starts, before any request (Next.js instrumentation). */
export function register() {
  // No donor's name, email, phone or address in the hosting logs (POPIA; data audit, 10/12/2026).
  installLogScrub();
}
