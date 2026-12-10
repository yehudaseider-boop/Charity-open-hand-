"use client";

import Link from "next/link";
import { sendCrash } from "@/lib/crash-send";
import { useEffect } from "react";
import { ErrorPanel, errorPanelPrimary, errorPanelSecondary } from "@/components/error-panel";

/**
 * The charities list couldn't load: say so plainly, say nothing was lost (it is only a list), and offer Try again,
 * with the rest of the site a tap away. Also used by the cached plain list (app/browse-charities).
 */
export default function CharitiesError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    // Into our own crash reports (10/12/2026); server errors are skipped there, the server already has them.
    sendCrash(error);
  }, [error]);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div className="full-bleed overflow-x-clip">
      <section className="mx-auto max-w-[75rem] px-4 pb-12 pt-8 sm:px-6 sm:pt-12">
        <ErrorPanel
          title="The charities didn't load"
          reference={error.digest}
          actions={
            <>
              <button type="button" onClick={() => retry()} className={errorPanelPrimary}>Try again</button>
              <Link href="/" className={errorPanelSecondary}>Go to the home page</Link>
            </>
          }
        >
          {offline
            ? "You're offline, so we couldn't fetch the list. Check your connection and try again."
            : "We couldn't fetch the list just now. Please try again in a moment."}
        </ErrorPanel>
      </section>
    </div>
  );
}
