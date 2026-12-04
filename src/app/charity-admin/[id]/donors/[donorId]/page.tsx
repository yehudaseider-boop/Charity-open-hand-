import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/badge";
import { Card } from "@/components/card";
import { requireViewer } from "@/lib/auth";
import { ERASED_DONOR, donationStatus, isErasedEmail, shownEmail } from "@/lib/charity/dashboard";
import { loadCampaignTitles, loadDonorPaidGifts, loadDonors } from "@/lib/charity/dashboard-queries";
import { donorGiving, type GivingLine } from "@/lib/charity/donor-giving";
import { lapsedDaysFor, listNotes, listReminders, listTags, tagsByDonor } from "@/lib/charity/donor-care";
import { CARE_DONE, sortReminders } from "@/lib/charity/donor-care-rules";
import { donorGroup, donorGroupsFor } from "@/lib/charity/insights";
import { loadCharityForManager } from "@/lib/charity/queries";
import { RECORDED_METHODS, type RecordedMethod } from "@/lib/charity/recorded-gifts";
import { formatDate, formatDateTime, isoDateInJhb } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { leftCents, partRefundNote, partRefundedCents, refundedInParts } from "@/lib/donations/what-is-left";
import { createClient } from "@/lib/supabase/server";
import { addDonorNote, addDonorReminder, addDonorTag, deleteDonorNote, deleteDonorReminder, editDonorNote, markReminder, removeDonorTag } from "../care-actions";
import { ButtonForm, NoteForm, ReminderForm, TagForm } from "../care-forms";
import { BackLink } from "@/components/back-link";
import { PageHeader, rowLink } from "@/components/dash";
import { DonorStory, DonorStoryLoading } from "./story";
import { viewerCan } from "@/lib/charity/team";
import { donorRecordErasure } from "@/lib/privacy/erase";
import { eraseDonorRecordForm } from "@/app/admin/requests/actions";
import { EraseDonorRecordForm } from "@/app/admin/requests/erase-form";

export const metadata: Metadata = { title: "Donor" };

/** One donor: their giving to this charity, their whole story with it, their gifts, and the charity's own tags, follow-ups and notes. */
export default async function DonorPage({ params, searchParams }: PageProps<"/charity-admin/[id]/donors/[donorId]">) {
  const { id, donorId } = await params;
  const sp = await searchParams;
  const viewer = await requireViewer(`/charity-admin/${id}/donors/${donorId}`);
  await loadCharityForManager(id);
  // Notes, follow-ups, tags and thanking are for the roles that look after donors (team roles, 10/11/2026).
  const canCare = await viewerCan(id, "message");
  if (!/^[0-9a-f-]{36}$/i.test(donorId)) notFound();
  const donor = (await loadDonors(id)).find((d) => d.donor_id === donorId);
  if (!donor) notFound();

  const supabase = await createClient();
  const [{ data: gifts, error }, notes, reminders, tags, byDonor, lapsedDays, paidGifts, campaignTitles, erasure] = await Promise.all([
    supabase
      .from("charity_donations")
      .select("id, status, amount_cents, refunded_cents, paid_at, created_at, recorded_method, wants_18a, campaign_id")
      .eq("charity_id", id)
      .eq("donor_id", donorId)
      .order("paid_at", { ascending: false, nullsFirst: false })
      .limit(100),
    listNotes(id, donorId),
    listReminders(id, donorId),
    listTags(id),
    tagsByDonor(id),
    lapsedDaysFor(id),
    loadDonorPaidGifts(id, donorId),
    loadCampaignTitles(id),
    // Givezy's Admin only: whether this donor can be erased from here (one a charity recorded without an email).
    // A failed check never takes the page down: the card says so instead.
    viewer.isPlatformAdmin
      ? donorRecordErasure(donorId, id).catch((e: unknown) => {
          console.error("[donor page] erase check", e instanceof Error ? e.message : e);
          return "error" as const;
        })
      : Promise.resolve(null),
  ]);
  const giving = donorGiving(paidGifts, campaignTitles);
  if (error) throw error;
  const mine = new Set(byDonor.get(donorId) ?? []);
  const myTags = tags.filter((t) => mine.has(t.id));
  const today = isoDateInJhb();
  const open = sortReminders(reminders.filter((r) => !r.done_at));
  const done = reminders.filter((r) => r.done_at).slice(-5);
  const group = donorGroupsFor(lapsedDays).find((g) => g.key === donorGroup(donor, new Date(), lapsedDays));
  const name = isErasedEmail(donor.email) ? ERASED_DONOR : donor.display_name;
  const base = `/charity-admin/${id}`;

  return (
    <div className="space-y-5">
      <PageHeader
        back={<BackLink href={`${base}/donors`}>← Donors</BackLink>}
        title={<bdi>{name}</bdi>}
        intro={
          <>
            {shownEmail(donor.email) ? <p className="break-all">{donor.email}</p> : null}
            {donor.phone ? <p>{donor.phone}</p> : null}
            {group || myTags.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {group ? <Badge tone="brand">{group.label}</Badge> : null}
                {myTags.map((t) => <Badge key={t.id}>{t.name}</Badge>)}
              </div>
            ) : null}
          </>
        }
      />
      {viewer.isPlatformAdmin && typeof sp.erased === "string" ? (
        // After Admin erased this donor (review 04/12/2026): what happened, that it can't be taken back, and what next.
        <div role="status" className="space-y-1 rounded-card bg-success-soft p-3 text-sm text-success">
          <p>
            {sp.erased === "0"
              ? "Nothing more was erased: their information had already been erased."
              : "Done. This donor's information is erased: their name, phone number and address, on their record and on each gift. Each gift's amount, date and charity stay, as tax law requires. There was no email address to tell them at, and an erasure can't be undone."}
          </p>
          <p>
            <Link href="/admin/requests" className="font-semibold underline">Back to Privacy requests</Link>
          </p>
        </div>
      ) : null}
      {typeof sp.did === "string" && CARE_DONE[sp.did] ? (
        <p role="status" className="rounded-card bg-success-soft p-3 text-sm text-success">{CARE_DONE[sp.did]}</p>
      ) : null}

      <Card title="Giving to you">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat strong label="Given in all" value={formatRand(donor.total_cents)} />
          <Stat label="Gifts" value={String(donor.donation_count)} />
          <Stat label="First gift" value={formatDate(donor.first_paid_at)} />
          <Stat label="Latest gift" value={formatDate(donor.last_paid_at)} />
          {giving.largest ? (
            <Stat className="sm:col-span-2 xl:col-span-4" label="Largest gift" value={formatRand(giving.largest.amount_cents)} note={giving.largest.paid_at ? `on ${formatDate(giving.largest.paid_at)}` : undefined} />
          ) : null}
        </dl>
        {giving.byCampaign.some((l) => l.key !== "none") ? <GivingLines title="By campaign" lines={giving.byCampaign} /> : null}
        {giving.bySource.length ? <GivingLines title="How they gave" lines={giving.bySource} /> : null}
      </Card>

      <div id="story" className="scroll-mt-4">
        <Suspense fallback={<DonorStoryLoading />}>
          <DonorStory charityId={id} donorId={donorId} erased={isErasedEmail(donor.email)} showAll={sp.story === "all"} notes={notes.map((n) => ({ created_at: n.created_at, author: n.author }))} />
        </Suspense>
      </div>

      <Card title={`Follow-ups${open.length ? ` (${open.length})` : ""}`}>
        <div className="space-y-3 text-sm">
          {open.length === 0 ? <p className="text-muted">Nothing to follow up. Add one below, for example a call to say thank you.</p> : null}
          <ul className="space-y-2">
            {open.map((r) => (
              <li key={r.id} className={`rounded-control border-2 p-3 ${r.due_on <= today ? "border-warning bg-warning-soft" : "border-border"}`}>
                <p className="font-medium">{r.what}</p>
                <p className="text-xs text-muted">{r.due_on < today ? "Was due" : r.due_on === today ? "Due today" : "Due"} {formatDate(`${r.due_on}T12:00:00+02:00`)}</p>
                {canCare ? <div className="mt-2 flex flex-wrap gap-2">
                  <ButtonForm action={markReminder.bind(null, id, donorId, r.id, true)} label="Done" pending="Marking…" />
                  <ButtonForm action={deleteDonorReminder.bind(null, id, donorId, r.id)} label="Remove" pending="Removing…" confirm="Remove this follow-up? It can't be undone." confirmLabel="Yes, remove" />
                </div> : null}
              </li>
            ))}
          </ul>
          {done.length ? (
            <details>
              <summary className="min-h-11 cursor-pointer content-center font-semibold text-brand hover:underline">Done recently ({done.length})</summary>
              <ul className="mt-2 space-y-2">
                {done.map((r) => (
                  <li key={r.id} className="rounded-control border-2 border-border p-3 text-muted">
                    <p className="line-through">{r.what}</p>
                    <p className="text-xs">Done {formatDateTime(r.done_at!)}</p>
                    {canCare ? <ButtonForm action={markReminder.bind(null, id, donorId, r.id, false)} label="Undo" pending="Putting it back…" /> : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {canCare ? <ReminderForm action={addDonorReminder.bind(null, id, donorId)} today={today} /> : null}
        </div>
      </Card>

      <Card title="Tags">
        <div className="space-y-3 text-sm">
          {myTags.length ? (
            <ul className="flex flex-wrap gap-2">
              {myTags.map((t) => (
                <li key={t.id} className="flex max-w-full items-center gap-1 rounded-full border-2 border-border bg-honey-soft py-1 pl-3 pr-1">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{t.name}</span>
                  {canCare ? <ButtonForm action={removeDonorTag.bind(null, id, donorId, t.id)} label="Take off" pending="Taking off…" /> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">No tags yet. Tags are your own labels, for finding donors later (Donors, filter by tag).</p>
          )}
          {canCare ? <TagForm action={addDonorTag.bind(null, id, donorId)} existing={tags.filter((t) => !mine.has(t.id)).map((t) => t.name)} /> : null}
        </div>
      </Card>

      <Card title={`Notes${notes.length ? ` (${notes.length})` : ""}`}>
        <div className="space-y-3 text-sm">
          {canCare ? <NoteForm action={addDonorNote.bind(null, id, donorId)} /> : null}
          <ul className="space-y-3">
            {notes.map((n) => (
              <li key={n.id} className="rounded-control border-2 border-border p-3">
                <p className="whitespace-pre-wrap break-words">{n.body}</p>
                <p className="mt-1 text-xs text-muted">
                  {n.author ? `${n.author}, ` : ""}{formatDateTime(n.created_at)}{n.edited_at ? ` (edited ${formatDateTime(n.edited_at)})` : ""}
                </p>
                {canCare ? <details className="mt-2">
                  <summary className="min-h-11 cursor-pointer content-center font-semibold text-brand hover:underline">Edit or remove</summary>
                  <div className="mt-2 space-y-2">
                    <NoteForm action={editDonorNote.bind(null, id, donorId, n.id)} defaultBody={n.body} label="Edit the note" submit="Save changes" />
                    <ButtonForm action={deleteDonorNote.bind(null, id, donorId, n.id)} label="Remove note" pending="Removing…" confirm="Remove this note? It can't be undone." confirmLabel="Yes, remove" />
                  </div>
                </details> : null}
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card lights title="Gifts">
        {(gifts ?? []).length === 0 ? (
          <p className="text-sm text-muted">No gifts to show.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {(gifts ?? []).map((g) => (
              <li key={g.id as string} className="py-0.5">
                <Link href={`${base}/donations/${g.id}`} className={rowLink}>
                  <span className="min-w-0">
                    {formatDate((g.paid_at ?? g.created_at) as string)}
                    {g.campaign_id ? <span className="text-muted"> · {campaignTitles.get(g.campaign_id as string) ?? "A campaign"}</span> : null}
                    {g.recorded_method ? <span className="text-muted"> · {RECORDED_METHODS[g.recorded_method as RecordedMethod] ?? "Recorded"}</span> : null}
                    {g.status !== "paid" ? <span className="text-muted"> · {donationStatus[g.status as keyof typeof donationStatus]?.label}</span> : partRefundedCents(g) > 0 ? <span className="text-muted"> · {refundedInParts(g) ? "Refunded in parts" : partRefundNote(g)}</span> : null}
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-navy group-hover:text-brand">{formatRand(leftCents(g))}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(gifts ?? []).length === 100 && shownEmail(donor.email) ? (
          <p className="mt-2 text-xs text-muted">
            The latest 100 gifts. <Link href={`${base}/donations?q=${encodeURIComponent(donor.email ?? "")}`} className="text-brand underline">See them all on Donations</Link>
          </p>
        ) : null}
      </Card>

      {erasure && erasure !== "not_found" ? (
        <Card title="Erase this donor (Givezy only)">
          <div className="space-y-3 text-sm">
            {erasure === "recorded" ? (
              <>
                <p className="text-muted">
                  This charity recorded their gift without an email address, so they can&apos;t be found on Privacy requests. If they
                  asked to be erased, check who is asking first. Erasing removes their name, phone number and address from their
                  record and each gift, and the charity&apos;s notes, tags and follow-ups about them. Each gift&apos;s amount, date and
                  charity stay, as tax law requires. The charity sees &quot;{ERASED_DONOR}&quot;. This can&apos;t be undone.
                </p>
                <EraseDonorRecordForm action={eraseDonorRecordForm.bind(null, id, donorId)} />
              </>
            ) : erasure === "erased" ? (
              <p className="text-muted">Their information has been erased. Nothing more to do here.</p>
            ) : erasure === "error" ? (
              <p role="alert" className="text-danger">We couldn&apos;t check whether this donor can be erased, so nothing is offered here. Refresh the page to try again.</p>
            ) : (
              <p className="text-muted">
                {erasure === "has_account"
                  ? "This donor has a sign-in account. To erase them, use their delete request on "
                  : "This donor gave with an email address. To erase them, use that address on "}
                <Link href="/admin/requests" className="font-semibold text-brand underline">Privacy requests</Link>, so every record of theirs goes.
              </p>
            )}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

/** Paid gifts summed one way (by campaign, or by how they came in), largest first. */
function GivingLines({ title, lines }: { title: string; lines: GivingLine[] }) {
  return (
    <div className="mt-4 border-t border-border pt-3 text-sm">
      <h3 className="mb-1 font-display text-base font-bold text-indigo">{title}</h3>
      <ul className="space-y-1">
        {lines.map((l) => (
          <li key={l.key} className="flex justify-between gap-3">
            <span className="min-w-0 break-words">{l.label} <span className="text-muted">({l.count} {l.count === 1 ? "gift" : "gifts"})</span></span>
            <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{formatRand(l.cents)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One figure in "Giving to you": the dashboard's figure box, kept as a term and its value for screen readers. */
function Stat({ label, value, note, strong = false, className = "" }: { label: string; value: string; note?: string; strong?: boolean; className?: string }) {
  return (
    <div className={`rounded-card border-2 p-4 ${strong ? "border-brand bg-brand text-white" : "border-border bg-surface"} ${className}`}>
      <dt className={`text-sm font-semibold ${strong ? "text-white/85" : "text-muted"}`}>{label}</dt>
      <dd className="mt-1 whitespace-nowrap font-display text-2xl font-extrabold leading-tight tabular-nums">
        {value}
        {note ? <span className="ml-2 font-sans text-sm font-normal text-muted">{note}</span> : null}
      </dd>
    </div>
  );
}
