"use client";

import Link from "next/link";
import { sendCrash } from "@/lib/crash-send";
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
    // Into our own crash reports (10/12/2026); server errors are skipped there, the server already has them.
    sendCrash(error);
  }, [error]);
  // One answer for the picture and the words, kept up to date by the browser's online and offline events
  // (review 07/12/2026: they could disagree after the connection came back).
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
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
      {offline
        ? "You're offline, so this page couldn't open. Check your connection and try again."
        : "This page couldn't open. Please try again in a moment."}
    </ErrorPanel>
  );
}
