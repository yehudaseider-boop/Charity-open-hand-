"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { APP_RETURN_LINK } from "@/lib/donations/reference";
import { CHECK_EVERY_MS, checkingState, stillChecking } from "./checking";

/**
 * While a payment is still being confirmed, check again every few seconds (up to about a minute).
 * After that, say plainly that closing the payment page without paying charged nothing, and offer to try again.
 */
export function KeepChecking({ retryHref, fromApp = false, canRetry = !fromApp, reference }: { retryHref: string; fromApp?: boolean; canRetry?: boolean; reference?: string }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!stillChecking(tries)) return;
    const t = setTimeout(() => {
      router.refresh();
      setTries((n) => n + 1);
    }, CHECK_EVERY_MS);
    return () => clearTimeout(t);
  }, [tries, router]);
  // One live area for both states, so a screen reader hears the change from "Checking again" to "hasn't come through
  // yet" (a new live area put in its place is often not read; accessibility pass, 02/12/2026).
  // data-checking: the waiting card's petals stop and rest once this stops checking (.relay-moving in globals.css).
  return <div aria-live="polite" data-checking={checkingState(tries)}>{stillChecking(tries) ? (
    <p className="mt-2 flex items-center gap-2 text-sm text-muted"><span aria-hidden className="h-2.5 w-2.5 animate-pulse rounded-full bg-coral" />Checking again automatically…</p>
  ) : (
    <div className="mt-3 space-y-2">
      <p className="text-sm">
        Your payment hasn&apos;t come through yet. If you paid, it can take a few minutes: refresh this page later, and your confirmation email will follow.
        If you closed the payment page without paying, nothing was charged.
      </p>
      <p className="text-sm">
        {reference ? (
          <>If money left your account and no confirmation email comes, send us your reference, <span className="font-mono">{reference}</span>, and we&apos;ll find it.</>
        ) : (
          <>If money left your account and no confirmation email comes, send us the date and the amount and we&apos;ll find it.</>
        )}
      </p>
      {!canRetry ? (
        <a href={APP_RETURN_LINK} className="pressable block rounded-control bg-brand px-4 py-3.5 text-center font-bold text-brand-contrast">
          Back to the Givezy app
        </a>
      ) : (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link href={retryHref} className="inline-block rounded-control border-2 border-outline px-5 py-2.5 font-bold text-brand hover:border-brand">
            I didn&apos;t pay: try again
          </Link>
          {fromApp ? <a href={APP_RETURN_LINK} className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-4">Back to the Givezy app</a> : null}
        </div>
      )}
    </div>
  )}</div>;
}
