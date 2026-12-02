import { Result } from "./result";

/**
 * Shown the moment a donor comes back from paying, while we check the payment (which can take up to 20 seconds):
 * the same waiting card the page then shows, so the wait says what is happening instead of a blank page
 * (states sweep, 02/12/2026).
 */
export default function Loading() {
  return (
    <Result tone="wait" title="Checking your payment">
      <p role="status">This usually takes a few seconds. Please don&apos;t pay again.</p>
      <p className="mt-2 flex items-center gap-2 text-sm text-muted"><span aria-hidden className="h-2.5 w-2.5 animate-pulse rounded-full bg-coral" />Checking…</p>
    </Result>
  );
}
