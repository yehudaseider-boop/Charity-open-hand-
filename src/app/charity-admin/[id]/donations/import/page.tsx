import type { Metadata } from "next";
import Link from "next/link";
import { Card, Notice } from "@/components/card";
import { ActionLink, PageHeader } from "@/components/dash";
import { requireViewer } from "@/lib/auth";
import { loadCharityForManager } from "@/lib/charity/queries";
import { GIVEZY_PROOF_NOTE_RECORDING, viewerAddsProof, viewerCan } from "@/lib/charity/team";
import { giftsWithoutEmail, listImports } from "@/lib/charity/recorded-gifts-store";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { checkImport, importGifts, removeRecordedGifts } from "../record-actions";
import { ImportGiftsForm, RemoveImportForm } from "../record-forms";

export const metadata: Metadata = { title: "Import gifts" };

/** Past gifts from a spreadsheet (a bank export, another giving programme): checked first, then recorded. */
export default async function ImportGiftsPage({ params }: PageProps<"/charity-admin/[id]/donations/import">) {
  const { id } = await params;
  await requireViewer(`/charity-admin/${id}/donations/import`);
  await loadCharityForManager(id);
  const [imports, adds, canRecord] = await Promise.all([listImports(id), viewerAddsProof(id), viewerCan(id, "gifts")]);
  // Gifts from donors recorded without an email: removing them takes those donors' records too, and "Remove" says so.
  const noEmail = imports.length
    ? await giftsWithoutEmail(id, { importIds: imports.map((i) => i.id) }).catch((e: unknown) => {
        console.error("[imports] no-email count", e instanceof Error ? e.message : e);
        return new Map<string, number>();
      })
    : new Map<string, number>();
  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link href={`/charity-admin/${id}/donations`} className="text-muted hover:text-brand">← Donations</Link>}
        title="Import gifts from a file"
        intro={
          <>
          For gifts that reached you another way, for example from a bank statement or another giving programme. Save your spreadsheet as CSV with one gift per row.
          We check every row first and show you what would be recorded. Nothing is saved until you press Import.
          </>
        }
      />
      {!canRecord ? <Notice>Your role doesn&apos;t include recording gifts. You can see this page, but the forms are switched off. Ask your charity&apos;s owner if you need it.</Notice> : null}
      <Card title="What the file needs">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li><span className="font-medium">Date</span> (dd/mm/yyyy) and <span className="font-medium">Amount</span> (1250 or 1250.00) on every row.</li>
          <li>The donor&apos;s first name and surname, or the organisation&apos;s name.</li>
          <li>For an s18A receipt: <span className="font-medium">s18A</span> set to yes, their SA ID number (a company&apos;s CIPC number or a trust&apos;s number), their income tax number, their address and their <span className="font-medium">Email</span> (the receipt is emailed there).</li>
          <li>Optional: email (for a gift without an s18A receipt), method, campaign (its exact title), phone, and a reference (the bank reference stops the same gift being imported twice).</li>
        </ul>
        <div className="mt-4">
          <ActionLink href={`/charity-admin/${id}/donations/import/template`} download>Download the template (CSV)</ActionLink>
        </div>
      </Card>
      <Card title="Check and import">
        <fieldset disabled={!canRecord} className="m-0 min-w-0 border-0 p-0">
        <ImportGiftsForm check={checkImport.bind(null, id)} importAction={importGifts.bind(null, id)} proofNote={adds.givezy ? GIVEZY_PROOF_NOTE_RECORDING : null} />
        </fieldset>
      </Card>
      {imports.length ? (
        <Card title="Earlier imports">
          <ul className="divide-y divide-border text-sm">
            {imports.map((im) => (
              <li key={im.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-indigo">{im.file_name}</p>
                  <p className="text-muted">{formatDate(im.created_at)}: {im.gifts} {im.gifts === 1 ? "gift" : "gifts"}, {formatRand(im.total_cents)}</p>
                </div>
                {canRecord ? <RemoveImportForm action={removeRecordedGifts.bind(null, id, { importId: im.id })} gifts={im.gifts} noEmail={noEmail.get(im.id) ?? 0} /> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
