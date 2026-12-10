/**
 * Sends a browser error to our own crash reports (10/12/2026). Plain browser code, no imports. Never throws and never
 * waits: the visitor's page carries on whatever happens here.
 *
 * Errors that came from the server (they carry a "digest") are skipped: the server already reported them, with more
 * detail. At most 5 reports per page load, so a page failing in a loop can't send hundreds.
 */
let sent = 0;
const MAX_PER_PAGE = 5;

export function sendCrash(error: unknown, extra: { where?: string } = {}): void {
  try {
    if (typeof window === "undefined" || sent >= MAX_PER_PAGE) return;
    if (typeof error === "object" && error !== null && "digest" in error && (error as { digest?: unknown }).digest) return;
    const e = error instanceof Error ? error : new Error(typeof error === "string" ? error : "A non-error value was thrown");
    sent += 1;
    const body = JSON.stringify({
      source: "website",
      name: e.name,
      message: e.message,
      stack: e.stack?.slice(0, 4000),
      where: extra.where ?? window.location.pathname,
    });
    void fetch("/api/errors", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  } catch {
    // Nothing to do: reporting must never cause another error.
  }
}

/** For tests: lets a page load send its 5 again. */
export function resetCrashSends() {
  sent = 0;
}
