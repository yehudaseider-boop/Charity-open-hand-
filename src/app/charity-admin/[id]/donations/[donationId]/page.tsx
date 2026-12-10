import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/badge";
import { Card } from "@/components/card";
import { requireViewer } from "@/lib/auth";
import { addressLine, donationStatus, donorName, shownEmail } from "@/lib/charity/dashboard";
import { DONATION_FIELDS, type DonationRow } from "@/lib/charity/dashboard-queries";
import { loadCharityForManager } from "@/lib/charity/queries";
import { viewerCan } from "@/lib/charity/team";
import { formatDate, formatDateTime, taxYearName } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { leftCents, partRefundNote } from "@/lib/donations/what-is-left";
import { donationReference } from "@/lib/donations/reference";
import { createClient } from "@/lib/supabase/server";
import { dedicationFrom, dedicationLine } from "@/lib/donations/dedication";
import { cameInBy } from "@/lib/charity/recorded-gifts";
import { giftSourceLabel } from "@/lib/donations/source";
import { removeRecordedGifts } from "../record-actions";
import { giftsWithoutEmail } from "@/lib/charity/recorded-gifts-store";
import { RemoveImportForm } from "../record-forms";
import { BackLink } from "@/components/back-link";
import { PageHeader } from "@/components/dash";

export const metadata: Metadata = { title: "Donation" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-border py-2.5 text-sm last:border-0">
      <dt className="shrink-0 font-semibold text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-navy [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export default async function DonationPage({ params }: PageProps<"/charity-admin/[id]/donations/[donationId]">) {
  const { id, donationId } = await params;
  await requireViewer(`/charity-admin/${id}/donations/${donationId}`);
  await loadCharityForManager(id);
  if (!/^[0-9a-f-]{36}$/i.test(donationId)) notFound();

  const supabase = await createClient();
  // A failed read goes to the error page ("Try again"), never to "not found".
  const { data, error } = await supabase.from("charity_donations").select(DONATION_FIELDS).eq("charity_id", id).eq("id", donationId).maybeSingle();
  if (error) throw new Error(`Donation not read: ${error.message}`);
  if (!data) notFound();
  const d = data as unknown as DonationRow;
  const s = donationStatus[d.status];

  // The receipt this donation is on, if one has been issued (a narrow view: no donor ID or tax digits).
  // If it can't be read, the page doesn't guess: "Not issued yet" (and "Remove") would be wrong for a receipted gift.
  const { data: links, error: linkError } = await supabase.from("charity_receipt_donations").select("receipt_id, status, reference").eq("donation_id", donationId);
  if (linkError) throw new Error(`Receipt not read: ${linkError.message}`);
  const campaign = d.campaign_id ? (await supabase.from("campaigns").select("title").eq("id", d.campaign_id).eq("charity_id", id).maybeSingle()).data : null;
  const receipts = (links ?? []).map((l) => ({ id: l.receipt_id as string, status: l.status as string, reference: l.reference as string }));
  // A donor recorded without an email: removing the gift takes their record too, and "Remove" says so (04/12/2026).
  const noEmail = d.recorded_method && receipts.length === 0
    ? ((await giftsWithoutEmail(id, { donationId: d.id }).catch((e: unknown) => {
        console.error("[donation] no-email check", e instanceof Error ? e.message : e);
        return new Map<string, number>();
      })).get(d.id) ?? 0)
    : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        back={<BackLink href={`/charity-admin/${id}/donations`}>← Donations</BackLink>}
        title={<span className="tabular-nums">{formatRand(leftCents(d))}</span>}
        intro={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={s.tone}>{s.label}</Badge>
            <span><bdi>{donorName(d)}</bdi>, {formatDate(d.paid_at ?? d.created_at)}</span>
          </span>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Donation">
        <dl>
          {d.recorded_method ? null : <Row label="Started">{formatDateTime(d.created_at)}</Row>}
          {d.paid_at ? <Row label={d.recorded_method ? "Came in" : "Paid"}>{d.recorded_method ? formatDate(d.paid_at) : formatDateTime(d.paid_at)}</Row> : null}
          <Row label="How it came in">{cameInBy(d.recorded_method)}</Row>
          {d.recorded_method ? null : <Row label="Came from">{giftSourceLabel(d.came_from)}</Row>}
          {d.campaign_id ? (
            <Row label="Campaign">
              <Link href={`/charity-admin/${id}/donations?campaign=${d.campaign_id}`} className="font-semibold text-brand underline hover:text-indigo">{(campaign?.title as string | undefined) ?? "A campaign"}</Link>
            </Row>
          ) : null}
          {d.external_ref ? <Row label="Your reference">{d.external_ref}</Row> : null}
          {/* What is left shows above; the gift as given and what was refunded of it, in plain words. */}
          {partRefundNote(d) ? <Row label="Refunded in part">{partRefundNote(d)}</Row> : null}
          {d.refunded_at ? <Row label="Refunded">{formatDateTime(d.refunded_at)}</Row> : null}
          {d.charged_back_at ? <Row label="Charged back">{formatDateTime(d.charged_back_at)}</Row> : null}
          {d.tax_year ? <Row label="Tax year">{taxYearName(Number(d.tax_year))}</Row> : null}
          <Row label="s18A receipt requested">{d.wants_18a ? "Yes" : "No"}</Row>
          <Row label="Reference">{donationReference(d.id)}</Row>
        </dl>
      </Card>

      <Card title="Donor">
        <dl>
          <Row label="Name"><bdi>{donorName(d)}</bdi></Row>
          {d.is_anonymous ? <Row label="Anonymous">Not shown on public pages. You see the details because you need them to record the donation.</Row> : null}
          {d.contact_person ? <Row label="Contact person">{d.contact_person}</Row> : null}
          {d.registration_number ? <Row label="Registration number">{d.registration_number}</Row> : null}
          {shownEmail(d.email) ? <Row label="Email"><a href={`mailto:${d.email}`} className="text-brand underline">{d.email}</a></Row> : null}
          {d.phone ? <Row label="Phone">{d.phone}</Row> : null}
          {addressLine(d) ? <Row label="Address">{addressLine(d)}</Row> : null}
        </dl>
      </Card>
      </div>

      {dedicationFrom(d.dedication_kind, d.dedication_name) ? (
        <Card title="Dedication">
          <p className="text-sm" dir="auto">{dedicationLine(dedicationFrom(d.dedication_kind, d.dedication_name)!)}</p>
        </Card>
      ) : null}

      {d.message ? (
        <Card title="Message from the donor">
          <p className="whitespace-pre-wrap break-words text-sm">{d.message}</p>
        </Card>
      ) : null}

      <Card title="s18A receipt">
        {receipts.length === 0 ? (
          <p className="text-sm text-muted">
            {d.wants_18a ? "Not issued yet. Receipts are issued after the tax year ends." : "The donor did not ask for a receipt."}
          </p>
        ) : (
          <ul className="space-y-1 text-sm">
            {receipts.map((r) => (
              <li key={r.id}>
                {r.reference}{" "}
                {r.status === "void" ? <Badge tone="warning">Withdrawn</Badge> : <Badge tone="success">Issued</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {d.recorded_method && receipts.length === 0 && (await viewerCan(id, "gifts")) ? (
        <Card title="A mistake?">
          <p className="mb-3 text-sm text-muted">You recorded this gift, so you can remove it until it is on an s18A receipt. Then record it again with the right details.</p>
          <RemoveImportForm action={removeRecordedGifts.bind(null, id, { donationId: d.id })} gifts={1} noEmail={noEmail} />
        </Card>
      ) : null}
    </div>
  );
}
