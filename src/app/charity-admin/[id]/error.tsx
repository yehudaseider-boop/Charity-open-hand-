"use client";

import { useParams } from "next/navigation";
import { useEffect } from "react";
import { sendCrash } from "@/lib/crash-send";
import { LoadError } from "@/components/dash";

/**
 * Something failed on a dashboard page (a lost connection, a server error). The header and tabs stay;
 * this says plainly that nothing was changed, and what to do now.
 */
export default function DashboardError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const { id } = useParams<{ id: string }>();
  // Into our own crash reports (10/12/2026); server errors are skipped there, the server already has them.
  useEffect(() => sendCrash(error), [error]);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <LoadError
      heading="h1"
      title={offline ? "You're offline" : "That didn't go through"}
      retry={retry}
      back={{ href: `/charity-admin/${id}`, label: "Back to your overview" }}
    >
      {offline
        ? "Nothing was changed. Check your connection, then try again."
        : "Nothing was changed. It's usually a dropped connection: try again in a moment."}
    </LoadError>
  );
}
