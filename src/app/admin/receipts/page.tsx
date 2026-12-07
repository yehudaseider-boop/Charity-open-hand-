import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/badge";
import { requirePlatformAdmin } from "@/lib/auth";
import { containsPattern, safeSearch } from "@/lib/charity/dashboard";
import { formatDate, formatDateTime, taxYearLabel, taxYearName } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { receiptsEnabled } from "@/config/receipts";
import { leftOutText, remainingText } from "@/lib/receipts/issue";
import { adminCharityMissingWords } from "@/lib/receipts/details";
import { adminReceiptsReads } from "@/lib/receipts/admin-reads";
import { getRun, runNeedsFinishing, STUCK_MINUTES, type PlanSources } from "@/lib/receipts/runs";
import { finishReceipts, markReceiptsStopped, notAcceptProof, receiptEmailArrived, receiptEmailSendAgain, resendWithdrawalNotice, sendBackReceipts, signOffReceipts, voidReceipt } from "./actions";
import { EmailArrivedForm, EmailSendAgainForm, FinishForm, MarkStoppedForm, NotAcceptProofForm, SendBackForm, SignOffForm, VoidForm, WithdrawalEmailAgainForm } from "./forms";
import { missingNotice, noticeCanBeSentAgain, withdrawalNotices, type WithdrawalNotice } from "@/lib/receipts/withdrawal-notice";
import { Card } from "@/components/card";
import { listsSentBackText } from "@/lib/charity/gift-proof";

export const metadata: Metadata = { title: "Receipts" };

// A sign-off or Finish issues, prints and emails receipts one at a time and stops cleanly 15 seconds before this limit
// (REQUEST_MS in runs.ts); Finish carries on with what is left. 60 seconds is safe on any hosting plan; if it is raised
// (up to 300), raise REQUEST_MS with it (tests/receipt-run-budget.test.ts fails while they differ: a Finish pass's
// mark expires on REQUEST_MS).
export const maxDuration = 60;

const tabs = ["issued", "void"] as const;

export default async function AdminReceiptsPage({ searchParams }: PageProps<"/admin/receipts">) {
  await requirePlatformAdmin();
  const { status: raw, q: rawQ, run: rawRun, receipt: rawReceipt, lists: rawLists } = await searchParams;
  const status = tabs.includes(raw as (typeof tabs)[number]) ? (raw as (typeof tabs)[number]) : "issued";
  // Search by receipt number, donor or charity name: letters, digits, spaces and dashes only (it goes into a filter).
  const q = typeof rawQ === "string" ? safeSearch(rawQ) : "";

  const supabase = await createClient();
  let query = supabase
    .from("s18a_receipts")
    .select(
      "id, tax_year, amount_cents, issued_at, voided_at, void_reason, pdf_path, emailed_at, reference:details->>receipt_reference, charity_name:details->charity->>legal_name_en, donor_name:details->donor->>name",
    )
    .eq("status", status)
    .order("issued_at", { ascending: false })
    .limit(100);
  if (q) {
    query = query.or(
      `details->>receipt_reference.ilike.${containsPattern(q)},details->donor->>name.ilike.${containsPattern(q)},details->charity->>legal_name_en.ilike.${containsPattern(q)}`,
    );
  }
  const { justRan, list, waiting, unfinished, years, unknownEmails, pending, plans } = await adminReceiptsReads({ runId: typeof rawRun === "string" ? rawRun : null, list: query });
  const { data: receipts, error } = list;
  if (error) throw error;
  // Whether each withdrawn receipt's donor was emailed (02/12/2026). A failed read says so rather than hide it.
  const notices = status === "void" ? await withdrawalNotices((receipts ?? []).map((r) => r.id as string)).catch(() => null) : new Map<string, WithdrawalNotice>();
  const detailsMissing = plans.map((p) => (p ? p.detailsMissing.length : null));
  // Receipts the charity declined (09/11/2026): left out of its list, and the donor asked to contact the charity.
  const declined = plans.map((p) => p?.counts.declined ?? 0);
  const enabled = receiptsEnabled();

  return (
    <div className="space-y-4">
      <Link href="/admin" className="text-sm text-muted">← Givezy admin</Link>
      <h1 className="font-display text-2xl text-indigo">s18A receipts</h1>
      {rawReceipt === "unavailable" ? <p role="status" className="rounded-control bg-warning-soft p-3 text-sm text-warning">That s18A receipt PDF isn&apos;t available. It may have been withdrawn, or its PDF is not ready yet.</p> : null}

      {justRan?.summary ? <RunDone run={justRan} /> : null}
      {justRan?.status === "cancelled" ? (
        <section role="status" aria-label="What just happened" className="space-y-1 rounded-card border border-border bg-warning-soft p-4 text-sm">
          <p className="font-medium text-navy">{justRan.charity_name}, {taxYearLabel(justRan.tax_year)}: nothing was issued.</p>
          <p>It went back to the charity&apos;s receipts page with the new list and this note: &ldquo;{justRan.cancelled_reason}&rdquo;</p>
          {/* After a proof document wasn't accepted: how many lists went back with it (decision 10, 07/12/2026). */}
          {typeof rawLists === "string" && listsSentBackText(rawLists) ? <p className="font-medium">{listsSentBackText(rawLists)}</p> : null}
        </section>
      ) : null}

      <section className="space-y-3" aria-labelledby="waiting-runs">
        <h2 id="waiting-runs" className="font-semibold">Waiting for your check</h2>
        {!enabled ? (
          <p className="rounded-card bg-warning-soft p-3 text-sm text-warning">
            Receipts are switched off until the attorney confirms the wording (RECEIPTS_ENABLED and RECEIPT_WORDING_CONFIRMED). Charities can approve their lists; signing off is refused until then.
          </p>
        ) : null}
        {waiting.length === 0 ? <p className="text-sm text-muted">No charity has a list waiting. A charity approves its list after the tax year closes.</p> : null}
        {waiting.map((w, i) => (
          <div key={w.id} className="space-y-2 rounded-card border border-border bg-surface p-4 text-sm">
            <p className="font-medium">{w.charity_name}</p>
            <p>
              {taxYearLabel(w.tax_year)}: {w.receipts_planned} {w.receipts_planned === 1 ? "receipt" : "receipts"}, {formatRand(w.total_cents)}. Approved by the charity on {formatDate(w.charity_approved_at)}.
            </p>
            {declined[i] ? (
              <p className="text-muted">
                The charity declined {declined[i]} {declined[i] === 1 ? "receipt" : "receipts"} after checking {declined[i] === 1 ? "it" : "them"}: left out of this list, and each donor was asked to contact the charity.
              </p>
            ) : null}
            {plans[i] ? <GiftSourcesBlock sources={plans[i]!.sources} runId={w.status === "issuing" ? null : w.id} /> : null}
            {pending[i] ? <p className="text-warning">{pending[i]} s18A {pending[i] === 1 ? "payment" : "payments"} from the last days of the year still pending. Check Payments first.</p> : null}
            {detailsMissing[i] ? (
              <p className="text-warning">
                Details missing: {detailsMissing[i]} {detailsMissing[i] === 1 ? "gift" : "gifts"} held back, because the donor asked for an s18A receipt but hasn&apos;t added the ID or registration number, income tax number and address yet. They are not on this list and get no receipt until they do.
              </p>
            ) : detailsMissing[i] === null ? <p className="text-muted">We couldn&apos;t check for gifts with missing s18A details just now. Refresh the page to try again.</p> : null}
            {plans[i]?.charityMissing.length ? (
              <p className="font-medium text-warning">
                Every receipt on this list would be refused, so signing off issues nothing yet. {adminCharityMissingWords(plans[i]!.charityMissing)}{" "}
                <Link href={`/admin/charities/${w.charity_id}`} className="text-brand underline">Open the charity&apos;s page</Link>.
              </p>
            ) : null}
            {w.status === "issuing" ? (
              <div className="space-y-2">
                <p className="text-muted">Being issued since {w.signed_off_at ? formatDateTime(w.signed_off_at) : "just now"}.</p>
                {w.stuck ? (
                  <>
                    <p className="text-warning">This has taken more than {STUCK_MINUTES} minutes, so it most likely stopped part way.</p>
                    <MarkStoppedForm action={markReceiptsStopped.bind(null, w.id)} />
                  </>
                ) : null}
              </div>
            ) : (
              <>
                <SignOffForm action={signOffReceipts.bind(null, w.id)} count={w.receipts_planned} total={formatRand(w.total_cents)} />
                <details>
                  <summary className="cursor-pointer text-brand">Send it back to the charity</summary>
                  <div className="mt-2"><SendBackForm action={sendBackReceipts.bind(null, w.id, w.total_cents)} /></div>
                </details>
              </>
            )}
          </div>
        ))}
        {unfinished.map((u) => (
          <div key={u.id} className="space-y-2 rounded-card border border-border bg-warning-soft p-4 text-sm">
            <p className="font-medium">{u.charity_name}, {taxYearLabel(u.tax_year)}: not finished</p>
            <p>
              {u.summary?.issued ?? 0} issued, {u.summary?.pdfsMade ?? 0} PDFs made, {u.summary?.emailed ?? 0} emailed.
              {u.summary?.failed[0] ? ` Some steps failed (${u.summary.failed[0].message}).` : (u.summary?.remaining ?? 0) > 0 ? "" : " Not every receipt has been emailed yet."}{" "}
              {remainingText(u.summary ?? {})}{" "}
              Finish makes what is missing and sends what wasn&apos;t sent. It only ever issues receipts the charity approved.
            </p>
            <FinishForm action={finishReceipts.bind(null, u.id)} />
          </div>
        ))}
      </section>
      {unknownEmails.length ? (
        <section className="space-y-3" aria-labelledby="unknown-emails">
          <h2 id="unknown-emails" className="font-semibold">Receipt emails that may not have arrived</h2>
          <p className="text-sm text-muted">
            These sends were cut off or a run stopped while sending, so they may have gone. They are never sent again by themselves. Ask the donor, then choose.
          </p>
          {unknownEmails.map((u) => (
            <div key={u.receiptId} className="space-y-2 rounded-card border border-border bg-warning-soft p-4 text-sm">
              <p className="font-medium">{u.reference}, <bdi>{u.charityName}</bdi></p>
              <p className="text-muted">Donor: <bdi>{u.donorName}</bdi>. Flagged {formatDate(u.flaggedAt)}{u.why ? `: ${u.why}` : ""}</p>
              <div className="flex flex-wrap gap-4">
                <EmailArrivedForm action={receiptEmailArrived.bind(null, u.receiptId)} />
                <EmailSendAgainForm action={receiptEmailSendAgain.bind(null, u.receiptId)} />
              </div>
            </div>
          ))}
        </section>
      ) : null}
      {years.length ? (
        <Card title="Yearly lists for SARS (draft)">
          <p className="mb-2 text-sm text-muted">
            Every issued receipt for a charity&apos;s tax year, with the last 4 digits of each ID and tax number and anything SARS will want that is missing.
            A list to check, not the SARS file itself: each charity submits its own IT3(d) from its dashboard (s18A receipts, SARS submission), as an eFiling capture sheet or the SARS data file.
          </p>
          <ul className="divide-y divide-border text-sm">
            {years.map((y) => (
              <li key={`${y.charityId}-${y.taxYear}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">{y.charityName}, {taxYearName(y.taxYear)} tax year <span className="text-muted">({y.count} {y.count === 1 ? "receipt" : "receipts"})</span></span>
                <span className="space-x-3">
                  <a href={`/admin/receipts/year-list?charity=${y.charityId}&year=${y.taxYear}`} className="text-brand underline">CSV</a>
                  <a href={`/admin/receipts/year-list?charity=${y.charityId}&year=${y.taxYear}&format=xlsx`} className="text-brand underline">Excel</a>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <nav aria-label="Show receipts" className="flex gap-2 text-sm">
        {tabs.map((t) => (
          <Link
            key={t}
            href={`/admin/receipts?status=${t}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
            className={`rounded-full border px-3 py-1.5 ${t === status ? "border-brand bg-brand-soft text-indigo" : "border-outline"}`}
          >
            {t === "issued" ? "Issued" : "Withdrawn"}
          </Link>
        ))}
      </nav>
      <form className="flex gap-2" role="search">
        <input type="hidden" name="status" value={status} />
        <input
          name="q"
          defaultValue={q}
          placeholder="Receipt number, donor or charity"
          aria-label="Search receipts"
          className="w-full rounded-control border border-border bg-surface px-3 py-2 text-sm"
        />
        <button type="submit" className="shrink-0 whitespace-nowrap rounded-control bg-brand px-4 py-2 text-sm font-semibold text-brand-contrast">Search</button>
      </form>
      <p className="text-xs text-muted">{q ? `Matches for \u201c${q}\u201d (up to 100).` : "The latest 100. Search to find an older receipt."}</p>
      {receipts && receipts.length > 0 ? (
        <ul className="space-y-3">
          {receipts.map((r) => (
            <li key={r.id} className="rounded-card border border-border bg-surface p-4 text-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{r.reference}</p>
                  <p><bdi>{r.charity_name}</bdi></p>
                  <p className="text-muted">Donor: {r.donor_name}</p>
                  <p className="text-muted">{taxYearLabel(r.tax_year)}</p>
                  <p className="text-muted">Issued {formatDate(r.issued_at)}</p>
                </div>
                <div className="space-y-1 text-right">
                  <p className="font-medium">{formatRand(r.amount_cents)}</p>
                  {status === "issued" ? (
                    <>
                      <div>{r.pdf_path ? <Link href={`/receipts/${r.id}`} prefetch={false} className="text-brand underline">PDF</Link> : <Badge tone="warning">No PDF yet</Badge>}</div>
                      <div>{r.emailed_at ? <Badge tone="success">Emailed {formatDate(r.emailed_at)}</Badge> : <Badge>Not emailed</Badge>}</div>
                    </>
                  ) : null}
                </div>
              </div>
              {status === "void" ? (
                <>
                  <p className="mt-2 text-muted">Withdrawn {r.voided_at ? formatDate(r.voided_at) : ""}: {r.void_reason}</p>
                  <WithdrawalNoticeLine receiptId={r.id as string} voidedAt={(r.voided_at as string | null) ?? null} notice={notices === null ? "unread" : (notices.get(r.id as string) ?? null)} />
                </>
              ) : (
                <details className="mt-3">
                  <summary className="cursor-pointer text-danger">Withdraw this receipt</summary>
                  <div className="mt-2"><VoidForm action={voidReceipt.bind(null, r.id)} /></div>
                </details>
              )}
            </li>
          ))}
        </ul>
      ) : q ? (
        // A search that found nothing says so, not that there are no receipts at all (02/12/2026).
        <p className="text-sm text-muted">
          No {status === "issued" ? "issued" : "withdrawn"} receipts match &ldquo;{q}&rdquo;. Check the spelling, or search by receipt number.{" "}
          <Link href={`/admin/receipts?status=${status}`} className="text-brand underline">Clear the search</Link>
        </p>
      ) : (
        <p className="text-sm text-muted">{status === "issued" ? "No receipts have been issued yet." : "No receipts have been withdrawn."}</p>
      )}
    </div>
  );
}

/**
 * The gifts on a list paid online, and apart from them the gifts the charity recorded by hand: how many, the total,
 * how they came in and who recorded them, and each one with its proof to open (02/12/2026: every hand-recorded gift on
 * a list has proof; one without waits off the list). A document can be marked not accepted with a note while the list
 * waits for the check (`runId`): its gifts wait for proof again and the list goes back to the charity.
 */
function GiftSourcesBlock({ sources: s, runId }: { sources: PlanSources; runId: string | null }) {
  const gifts = (n: number) => `${n} ${n === 1 ? "gift" : "gifts"}`;
  return (
    <div className="space-y-1">
      <p>Paid online through Givezy: {gifts(s.online.count)}, {formatRand(s.online.totalCents)}.</p>
      {s.byHand.count === 0 ? (
        <p className="text-muted">Recorded by hand by the charity: none.</p>
      ) : (
        <div className="space-y-1 rounded-control bg-warning-soft p-3">
          <p className="font-medium text-navy">Recorded by hand by the charity: {gifts(s.byHand.count)}, {formatRand(s.byHand.totalCents)}. Givezy didn&apos;t take these payments: check them before you sign off.</p>
          <p>How they came in: {s.byHand.methods.map((m) => `${m.label} ${m.count} (${formatRand(m.totalCents)})`).join(", ")}.</p>
          <p>
            Recorded by:{" "}
            {s.byHand.recorders.map((r, k) => (
              <span key={r.userId ?? `gone-${k}`}>
                {k ? ", " : ""}
                <bdi>{r.name}</bdi> {r.count} ({formatRand(r.totalCents)})
              </span>
            ))}
            .
          </p>
          <HandRecordedProof gifts={s.byHand.gifts} runId={runId} />
        </div>
      )}
    </div>
  );
}

/** Each hand-recorded gift on the list with its proof document(s), to open before signing off. */
function HandRecordedProof({ gifts, runId }: { gifts: PlanSources["byHand"]["gifts"]; runId: string | null }) {
  // One document can cover several gifts: each is shown once, with the gifts it covers on this list.
  const docs = new Map<string, { id: string; fileName: string; status: string; note: string | null; gifts: typeof gifts }>();
  const none: typeof gifts = [];
  for (const g of gifts) {
    const ok = g.proofs.filter((p) => p.status === "submitted");
    if (!ok.length) none.push(g);
    for (const p of ok) {
      const d = docs.get(p.id) ?? { ...p, gifts: [] };
      d.gifts.push(g);
      docs.set(p.id, d);
    }
  }
  return (
    <details className="pt-1" open={gifts.length <= 10}>
      <summary className="cursor-pointer font-medium text-brand">Proof for each gift recorded by hand ({gifts.length})</summary>
      <ul className="mt-2 space-y-3">
        {[...docs.values()].map((d) => (
          <li key={d.id} className="space-y-1 rounded-control border border-border bg-surface p-3">
            <p className="flex flex-wrap items-center gap-2">
              <a href={`/proofs/${d.id}`} target="_blank" rel="noopener" className="font-semibold text-brand underline [overflow-wrap:anywhere]" dir="auto">{d.fileName}</a>
              <span className="text-muted">covers {d.gifts.length} {d.gifts.length === 1 ? "gift" : "gifts"} here</span>
            </p>
            <ul className="space-y-0.5">
              {d.gifts.map((g) => (
                <li key={g.id} className="flex items-start justify-between gap-3">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <bdi>{g.donorName}</bdi> <span className="text-muted">{g.paidAt ? formatDate(g.paidAt) : ""} · {g.label} · recorded by <bdi>{g.recorderName}</bdi></span>
                  </span>
                  <span className="shrink-0 tabular-nums">{formatRand(g.amountCents)}</span>
                </li>
              ))}
            </ul>
            {runId ? (
              <details>
                <summary className="cursor-pointer text-danger">Not accepted?</summary>
                <div className="mt-2"><NotAcceptProofForm action={notAcceptProof.bind(null, runId, d.id)} /></div>
              </details>
            ) : null}
          </li>
        ))}
        {none.length ? (
          <li className="rounded-control bg-danger-soft p-3 text-danger">
            No proof found for {none.length} {none.length === 1 ? "gift" : "gifts"} on this list: {none.map((g) => g.donorName).join(", ")}. Don&apos;t sign off: send the list back to the charity.
          </li>
        ) : null}
      </ul>
    </details>
  );
}

/** Whether the donor was told their s18A receipt was withdrawn, with "Send the email again" when it didn't go. */
function WithdrawalNoticeLine({ receiptId, voidedAt, notice }: { receiptId: string; voidedAt: string | null; notice: WithdrawalNotice | null | "unread" }) {
  if (notice === "unread") return <p className="mt-1 text-warning">We couldn&apos;t check whether the donor was emailed just now. Refresh the page to try again.</p>;
  if (!notice && missingNotice(voidedAt) === "before_emails") return <p className="mt-1 text-muted">Donor not emailed about it (withdrawn before withdrawal emails were added).</p>;
  // Withdrawn since, with nothing recorded: it stopped before the email was started, so nothing was sent (02/12/2026).
  if (!notice) {
    return (
      <div className="mt-2 space-y-2 rounded-control bg-warning-soft p-3 text-warning">
        <p>The donor hasn&apos;t been emailed about it: the withdrawal stopped before the email was started. Nothing was sent.</p>
        <WithdrawalEmailAgainForm action={resendWithdrawalNotice.bind(null, receiptId)} mayHaveGone={false} />
      </div>
    );
  }
  if (notice.status === "sent") return <p className="mt-1"><Badge tone="success">Donor emailed {notice.sentAt ? formatDate(notice.sentAt) : ""}</Badge></p>;
  if (notice.status === "skipped" && !noticeCanBeSentAgain(notice)) return <p className="mt-1 text-muted">Donor not emailed: {notice.lastError ?? "no address to send to"}.</p>;
  // Skipped while email was off for this address: it never went, so it can be sent once email is on (review 05/12/2026).
  if (notice.status === "skipped") {
    return (
      <div className="mt-2 space-y-2 rounded-control bg-warning-soft p-3 text-warning">
        <p>The donor hasn&apos;t been emailed about it: email was off here for this address when it was withdrawn (switched off, or not on the allow list). Nothing was sent.</p>
        <WithdrawalEmailAgainForm action={resendWithdrawalNotice.bind(null, receiptId)} mayHaveGone={false} />
      </div>
    );
  }
  if (notice.status === "sending" && !notice.stuck) return <p className="mt-1 text-muted">Emailing the donor now. Refresh in a minute.</p>;
  const mayHaveGone = notice.status === "unknown" || notice.status === "sending";
  return (
    <div className="mt-2 space-y-2 rounded-control bg-warning-soft p-3 text-warning">
      <p>
        {mayHaveGone
          ? "The email telling the donor was cut off part-way, so it may or may not have gone. Ask the donor before sending it again."
          : `The email telling the donor didn't go${notice.lastError ? ` (${notice.lastError})` : ""}. Nothing was sent.`}
      </p>
      <WithdrawalEmailAgainForm action={resendWithdrawalNotice.bind(null, receiptId)} mayHaveGone={mayHaveGone} />
    </div>
  );
}

/** What a sign-off or a finish just did, from the run's own record. */
function RunDone({ run }: { run: NonNullable<Awaited<ReturnType<typeof getRun>>> }) {
  const s = run.summary!;
  const unfinished = runNeedsFinishing(s);
  return (
    <section role="status" aria-label="What just happened" className={`space-y-1 rounded-card border border-border p-4 text-sm ${unfinished ? "bg-warning-soft" : "bg-brand-soft"}`}>
      <p className="font-medium text-navy">
        {run.charity_name}, {taxYearLabel(run.tax_year)}: {s.issued} of {s.planned} {s.planned === 1 ? "receipt" : "receipts"} issued, {s.pdfsMade} PDFs made, {s.emailed} emailed.
      </p>
      {s.skippedByReason?.details_missing ? (
        <p>Details missing: {s.skippedByReason.details_missing} {s.skippedByReason.details_missing === 1 ? "gift was" : "gifts were"} held back, because the donor hasn&apos;t added the s18A details yet. No receipt was issued for {s.skippedByReason.details_missing === 1 ? "it" : "them"}.</p>
      ) : null}
      {leftOutText(s) ? <p>{leftOutText(s)}</p> : null}
      {remainingText(s) ? <p className="font-medium">{remainingText(s)}</p> : null}
      {unfinished ? (
        <p>
          Not everything is done yet{s.emailed < s.issued && s.failed.length === 0 && s.emailFailed === 0 ? ": receipts are not emailed while email is not switched on (EMAIL_TRANSPORT) or SITE_URL is missing" : ""}.
          It is listed below under &ldquo;not finished&rdquo;. Finish makes what is missing and sends what wasn&apos;t sent; it only ever issues receipts the charity approved.
        </p>
      ) : (
        <p>All done. Each donor has their receipt by email, and the charity sees them on its receipts page.</p>
      )}
    </section>
  );
}
