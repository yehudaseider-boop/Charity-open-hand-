/**
 * A fetch with a time limit, for every Supabase client (break-it pass 09/12/2026). With the database hanging rather
 * than refusing, pages waited over a minute with nothing on screen. With a limit, the call ends with an error, and
 * each page's own error handling shows its plain "try again" or "still confirming" message instead.
 *
 * Once a call has run out of time, the database is treated as unwell for a short while: later calls get a short limit
 * (they still go, so the first one that answers ends it at once). A page that makes several calls in a row then
 * finishes in seconds rather than adding up every full limit. One answer is enough to go back to normal.
 *
 * A signal the caller passes (supabase-js's abortSignal) still works: whichever ends first wins. Dependency-free.
 */
export const SUPABASE_TIME_LIMIT_MS = {
  /** Pages and actions acting as the visitor, and public pages. */
  page: 12_000,
  /** Server-only work (webhooks, jobs, receipts, uploads, and some page reads): a little longer, as some moves more data. */
  server: 15_000,
  /** The proxy's session renewal, before every signed-in page. */
  proxy: 8_000,
  /** While the database is unwell (a call ran out of time in the last `unwellFor`). */
  unwell: 3_000,
  unwellFor: 60_000,
} as const;

let unwellUntil = 0;

/** For tests: forget that the database was unwell. */
export function resetSupabaseHealth(): void {
  unwellUntil = 0;
}

export function timedFetch(ms: number, base: typeof fetch = fetch, now: () => number = Date.now): typeof fetch {
  return async (input, init) => {
    const limitMs = now() < unwellUntil ? Math.min(ms, SUPABASE_TIME_LIMIT_MS.unwell) : ms;
    const stop = new AbortController();
    const signal = init?.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal;
    // A timer of our own, not only the signal: Next.js's own fetch doesn't always honour a signal (seen in the
    // break-it pass: cached page reads still waited the full minute), so the call is given up on here either way.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outOfTime = new Promise<never>((_ok, bad) => {
      timer = setTimeout(() => {
        unwellUntil = now() + SUPABASE_TIME_LIMIT_MS.unwellFor;
        stop.abort();
        // Named AbortError: the database client retries a "network error" three more times (adding a minute or
        // more), but never a call that was stopped on purpose.
        bad(new DOMException(`No answer from the database within ${limitMs / 1000} seconds`, "AbortError"));
      }, limitMs);
    });
    try {
      const r = await Promise.race([base(input, { ...init, signal }), outOfTime]);
      unwellUntil = 0;
      return r;
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * The whole of a sign-in call, with a time limit (review 09/12/2026). Supabase's sign-in client retries a failed
 * renewal for up to 30 seconds on its own, whatever each call's limit, so a hanging sign-in service could still hold a
 * page for most of a minute. Ends with an AbortError, like a single call that ran out of time.
 */
export function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const outOfTime = new Promise<never>((_ok, bad) => {
    timer = setTimeout(() => bad(new DOMException(`No answer from sign-in within ${ms / 1000} seconds`, "AbortError")), ms);
  });
  // Never an unhandled failure if the work fails after we've given up on it.
  work.catch(() => {});
  return Promise.race([work, outOfTime]).finally(() => clearTimeout(timer));
}
