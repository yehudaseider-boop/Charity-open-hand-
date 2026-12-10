"use client";

import Link from "next/link";
import { sendCrash } from "@/lib/crash-send";
import { useEffect } from "react";
import "./globals.css";
import { ErrorPanel, errorPanelPrimary, errorPanelSecondary } from "@/components/error-panel";

/**
 * The last resort when the root layout itself fails. It replaces the whole document, so it brings
 * its own <html> and <body> and the global stylesheet (the brand fonts are not loaded here). The card, words and
 * contact line are the site's error page's (states sweep, 02/12/2026).
 */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    // Into our own crash reports (10/12/2026); server errors are skipped there, the server already has them.
    sendCrash(error);
  }, [error]);
  return (
    <html lang="en-ZA">
      <body className="flex min-h-screen flex-col font-sans">
        <title>Something went wrong</title>
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
          <ErrorPanel
            title="Something went wrong"
            reference={error.digest}
            actions={
              <>
                <button type="button" onClick={() => retry()} className={errorPanelPrimary}>Try again</button>
                <Link href="/" className={errorPanelSecondary}>Go to the home page</Link>
              </>
            }
          >
            {typeof navigator !== "undefined" && navigator.onLine === false
              ? "You're offline, so Givezy couldn't open. Check your connection and try again."
              : "Givezy couldn't load this page. Please try again in a moment."}
          </ErrorPanel>
        </main>
      </body>
    </html>
  );
}
