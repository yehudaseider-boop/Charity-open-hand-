import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/badge";
import { Card, Notice } from "@/components/card";
import { charityDecisionNotice } from "@/lib/admin/charity-decision-notice";
import { DocumentList, OrganisationSummary, PrivateSummary } from "@/components/charity-summary";
import { requirePlatformAdmin } from "@/lib/auth";
import { bankCheckLines, loadBankCheck } from "@/lib/charity/bank-check";
import { charitiesWithSameNumber } from "@/lib/charity/same-number";
import { applicationChecklist, isComplete } from "@/lib/charity/checklist";
import { charityBadges } from "@/lib/charities";
import { createAdminClient } from "@/lib/supabase/admin";
import { cutColumnsReady } from "@/lib/donations/platform-fee";
import { loadCharityForManager, publicImageUrl } from "@/lib/charity/queries";
import { statusLabels, type CharityStatus } from "@/lib/charity/status";
import { formatDate, formatDateTime } from "@/lib/dates";
import { getGateway } from "@/lib/gateway";
import { createClient } from "@/lib/supabase/server";
import {
  addCharityAdmin,
  adminUploadDocument,
  approveCharity,
  makeCharityOwner,
  removeCharityAdmin,
  resetSecondStep,
  setUpReceipts,
  connectToGateway,
  reinstateCharity,
  setFoundingCharity,
  rejectCharity,
  changeBankDetails,
  correctReceiptDetails,
  recheckBank,
  revealBankAccount,
  revokeS18a,
  suspendCharity,
} from "./actions";
import { UploadForm } from "@/app/charity-admin/[id]/application/forms";
import { canIssue18a } from "@/lib/charities";
import { isUuid } from "@/lib/ids";
import { readSubmissionVersion } from "@/lib/charity/submission-version";
import { AddAdminForm, ApproveForm, ChangeBankForm, ReasonForm, ReceiptDetailsForm, ReceiptsForm, SimpleForm } from "./forms";
import { firstParam } from "@/lib/form";
import { changeLine, changesFromAudit, correctedTellLine, issuedReceiptsLine, isCorrectedKey, receiptDetailValues, seenDetails } from "@/lib/charity/receipt-details";

export const metadata: Metadata = { title: "Review charity" };

/** A contact change this recent could be someone else's: don't call that number to check a reset. */
const CONTACT_CHANGE_CAUTION_DAYS = 30;
const changedRecently = (at: string) => Date.now() - new Date(at).getTime() < CONTACT_CHANGE_CAUTION_DAYS * 24 * 60 * 60 * 1000;

export default async function AdminCharityPage({ params, searchParams }: PageProps<"/admin/charities/[id]">) {
  await requirePlatformAdmin();
  const { id } = await params;
  // What Approve or Send back for changes just did (02/12/2026): only words from our own list, keyed by the address.
  const query = await searchParams;
  const decided = charityDecisionNotice(query.done);
  // What a correction of the receipt details just did (06/12/2026): only our own words, keyed by the address.
  const corrected = firstParam(query.corrected);
  // Read before the page's own data, so a change after it shows as a changed application when approving.
  const submission = isUuid(id) ? await readSubmissionVersion(id) : null;
  const { charity, priv, documents } = await loadCharityForManager(id);
  // The founding mark (platform fee, 09/12/2026). Null before its database change, or if it can't be read.
  const foundingRow = cutColumnsReady()
    ? await (async () => {
        try {
          return await createAdminClient().from("charities").select("is_founding").eq("id", id).maybeSingle();
        } catch {
          return null;
        }
      })()
    : null;
  const founding = !foundingRow || foundingRow.error || !foundingRow.data ? null : foundingRow.data.is_founding === true;
  const bankCheck = bankCheckLines(await loadBankCheck(id));
  const supabase = await createClient();
  const [{ data: memberships }, { data: history }, { data: updates }, { data: campaignRows }, { data: contactChanges }] = await Promise.all([
    supabase.from("charity_admins").select("user_id, role").eq("charity_id", id),
    supabase
      .from("audit_log")
      .select("id, action, details, created_at")
      .eq("entity_type", "charity")
      .eq("entity_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
    // What goes public the moment the charity is approved: check it with the application.
    supabase.from("charity_updates").select("id, body_en, created_at").eq("charity_id", id).order("created_at", { ascending: false }).limit(10),
    supabase.from("campaigns").select("id, title, description, status").eq("charity_id", id).eq("status", "active").limit(3),
    // When the contact email or phone last changed, so a reset isn't checked on a number someone just put there.
    supabase
      .from("audit_log")
      .select("created_at")
      .eq("entity_type", "charity")
      .eq("entity_id", id)
      .in("action", ["charity.contact_email_changed", "charity.contact_phone_changed"])
      .order("created_at", { ascending: false })
      .limit(1),
  ]);
  const contactChangedAt = (contactChanges?.[0]?.created_at as string | undefined) ?? null;

  // The details that print on s18A receipts, and how many receipts already carry the old ones (they keep them).
  const canCorrect = charity.status === "approved" || charity.status === "suspended";
  const receiptDetails = receiptDetailValues(charity);
  const { count: issuedCount, error: issuedError } = canCorrect
    ? await supabase.from("s18a_receipts").select("id", { count: "exact", head: true }).eq("charity_id", id).eq("status", "issued")
    : { count: null, error: null };
  const issued = issuedError ? null : (issuedCount ?? 0);
  // The correction just saved: the newest entry of its kind in the history read above.
  const lastCorrection = isCorrectedKey(corrected) ? (history ?? []).find((h) => h.action === "charity.receipt_details_corrected") : undefined;

  // Another charity already listed under the same registration number: a person looks before approving, and
  // approving then needs a written reason.
  const sameNumber = await charitiesWithSameNumber(charity);
  // SARS needs one of these on every s18A receipt (missingForCharity): the s18A receipts box shows again without it.
  const noReferenceNumber = !charity.s18a_reference?.trim() && !charity.pbo_number?.trim();

  // charity_admins links to auth users, so look up their emails separately.
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, email")
    .in("id", (memberships ?? []).map((m) => m.user_id));
  const emailOf = new Map((profiles ?? []).map((p) => [p.id, p.email as string]));
  const admins = (memberships ?? []).map((m) => ({ userId: m.user_id as string, email: emailOf.get(m.user_id) ?? "Unknown", role: m.role }));

  const status = statusLabels[charity.status as CharityStatus];
  const checklist = applicationChecklist({ charity, priv, documentTypes: documents.map((d) => d.document_type) });
  const badges = charityBadges(charity);
  const hasMandateDoc = documents.some((d) => d.document_type === "receipting_mandate");

  // A misconfigured gateway must not take this page down.
  let gatewayName: string | null = null;
  try {
    gatewayName = getGateway().name;
  } catch (e) {
    console.error(e);
  }
  return (
    <div className="space-y-4">
      {decided ? (
        <p role="status" className={`rounded-control p-3 text-sm ${decided.tone === "success" ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
          {decided.text}
        </p>
      ) : null}
      <div>
        <Link href="/admin/charities" className="text-sm text-muted">← Charities</Link>
        <h1 className="mt-1 font-display text-2xl text-indigo"><bdi>{charity.name_en}</bdi></h1>
        <div className="mt-2 flex flex-wrap gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          {badges.verified ? <Badge tone="brand">Verified</Badge> : null}
          {badges.s18a ? <Badge tone="success">s18A</Badge> : null}
          {charity.is_s18a && !badges.s18a ? <Badge tone="warning">s18A confirmed, mandate missing</Badge> : null}
        </div>
        <p className="mt-2 text-sm">
          <Link href={`/charity-admin/${charity.id}`} className="text-brand underline">Open their dashboard, as they see it</Link>
          <span className="text-muted"> (donations, donors, notes, campaigns). You have the owner&apos;s powers there, so anything you save, send or remove is real.</span>
        </p>
      </div>

      {charity.rejection_reason ? (
        <Notice tone="danger">
          <p className="font-medium">{charity.status === "suspended" ? "Suspension reason" : "Last review note"}</p>
          <p className="mt-1 whitespace-pre-line">{charity.rejection_reason}</p>
        </Notice>
      ) : null}

      {charity.status === "pending_review" ? (
        <Card title="Decision">
          {isComplete(checklist) ? null : <Notice tone="warning">The application is incomplete.</Notice>}
          {sameNumber.length ? (
            <Notice tone="danger">
              <p className="font-medium">Another charity here has the same NPO or PBO number.</p>
              <ul className="mt-1 list-disc pl-5">
                {sameNumber.map((o) => (
                  <li key={o.id}><Link href={`/admin/charities/${o.id}`} className="underline"><bdi>{o.name}</bdi></Link> ({o.status.replace("_", " ")})</li>
                ))}
              </ul>
              <p className="mt-1">Find out why before approving. Approving asks you to write down why it&apos;s fine.</p>
            </Notice>
          ) : null}
          <div className="space-y-5">
            <ApproveForm
              action={approveCharity.bind(null, id)}
              hasS18a={Boolean(charity.s18a_reference)}
              hasMandate={hasMandateDoc}
              sameNumber={sameNumber.length > 0}
              version={submission?.version ?? ""}
            />
            <div className="border-t border-border pt-4">
              <ReasonForm action={rejectCharity.bind(null, id)} label="What needs fixing? The charity sees this."
                submitLabel="Send back for changes" />
            </div>
          </div>
        </Card>
      ) : null}

      {charity.status === "approved" ? (
        <Card title="Payments">
          {charity.gateway === gatewayName && charity.gateway_subaccount_ref ? (
            <p className="text-sm">Connected to the payment gateway. Account {charity.gateway_subaccount_ref}.</p>
          ) : (
            <>
              <p className="mb-3 text-sm text-muted">
                Not connected yet. Connecting registers the charity&apos;s bank account with the payment gateway so
                donations settle straight to it.
              </p>
              <SimpleForm action={connectToGateway.bind(null, id)} submitLabel="Connect to payment gateway" />
            </>
          )}
          <div className="mt-4 border-t border-border pt-4 text-sm">
            <p className="font-medium">Founding charity</p>
            {founding === null ? (
              <p className="text-muted">Not available yet: it comes with the platform fee&apos;s database change.</p>
            ) : founding ? (
              <>
                <p className="mb-3 text-muted">Yes. Givezy takes no cut of its gifts, for life.</p>
                <SimpleForm action={setFoundingCharity.bind(null, id, false)} submitLabel="Remove founding mark"
                  confirm="Remove the founding mark? Once the platform fee is on, new gifts to this charity would pay Givezy's cut." />
              </>
            ) : (
              <>
                <p className="mb-3 text-muted">No. Once the platform fee is on, Givezy takes its cut of each gift.</p>
                <SimpleForm action={setFoundingCharity.bind(null, id, true)} submitLabel="Mark as founding charity"
                  confirm="Mark this as one of the founding charities? Givezy then takes no cut of its gifts, for life." />
              </>
            )}
          </div>
        </Card>
      ) : null}

      {charity.status === "pending_review" ? (
        <Card title="What goes public on approval">
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-3">
              {publicImageUrl(charity.logo_path) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={publicImageUrl(charity.logo_path)!} alt="Logo" className="h-16 w-16 rounded-control border border-border object-cover" />
              ) : <span className="text-muted">No logo.</span>}
              {publicImageUrl(charity.cover_path) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={publicImageUrl(charity.cover_path)!} alt="Cover" className="h-16 w-28 rounded-control border border-border object-cover" />
              ) : <span className="text-muted">No cover photo.</span>}
            </div>
            <div><p className="font-medium">Public name</p><p><bdi>{charity.name_en}</bdi></p></div>
            {charity.description_en ? <div><p className="font-medium">About</p><p className="whitespace-pre-line">{charity.description_en}</p></div> : null}
            {charity.funds_use_en ? <div><p className="font-medium">How donations are used</p><p className="whitespace-pre-line">{charity.funds_use_en}</p></div> : null}
            {charity.website ? <div><p className="font-medium">Website</p><p className="break-all">{charity.website}</p></div> : null}
            <div>
              <p className="font-medium">Updates ({updates?.length ?? 0})</p>
              {updates?.length ? <ul className="mt-1 list-disc space-y-1 pl-5">{updates.map((u) => <li key={u.id} className="whitespace-pre-line">{u.body_en}</li>)}</ul> : <p className="text-muted">None.</p>}
            </div>
            <div>
              <p className="font-medium">Campaigns ({campaignRows?.length ?? 0})</p>
              {campaignRows?.length ? <ul className="mt-1 list-disc space-y-1 pl-5">{campaignRows.map((c) => <li key={c.id}>{c.title}{c.description ? `: ${c.description}` : ""}</li>)}</ul> : <p className="text-muted">None.</p>}
            </div>
          </div>
        </Card>
      ) : null}

      <Card title="Organisation"><OrganisationSummary c={charity} /></Card>
      {canCorrect ? (
        <section id="receipt-details" className="scroll-mt-4">
          <Card title="Details on s18A receipts">
            {lastCorrection && isCorrectedKey(corrected) ? (
              <div role="status" className="mb-4 space-y-2 rounded-control bg-success-soft p-3 text-sm text-success">
                <p className="font-semibold">Saved on {formatDateTime(lastCorrection.created_at)}. The details on s18A receipts were corrected:</p>
                <ul className="list-disc space-y-0.5 pl-5 [overflow-wrap:anywhere]">
                  {changesFromAudit(lastCorrection.details).map((c) => <li key={c.field}><bdi>{changeLine(c)}</bdi></li>)}
                </ul>
                <p>{issuedReceiptsLine(issued)} s18A receipts issued from now on print the corrected details.</p>
                <p className={corrected === "emailed" ? "" : "font-semibold text-warning"}>{correctedTellLine(corrected)}</p>
                <p>
                  What next: to undo a correction, correct the details again below. If a receipt already issued must show the
                  corrected details, withdraw it on the <Link href="/admin/receipts" className="underline">Receipts</Link> page: the
                  charity&apos;s receipts page then lists that donor again, and the replacement prints the corrected details.
                </p>
              </div>
            ) : null}
            <div className="mb-4 space-y-2 text-sm text-muted">
              <p>
                These print on every s18A receipt this charity issues. The charity can&apos;t change them itself once it is approved,
                so correct a mistake here, after checking it against the charity&apos;s documents.
              </p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li>{issuedReceiptsLine(issued)}</li>
                <li>Receipts issued after you save, including any on a list still waiting to be issued, print the corrected details. So does the charity&apos;s next IT3(d) file for SARS.</li>
                <li>{priv?.contact_email ? "The charity's contact is emailed what changed." : "The charity has no contact email on record, so tell them yourself."}</li>
              </ul>
            </div>
            {sameNumber.length ? (
              <Notice tone="warning">
                <p className="font-medium">Another charity here has the same NPO or PBO number:</p>
                <ul className="mt-1 list-disc pl-5">
                  {sameNumber.map((o) => (
                    <li key={o.id}><Link href={`/admin/charities/${o.id}`} className="underline"><bdi>{o.name}</bdi></Link> ({o.status.replace("_", " ")})</li>
                  ))}
                </ul>
              </Notice>
            ) : null}
            <ReceiptDetailsForm
              key={seenDetails(receiptDetails)}
              action={correctReceiptDetails.bind(null, id)}
              current={receiptDetails}
              issued={issued}
              contactEmail={Boolean(priv?.contact_email)}
            />
          </Card>
        </section>
      ) : null}
      <Card title="Contact and bank">
        <PrivateSummary p={priv} />
        {priv?.bank_account_last4 ? (
          <div className="mt-4 space-y-2 border-t border-border pt-3 text-sm">
            <p className="font-medium">
              Bank account check by the payment provider:{" "}
              <Badge tone={bankCheck.tone === "success" ? "success" : bankCheck.tone === "warning" ? "warning" : "neutral"}>{bankCheck.headline}</Badge>
            </p>
            <ul className="list-disc space-y-0.5 pl-5 text-muted">{bankCheck.points.map((p) => <li key={p}>{p}</li>)}</ul>
            <p className="text-xs text-muted">Information only. It never approves the charity or its bank details: check the bank confirmation letter as always.</p>
            <SimpleForm action={recheckBank.bind(null, id)} submitLabel="Check again" />
          </div>
        ) : null}
        <div className="mt-3">
          <SimpleForm action={revealBankAccount.bind(null, id)} submitLabel="Show full account number" />
          <p className="mt-1 text-xs text-muted">Shown once and logged in the audit trail.</p>
        </div>
        {charity.status !== "draft" && charity.status !== "rejected" ? (
          <details className="mt-4 border-t border-border pt-3">
            <summary className="cursor-pointer text-sm font-medium">Change the bank details</summary>
            <p className="my-2 text-xs text-muted">
              The charity cannot change these once it has applied. Check the new bank confirmation letter first. The charity
              comes off the payment gateway until you connect it again, and its contact is emailed.
            </p>
            <ChangeBankForm
              action={changeBankDetails.bind(null, id)}
              current={{ bank_name: priv?.bank_name ?? null, bank_account_holder: priv?.bank_account_holder ?? null, bank_branch_code: priv?.bank_branch_code ?? null }}
            />
          </details>
        ) : null}
      </Card>
      <Card title="Documents">
        <DocumentList docs={documents} hrefFor={(docId) => `/documents/${docId}`} />
        {charity.status === "approved" || charity.status === "suspended" ? (
          <details className="mt-4 border-t border-border pt-3">
            <summary className="cursor-pointer text-sm font-medium">Add a document the charity sent us</summary>
            <p className="my-2 text-xs text-muted">The charity can&apos;t add documents once it has applied. Kept with the others as the record.</p>
            <UploadForm action={adminUploadDocument.bind(null, id)} showMandateDate />
          </details>
        ) : null}
      </Card>

      {(charity.status === "approved" || charity.status === "suspended") && (!canIssue18a(charity) || noReferenceNumber) ? (
        <div id="s18a-receipts" className="scroll-mt-24">
          <Card title="s18A receipts">
            {canIssue18a(charity) ? (
              <p className="mb-3 text-sm text-warning">
                Set up, but the charity&apos;s SARS reference number is missing, so every s18A receipt would be refused. Enter the s18A reference number from the SARS letter and press Save.
              </p>
            ) : (
              <p className="mb-3 text-sm text-muted">
                Not set up yet{charity.is_s18a ? ": s18A is confirmed, the mandate isn't" : charity.mandate_signed_at ? ": the mandate is confirmed, s18A isn't" : ""}.
                When the charity sends its SARS letter and signed mandate, add them under Documents, then confirm here.
              </p>
            )}
            <ReceiptsForm
              action={setUpReceipts.bind(null, id)}
              reference={charity.s18a_reference}
              s18aDone={charity.is_s18a}
              mandateDone={Boolean(charity.mandate_signed_at)}
            />
          </Card>
        </div>
      ) : null}

      <Card title="Charity admins">
        <ul className="mb-4 space-y-3 text-sm">
          {admins.map((a) => (
            <li key={a.userId} className="space-y-2 border-b border-border pb-3 last:border-0">
              <div className="flex justify-between gap-2">
                <span className="break-all font-medium">{a.email}</span>
                <span className="text-muted">{a.role}</span>
              </div>
              {a.role === "owner" && admins.filter((m) => m.role === "owner").length < 2 ? (
                <p className="text-xs text-muted">The only owner. To remove them, first make someone else on the team the owner.</p>
              ) : (
                <SimpleForm
                  action={removeCharityAdmin.bind(null, id, a.userId)}
                  submitLabel="Remove access"
                  confirm={`Remove ${a.email}? They will no longer see this charity's donors, donations or exports.`}
                />
              )}
              {a.role !== "owner" ? (
                <SimpleForm
                  action={makeCharityOwner.bind(null, id, a.userId)}
                  submitLabel="Make owner"
                  confirm={`Make ${a.email} the owner? They will decide the bank account and the team. The current owner stays on as an admin. Only do this after checking with the charity. Both will be emailed.`}
                />
              ) : null}
              <details>
                <summary className="cursor-pointer text-muted">Lost their phone? Reset their second step</summary>
                <p className="my-2 text-xs text-muted">
                  First check it is really them: call them on a number we already have, not one they give you now. Anyone
                  who can read their email could otherwise set up a new authenticator and see donors&apos; details.
                </p>
                <p className="my-2 text-xs text-muted">
                  {contactChangedAt
                    ? `The charity's contact email or phone was last changed on ${formatDate(contactChangedAt)}.`
                    : "No change to the charity's contact email or phone is on record since 09/11/2026, when we started recording them. Earlier changes were not recorded."}
                </p>
                {contactChangedAt && changedRecently(contactChangedAt) ? (
                  <Notice tone="warning">
                    The contact details changed in the last {CONTACT_CHANGE_CAUTION_DAYS} days. Don&apos;t rely on the contact number to check a
                    reset: whoever made the change may have put it there. Use a number we had before the change, or check another way.
                  </Notice>
                ) : null}
                <ReasonForm
                  action={resetSecondStep.bind(null, id, a.userId)}
                  label="How you checked it was them (kept on record)"
                  submitLabel="Reset second step"
                  confirm={`Remove ${a.email}'s authenticator app? They'll set up a new one at their next sign-in.`}
                />
              </details>
            </li>
          ))}
        </ul>
        <AddAdminForm action={addCharityAdmin.bind(null, id)} />
      </Card>

      {charity.status === "approved" ? (
        <Card title="Suspend">
          <ReasonForm action={suspendCharity.bind(null, id)} label="Reason (kept on record)" submitLabel="Suspend charity"
            confirm="Suspend this charity? It will be hidden and unable to receive donations." />
        </Card>
      ) : null}
      {charity.status === "suspended" ? (
        <Card title="Reinstate">
          {/* Said before pressing, not after (design review 08/12/2026): Givezy lists only charities that can issue s18A
              receipts, and reinstateCharity refuses the rest. */}
          {canIssue18a(charity) ? (
            <SimpleForm action={reinstateCharity.bind(null, id)} submitLabel="Reinstate charity" confirm="Make this charity public again?" />
          ) : (
            <p className="text-sm text-navy">
              Not yet: Givezy lists only charities that can issue s18A receipts. Confirm its s18A approval and signed mandate under{" "}
              <a href="#s18a-receipts" className="text-brand underline">s18A receipts</a> first, then reinstate it here.
            </p>
          )}
        </Card>
      ) : null}
      {charity.is_s18a ? (
        <Card title="Remove s18A status">
          {/* A short question and one line per effect, and a button that names the suspension (design review 08/12/2026). */}
          <ReasonForm action={revokeS18a.bind(null, id)} label="Reason (kept on record)" submitLabel="Remove s18A"
            confirm={charity.status === "approved"
              ? "Remove s18A and suspend this charity?\nNo new s18A receipts. Gifts paid while s18A is off never get one, even if it is confirmed again.\nGivezy lists only charities with s18A, so it is hidden, takes no new gifts and its monthly donations are skipped until s18A is set up again and you reinstate it."
              : "Remove s18A status?\nNo new s18A receipts. Gifts paid while s18A is off never get one, even if it is confirmed again."}
            confirmLabel={charity.status === "approved" ? "Yes, remove and suspend" : undefined} />
        </Card>
      ) : null}

      <Card title="History">
        {history?.length ? (
          <ul className="space-y-1 text-sm">
            {history.map((h) => (
              <li key={h.id} className="flex justify-between gap-3">
                <span>{h.action.replace("charity.", "").replaceAll("_", " ")}</span>
                <span className="shrink-0 text-muted">{formatDate(h.created_at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No history yet.</p>
        )}
      </Card>
    </div>
  );
}
