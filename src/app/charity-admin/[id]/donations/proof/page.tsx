import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/badge";
import { Card, Notice } from "@/components/card";
import { ActionLink, EmptyState, LoadError, PageHeader } from "@/components/dash";
import { DonePanel } from "@/components/done-panel";
import { requireViewer } from "@/lib/auth";
import { PROOF_KINDS, PROOF_PRIVACY, proofWaitingMessage } from "@/lib/charity/gift-proof";
import { giftsWaitingForProof, listProofs, ProofsNotSetUp, type ProofDocument, type ProofGift } from "@/lib/charity/gift-proof-store";
import { loadCharityForManager } from "@/lib/charity/queries";
import { refusedFor } from "@/lib/charity/permissions";
import { GIVEZY_PROOF_NOTE, viewerAddsProof, viewerCan } from "@/lib/charity/team";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { addProof, removeProofDocument } from "../proof-actions";
import { AddProofForm, RemoveProofForm } from "../proof-forms";

export const metadata: Metadata = { title: "Proof for gifts recorded by hand" };

/** How many waiting gifts the form lists at once (newest first): a charity can have recorded thousands. */
const LIST_AT_MOST = 300;
/** How many documents it lists (newest first), so the page stays quick however many are added (review 05/12/2026). */
const DOCS_AT_MOST = 50;

/**
 * Proof for gifts the charity recorded by hand (Yehuda, 02/12/2026): a deposit slip, EFT confirmation or bank statement
 * line, so the gift can go on an s18A receipt. One document can cover several gifts. Lists what still waits, the
 * documents already added (with Givezy's note on any it didn't accept), and the form to add one.
 */
export default async function ProofPage({ params, searchParams }: PageProps<"/charity-admin/[id]/donations/proof">) {
  const { id } = await params;
  const sp = await searchParams;
  await requireViewer(`/charity-admin/${id}/donations/proof`);
  const { charity } = await loadCharityForManager(id);
  const base = `/charity-admin/${id}/donations`;
  const back = <Link href={base} className="text-muted hover:text-brand">← Donations</Link>;
  const header = (
    <PageHeader
      back={back}
      title="Proof for gifts recorded by hand"
      intro={<>A gift you recorded yourself (EFT, cash, a cheque) goes on an s18A receipt only once you add proof that the money came in: {PROOF_KINDS}. One document can cover several gifts, for example a month&apos;s bank statement.</>}
    />
  );
  // Only the charity's own team adds and removes proof (decision 8, 07/12/2026): a Givezy admin sees the same page, with
  // the documents to open, but no form or Remove, and a line saying where proof is added.
  const [mayView, adds] = await Promise.all([viewerCan(id, "gifts"), viewerAddsProof(id)]);
  const givezy = !adds.ok;
  if (!mayView) {
    return (
      <div className="space-y-5">
        {header}
        <Notice tone="warning">{refusedFor("gifts")}</Notice>
      </div>
    );
  }

  let waiting: ProofGift[] | null = null;
  let docs: ProofDocument[] | null = null;
  let notSetUp = false;
  try {
    // One more document than is shown, to know whether there are more.
    [waiting, docs] = await Promise.all([giftsWaitingForProof(id), listProofs(id, DOCS_AT_MOST + 1)]);
  } catch (e) {
    notSetUp = e instanceof ProofsNotSetUp;
    if (!notSetUp) console.error("[proof page]", e instanceof Error ? e.message : e);
  }
  const preselected = [sp.gift].flat().filter((g): g is string => typeof g === "string").slice(0, 50);

  return (
    <div className="space-y-5">
      <DonePanel charity={charity} sp={sp} here={`${base}/proof`} />
      {header}
      {waiting === null || docs === null ? (
        <LoadError
          title={notSetUp ? "Adding proof isn't switched on yet" : "We couldn't load your gifts recorded by hand"}
          retryHref={notSetUp ? undefined : `${base}/proof`}
          back={{ href: base, label: "Back to donations" }}
        >
          {notSetUp
            ? "Nothing is wrong with your gifts. Givezy is finishing setting this up; check back soon. Until then, gifts you recorded by hand wait before they go on s18A receipts."
            : undefined}
        </LoadError>
      ) : (
        <>
          {waiting.length && !givezy ? (
            <Notice tone="warning">
              <p className="font-semibold">{proofWaitingMessage(waiting.length)}</p>
              <p className="mt-1">
                {waiting.length === 1 ? "It waits" : "They wait"} until you do, including gifts you recorded before proof was needed. Nothing else changes: {waiting.length === 1 ? "it still counts" : "they still count"} in your totals and the donor&apos;s history.
              </p>
            </Notice>
          ) : null}
          {givezy ? (
            <Card title="Proof">
              <p className="text-sm">{GIVEZY_PROOF_NOTE}</p>
              {waiting.length ? (
                <ul className="mt-3 divide-y divide-border text-sm">
                  {waiting.slice(0, LIST_AT_MOST).map((g) => (
                    <li key={g.id} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <span className="min-w-0 [overflow-wrap:anywhere]"><bdi>{g.donorName}</bdi> <span className="text-muted">{g.paidAt ? formatDate(g.paidAt) : ""} · {g.methodLabel} · waiting for proof</span></span>
                      <span className="shrink-0 tabular-nums">{formatRand(g.amountCents)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-muted">Every gift the charity recorded for an s18A receipt has proof.</p>
              )}
              {waiting.length > LIST_AT_MOST ? <p className="mt-3 text-sm text-muted">Showing the newest {LIST_AT_MOST} of {waiting.length} gifts waiting.</p> : null}
            </Card>
          ) : (
          <Card title="Add proof">
            {waiting.length ? (
              <>
                {waiting.length > LIST_AT_MOST ? (
                  <p className="mb-3 text-sm text-muted">Showing the newest {LIST_AT_MOST} of {waiting.length} gifts waiting. Once these have proof, the next ones show here.</p>
                ) : null}
                <AddProofForm
                  action={addProof.bind(null, id)}
                  preselected={preselected}
                  gifts={waiting.slice(0, LIST_AT_MOST).map((g) => ({
                    id: g.id,
                    donorName: g.donorName,
                    date: g.paidAt ? formatDate(g.paidAt) : "",
                    amountCents: g.amountCents,
                    method: g.methodLabel,
                    reference: g.reference,
                    note: g.notAcceptedNote,
                  }))}
                />
              </>
            ) : (
              <EmptyState title="Every gift you recorded for an s18A receipt has proof" action={<ActionLink href={`${base}/record`}>Record a gift</ActionLink>}>
                When you record a gift by hand that asks for an s18A receipt, it shows here until you add proof. You can add proof when you record it, too.
              </EmptyState>
            )}
            <p className="mt-4 text-xs text-muted">{PROOF_PRIVACY}</p>
          </Card>
          )}
          {docs.length ? (
            <Card title={givezy ? "Documents the charity added" : "Documents you've added"}>
              {docs.length > DOCS_AT_MOST ? (
                <p className="mb-3 text-sm text-muted">Showing the newest {DOCS_AT_MOST} documents. Older ones are still kept and still count.</p>
              ) : null}
              <ul className="divide-y divide-border text-sm">
                {docs.slice(0, DOCS_AT_MOST).map((d) => {
                  const kept = d.gifts.some((g) => g.onReceipt);
                  return (
                    <li key={d.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <a href={`/proofs/${d.id}`} target="_blank" rel="noopener" className="font-semibold text-brand underline [overflow-wrap:anywhere]" dir="auto">{d.fileName}</a>
                          <p className="text-muted">
                            Added {formatDate(d.createdAt)} · {d.gifts.length} {d.gifts.length === 1 ? "gift" : "gifts"}, {formatRand(d.gifts.reduce((t, g) => t + g.amountCents, 0))}
                          </p>
                        </div>
                        {d.status === "not_accepted" ? <Badge tone="warning">Not accepted</Badge> : <Badge tone="success">Added</Badge>}
                      </div>
                      {d.status === "not_accepted" ? (
                        <p className="rounded-control bg-warning-soft p-3 text-warning">
                          Givezy didn&apos;t accept this document: <bdi>{d.note?.replace(/[.\s]+$/, "")}</bdi>. Its gifts wait for proof again{givezy ? " until the charity adds another document." : ": add another document for them above."}
                        </p>
                      ) : null}
                      <details>
                        <summary className="cursor-pointer text-brand">The gifts it covers</summary>
                        <ul className="mt-2 space-y-1">
                          {d.gifts.map((g) => (
                            <li key={g.id} className="flex items-start justify-between gap-3">
                              <span className="min-w-0 [overflow-wrap:anywhere]"><bdi>{g.donorName}</bdi> <span className="text-muted">{g.paidAt ? formatDate(g.paidAt) : ""}{g.onReceipt ? " · on an s18A receipt" : ""}</span></span>
                              <span className="shrink-0 tabular-nums">{formatRand(g.amountCents)}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                      {kept ? (
                        <p className="text-xs text-muted">Kept for as long as the s18A receipt it supports, so it can&apos;t be removed here.</p>
                      ) : givezy ? null : (
                        <RemoveProofForm action={removeProofDocument.bind(null, id, d.id)} fileName={d.fileName} />
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
