import type { Metadata } from "next";
import { requirePlatformAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Errors" };

type Report = {
  id: string;
  source: "server" | "website" | "app";
  name: string;
  message: string;
  stack: string | null;
  where_seen: string | null;
  release: string | null;
  times: number;
  first_seen_at: string;
  last_seen_at: string;
};

/** How many kinds were seen in the last 24 hours (read once per page load, on the server). */
function seenInLastDay(reports: Report[], now = Date.now()): number {
  return reports.filter((r) => now - new Date(r.last_seen_at).getTime() < 24 * 3_600_000).length;
}

const SOURCE: Record<Report["source"], string> = { server: "Website server", website: "Visitor's browser", app: "Phone app" };

/**
 * Our own crash reports (10/12/2026): every kind of error the website's server, visitors' browsers and the phone app
 * ran into, with how often and when, newest first. Personal details were taken out before anything was kept. Read
 * only; a kind not seen for 90 days is removed by the nightly checks.
 */
export default async function ErrorsPage() {
  await requirePlatformAdmin();
  // The table has no browser access at all: read with the server's key, after the admin check above.
  const { data, error } = await createAdminClient()
    .from("error_reports")
    .select("id, source, name, message, stack, where_seen, release, times, first_seen_at, last_seen_at")
    .order("last_seen_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  const reports = (data ?? []) as Report[];
  const lastDay = seenInLastDay(reports);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-indigo">Errors</h1>
      <p className="text-sm text-muted">
        Every kind of error the website, visitors&apos; browsers and the phone app ran into, newest first. The same error is
        counted, not listed again. Names, emails, phone, ID, tax and card numbers were taken out before anything was kept.
        A new kind is emailed to Givezy straight away.
      </p>
      {reports.length === 0 ? (
        <p className="rounded-card border border-border bg-surface p-4 text-sm">No errors so far. When something breaks, it shows here.</p>
      ) : (
        <>
          <p role="status" className="text-sm font-semibold text-navy">
            {lastDay === 0 ? "Nothing in the last 24 hours." : `${lastDay} ${lastDay === 1 ? "kind" : "kinds"} seen in the last 24 hours.`}
            {reports.length === 200 ? " Showing the 200 seen most recently." : ""}
          </p>
          <ul className="space-y-3">
            {reports.map((r) => (
              <li key={r.id} className="space-y-1.5 rounded-card border border-border bg-surface p-4 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-honey-soft px-2.5 py-0.5 text-xs font-semibold text-navy">{SOURCE[r.source]}</span>
                  <span className="font-semibold text-navy">{r.times === 1 ? "Once" : `${String(r.times).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} times`}</span>
                </p>
                <p className="break-words font-medium">
                  {r.name}: {r.message}
                </p>
                {r.where_seen ? <p className="break-words text-muted">Where: {r.where_seen}</p> : null}
                <p className="text-muted">
                  First {formatDateTime(r.first_seen_at)} · last {formatDateTime(r.last_seen_at)}
                  {r.release ? ` · version ${r.release}` : ""}
                </p>
                {r.stack ? (
                  <details>
                    <summary className="cursor-pointer font-semibold text-brand">Show where in the code</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-control bg-honey-soft p-3 text-xs">{r.stack}</pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
