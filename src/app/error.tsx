"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PetalStill } from "@/components/petal-moments/petal-still";
import { ErrorPanel, errorPanelPrimary, errorPanelSecondary } from "@/components/error-panel";

/**
 * Something broke on the server or in the page: say so plainly and offer a way on. The same card, heading and
 * buttons as the charities list's error (24/11/2026: this one had small plain buttons, so a charity page or the
 * give form failing looked like a different site from the list a tap before).
 */
export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const [offline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  return (
    <ErrorPanel
      title="Something went wrong"
      petal={<PetalStill name={offline ? "offline" : "oops"} />}
      reference={error.digest}
      actions={
        <>
          <button type="button" onClick={() => retry()} className={errorPanelPrimary}>Try again</button>
          <Link href="/" className={errorPanelSecondary}>Go to the home page</Link>
        </>
      }
    >
      {typeof navigator !== "undefined" && navigator.onLine === false
        ? "You're offline, so this page couldn't open. Check your connection and try again."
        : "This page couldn't open. Please try again in a moment."}
    </ErrorPanel>
  );
}
