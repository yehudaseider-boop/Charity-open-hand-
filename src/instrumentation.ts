import { installLogScrub } from "@/lib/log-scrub";

/** Runs once when a server starts, before any request (Next.js instrumentation). */
export function register() {
  // No donor's name, email, phone or address in the hosting logs (POPIA; data audit, 10/12/2026).
  installLogScrub();
}

/**
 * Every error the server catches while answering a request goes into our own crash reports (10/12/2026), cleaned of
 * personal details. Only on the Node.js server: the reporter uses the database client. Never throws.
 */
export async function onRequestError(error: unknown, request: { path: string; method: string }, context: { routePath?: string; routeType?: string }) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { reportCrash } = await import("@/lib/ops/crash-report");
      const e = error instanceof Error ? error : new Error(String(error));
      const digest = typeof error === "object" && error !== null && "digest" in error ? String((error as { digest: unknown }).digest) : null;
      await reportCrash({
        source: "server",
        name: e.name,
        message: digest && !e.message ? `digest ${digest}` : e.message,
        stack: e.stack,
        // The route's file path (e.g. /c/[slug]/donate) groups pages; the real address can hold a name or code.
        where: `${request.method} ${context.routePath ?? request.path}`,
        release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12),
      });
    } catch {
      // Reporting must never cause another error.
    }
  }
}
