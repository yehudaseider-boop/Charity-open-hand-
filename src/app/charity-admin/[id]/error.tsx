"use client";

import { useParams } from "next/navigation";
import { LoadError } from "@/components/dash";

/**
 * Something failed on a dashboard page (a lost connection, a server error). The header and tabs stay;
 * this says plainly that nothing was changed, and what to do now.
 */
export default function DashboardError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const { id } = useParams<{ id: string }>();
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <LoadError
      heading="h1"
      art="petal-error"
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
