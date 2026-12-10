"use client";

import { useEffect } from "react";
import { sendCrash } from "@/lib/crash-send";

/**
 * Catches errors no error page sees (a button's handler failing, a promise nobody waited for) and sends them to our
 * own crash reports (10/12/2026). Shows nothing. Errors from other sites' scripts (browser add-ons, "Script error.")
 * carry nothing useful and are left out.
 */
export function CrashListener() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (!event.error || event.message === "Script error.") return;
      if (event.filename && !event.filename.startsWith(window.location.origin)) return;
      sendCrash(event.error);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      if (event.reason instanceof Error) sendCrash(event.reason);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
