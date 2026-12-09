import type { Metadata } from "next";
import Link from "next/link";
import { Card, Notice } from "@/components/card";
import { requirePlatformAdmin } from "@/lib/auth";
import { FLAG_DAYS, FLAG_KIND_LABEL, READ_CAP, loadFlaggedEmails, type FlaggedRead } from "@/lib/charity/flagged-emails";
import { formatDate } from "@/lib/dates";

export const metadata: Metadata = { title: "Emails with a web address" };

/**
 * Charities' emails to donors with a web address in their words (Yehuda, 07/12/2026: flagged for a look, not blocked).
 * Givezy doesn't review an email before it goes, so they are listed here after; the charity saw the same flag before
 * sending. The addresses are shown as plain text, never as links.
 */
export default async function FlaggedEmailsPage() {
  await requirePlatformAdmin();
  let read: FlaggedRead | null = null;
  try {
    read = await loadFlaggedEmails();
  } catch (e) {
    console.error("[admin emails]", e instanceof Error ? e.message : e);
  }
  return (
    <div className="space-y-5">
      <Link href="/admin" className="text-sm text-muted">← Givezy admin</Link>
      <h1 className="font-display text-2xl text-indigo">Emails with a web address</h1>
      <p className="text-sm text-muted">
        News, appeals and thank-yous charities sent to their donors in the last {FLAG_DAYS} days, and the donor journey emails they have saved (however long ago, as those keep going out), whose words
        have a web address in them, or something that looks like one. Links to Givezy&apos;s own pages aren&apos;t listed. They aren&apos;t blocked: mail
        apps turn a typed address into a link, so check each one is the charity&apos;s own and safe. If one isn&apos;t, contact the charity.
      </p>
      {!read ? (
        <Notice tone="danger">We couldn&apos;t load the emails just now. Nothing was changed. Refresh the page to try again.</Notice>
      ) : read.emails.length === 0 ? (
        <Card><p className="text-sm text-muted">No emails to donors with a web address in the last {FLAG_DAYS} days.</p></Card>
      ) : (
        <Card title={`${read.emails.length} to look at`}>
          <ul className="divide-y divide-border text-sm">
            {read.emails.map((e, i) => (
              <li key={i} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <p className="text-muted">
                  {e.kind === "journey" ? `Saved ${formatDate(e.sentAt)}` : formatDate(e.sentAt)} · {FLAG_KIND_LABEL[e.kind]}
                  {e.copies > 1 ? ` · the same words to ${e.copies} donors` : ""}
                </p>
                <p className="font-semibold text-indigo [overflow-wrap:anywhere]">
                  <Link href={`/admin/charities/${e.charityId}`} className="text-brand underline" dir="auto">{read.names.get(e.charityId) ?? "A charity"}</Link>
                  {e.subject ? <span className="font-normal text-navy" dir="auto">: {e.subject}</span> : null}
                </p>
                <ul className="space-y-0.5">
                  {(e.addresses.length ? e.addresses : ["Something that looks like a web address"]).map((a, j) => (
                    <li key={`${j}-${a}`} dir="auto" className="font-mono text-xs text-navy [overflow-wrap:anywhere]">{a}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {read.mayBeMore ? <p className="mt-3 text-xs text-muted">We read at most {String(READ_CAP).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} emails of one kind (the newest sent, or for journey emails the most recently saved), so there may be more we didn&apos;t read.</p> : null}
        </Card>
      )}
    </div>
  );
}
