/**
 * How long the after-paying page keeps checking a payment that is still being confirmed: every 5 seconds, 12 times
 * (about a minute). No imports, so the tests can read it as it is.
 */
export const CHECK_TRIES = 12;
export const CHECK_EVERY_MS = 5_000;

/** True while the page is still checking by itself; after the last try it says the payment hasn't come through yet. */
export function stillChecking(tries: number): boolean {
  return tries < CHECK_TRIES;
}

/**
 * What the waiting card is doing, for the page (data-checking): "yes" while it checks, "done" once it has stopped. The
 * waiting petals move only while it is "yes" (petal moments, 07/12/2026; .relay-moving in globals.css).
 */
export function checkingState(tries: number): "yes" | "done" {
  return stillChecking(tries) ? "yes" : "done";
}
