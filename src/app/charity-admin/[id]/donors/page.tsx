import type { Metadata } from "next";
import Link from "next/link";
import { NoMatch } from "@/components/no-match";
import { DonePanel, formKey } from "@/components/done-panel";
import { lastThanked } from "@/lib/charity/thank-you-send";
import { messagedThisWeek } from "@/lib/charity/weekly-limit";
import { weekStart } from "@/lib/charity/thank-you";
import { DonorPeekLink } from "./donor-peek";
import { requireViewer } from "@/lib/auth";
import { timed } from "@/lib/timing";
import { ERASED_DONOR, isErasedEmail, shownEmail } from "@/lib/charity/dashboard";
import { loadDonorsWithTaxYear } from "@/lib/charity/dashboard-queries";
import { loadMonthlyStatusByDonor } from "@/lib/charity/monthly-status";
import { loadCharityForManager } from "@/lib/charity/queries";
import { formatDate } from "@/lib/dates";
import { ownSiteHosts } from "@/lib/request-origin";
import { plural } from "@/lib/text";
import { donorGroup, donorGroupsFor } from "@/lib/charity/insights";
import { Card } from "@/components/card";
import { ActionLink, EmptyState, PageHeader, Tabs, secondaryAction } from "@/components/dash";
import { lapsedDaysFor, listSegments, listTags, tagsByDonor } from "@/lib/charity/donor-care";
import { deleteCharityTag, deleteDonorList, saveDonorList, saveLapsedPeriod } from "./care-actions";
import { ButtonForm, LapsedForm, SaveListForm } from "./care-forms";
import { CARE_DONE } from "@/lib/charity/donor-care-rules";
import { loadContacts, type ContactRow } from "@/lib/charity/contacts-store";
import { contactName } from "@/lib/charity/contacts";
import { sortDonors } from "@/lib/charity/donor-sort";
import type { DonorRow } from "@/lib/charity/dashboard-queries";
import { MAX_REMINDERS, missingList } from "@/lib/charity/s18a-reminder";
import { loadS18aMissing } from "@/lib/charity/s18a-reminder-send";
import type { MissingDetail } from "@/lib/donations/s18a-details";
import { isOwner, viewerCan, viewerRole } from "@/lib/charity/team";
import { hiddenPages } from "@/lib/charity/permissions";
import { remindS18aDetails } from "./reminder-actions";
import { EMPTY_VIEW, filtered, inView, parseView, segmentFromView, showsImported, viewFromSegment, viewQuery, type DonorView } from "@/lib/charity/donor-view";
import { nextMondayLabel } from "@/lib/charity/donor-bulk";
import { journeysV2 } from "@/lib/charity/journey-write";
import { WINBACK_PRESS_CAP } from "@/lib/charity/journey";
import { BulkBar, BulkProvider } from "./bulk";
import { checkChosen, tagChosen, thankChosen } from "./bulk-actions";
import { DonorFinder, DonorRows, type ListBadge, type ListRow } from "./list-parts";

/** One line of the list: a donor who gave, or someone the charity imported who hasn't given through Givezy. */
type Line =
  | { kind: "donor"; id: string; name: string; totalCents: number; taxYearCents: number | null; count: number; firstAt: string | null; lastAt: string | null; d: DonorRow }
  | { kind: "contact"; id: string; name: string; totalCents: number; taxYearCents: number | null; count: number; firstAt: string | null; lastAt: string | null; c: ContactRow };

export const metadata: Metadata = { title: "Donors" };
// Thank-yous and reminders to add s18A details are sent from this page and can take a while.
export const maxDuration = 60;

const PAGE = 25;

export default async function DonorsPage({ params, searchParams }: PageProps<"/charity-admin/[id]/donors">) {
  const { id } = await params;
  await timed("donors", "requireViewer", requireViewer(`/charity-admin/${id}/donors`));
  const { charity, priv } = await timed("donors", "loadCharityForManager", loadCharityForManager(id));
  const t = <T,>(read: string, work: PromiseLike<T>) => timed("donors", read, work);
  const sp = await searchParams;
  const now = new Date();

  const [canDownload, role, canMessage, canWinbackRole, winbackOn, owner, list, givesMonthly, tags, byDonor, segments, lapsedDays, contacts, missingRead] = await t("all reads", Promise.all([
    t("viewerCan export", viewerCan(id, "export")),
    t("viewerRole", viewerRole(id)),
    t("viewerCan message", viewerCan(id, "message")),
    // Win-back adding: owner and admins (Yehuda, 07/12/2026).
    t("viewerCan winback", viewerCan(id, "winback")),
    t("journeysV2", journeysV2().catch(() => false)),
    t("isOwner", isOwner(id)),
    // Access checked above (loadCharityForManager). This tax year's totals only once migration 20261207000001 is in.
    t("loadDonorsWithTaxYear", loadDonorsWithTaxYear(id, now)),
    t("loadMonthlyStatusByDonor", loadMonthlyStatusByDonor(id)),
    t("listTags", listTags(id)),
    t("tagsByDonor", tagsByDonor(id)),
    t("listSegments", listSegments(id)),
    t("lapsedDaysFor", lapsedDaysFor(id)),
    t("loadContacts", loadContacts(id)),
    // Read with the service role now that loadCharityForManager has checked access. Only what is missing comes back, never a number.
    t("loadS18aMissing", loadS18aMissing(id)).catch((e: unknown) => {
      console.error("[donors] s18A details check failed", e instanceof Error ? e.message : e);
      return null;
    }),
  ]));
  const { rows: all, taxYear } = list;
  // The s18A receipts page, for the line under the s18A filter: linked only for roles that see that page (24/11/2026).
  const seesReceipts = !hiddenPages(role).includes("/receipts");
  const missing: ReadonlyMap<string, MissingDetail[]> = missingRead ?? new Map();
  const donorGroups = donorGroupsFor(lapsedDays);
  const tagName = new Map(tags.map((x) => [x.id, x.name]));
  const { view, dropped } = parseView(sp, { taxYear });
  const asked = Math.max(1, Math.min(10_000, Number(typeof sp.page === "string" ? sp.page : 1) || 1));

  const base = `/charity-admin/${id}/donors`;
  const hrefFor = (v: DonorView, p = 1) => {
    const qs = new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(viewQuery(v))), ...(p > 1 ? { page: String(p) } : {}) }).toString();
    return qs ? `${base}?${qs}` : base;
  };

  const ctx = { now, lapsedDays, tagsOf: (d: string) => byDonor.get(d) ?? [], monthlyOf: (d: string) => givesMonthly.get(d), missing };
  const matching = all.filter((d) => inView(d, view, ctx));
  const donorLines: Line[] = matching.map((d) => ({
    kind: "donor", id: d.donor_id, name: isErasedEmail(d.email) ? ERASED_DONOR : d.display_name, totalCents: d.total_cents,
    taxYearCents: taxYear ? (d.tax_year_cents ?? 0) : null, count: d.donation_count, firstAt: d.first_paid_at, lastAt: d.last_paid_at, d,
  }));
  // Imported donors have no gifts, no giving group and no s18A request: they show only with a search or a tag.
  const needle = view.q.toLowerCase();
  const contactLines: Line[] = showsImported(view)
    ? contacts
        .filter((c) => (!view.tag || c.tag_ids.includes(view.tag)) && (!needle || contactName(c).toLowerCase().includes(needle) || (c.email ?? "").toLowerCase().includes(needle)))
        .map((c) => ({ kind: "contact", id: c.id, name: contactName(c), totalCents: 0, taxYearCents: null, count: 0, firstAt: null, lastAt: null, c }))
    : [];
  const lines = sortDonors([...donorLines, ...contactLines], view.sort);
  const pages = Math.max(1, Math.ceil(lines.length / PAGE));
  // A page past the end (an old link, a typed number) shows the last page, never "No donors yet".
  const page = Math.min(asked, pages);
  const shown = lines.slice((page - 1) * PAGE, page * PAGE);
  const here = hrefFor(view, page);
  const key = formKey(sp);
  const gaveEmails = new Set(all.flatMap((d) => (d.email ? [d.email.trim().toLowerCase()] : [])));

  // Counts for the chips, within everything else chosen (as the s18A tabs were).
  const monthlyCount = all.filter((d) => inView(d, { ...view, monthly: true }, ctx)).length;
  const missingCount = missingRead === null ? null : all.filter((d) => inView(d, { ...view, s18a: "details_missing" }, ctx)).length;

  // Acting on ticked donors: Thank, Tag and Email need "message", win-back owner or admin, and only on a live page.
  // Finance and viewers get no bar and no ticks.
  const live = charity.status === "approved";
  const canWinback = canWinbackRole && winbackOn;
  const ticks = live && (canMessage || canWinback);
  const remindable = view.s18a === "details_missing" && missingRead !== null && owner && live;

  const shownDonors = shown.flatMap((l) => (l.kind === "donor" ? [l.d] : []));
  const emailed = shownDonors.flatMap((d) => (shownEmail(d.email) ? [{ donorId: d.donor_id, email: d.email! }] : []));
  // "Last thanked" is personal thank-yous only; "Messaged this week" is any message from the charity this week.
  const [thanked, thisWeek] = await Promise.all([
    t("lastThanked", lastThanked(id, shownDonors.map((d) => d.donor_id))).catch((e: unknown) => {
      console.error("[donors] last thanked not read", e instanceof Error ? e.message : e);
      return null;
    }),
    t("messagedThisWeek", messagedThisWeek(id, emailed)).catch((e: unknown) => {
      console.error("[donors] weekly check failed", e instanceof Error ? e.message : e);
      return new Set<string>();
    }),
  ]);
  const nextMonday = nextMondayLabel(weekStart(now));

  const rows: ListRow[] = shown.map((l) => {
    if (l.kind === "contact") {
      const c = l.c;
      const badges: ListBadge[] = [{ label: "Imported, no gifts yet" }];
      if (c.email && gaveEmails.has(c.email.trim().toLowerCase())) badges.push({ label: "Has now given", tone: "success" });
      const ctags = c.tag_ids.flatMap((x) => (tagName.has(x) ? [tagName.get(x)!] : []));
      if (ctags[0]) badges.push({ label: ctags[0] });
      return {
        id: `contact-${c.id}`, plainName: l.name, name: <p className="font-semibold text-indigo [overflow-wrap:anywhere]">{l.name}</p>,
        line: c.email ?? c.phone ?? "Givezy never emails people you imported", totalCents: null, taxYearCents: null, lastAt: null, thanked: null, nextMessage: null,
        badges, moreTags: Math.max(0, ctags.length - 1), tickable: false,
      };
    }
    const d = l.d;
    const badges: ListBadge[] = [];
    const m = givesMonthly.get(d.donor_id);
    if (m === "active") badges.push({ label: "Gives monthly", tone: "success" });
    if (m === "paused") badges.push({ label: "Monthly paused" });
    if (donorGroup(d, now, lapsedDays) === "new") badges.push({ label: "New", tone: "brand" });
    if (missing.has(d.donor_id)) badges.push({ label: "s18A details missing", tone: "warning" });
    const dtags = (byDonor.get(d.donor_id) ?? []).flatMap((x) => (tagName.has(x) ? [tagName.get(x)!] : []));
    if (dtags[0]) badges.push({ label: dtags[0] });
    return {
      id: d.donor_id, plainName: l.name,
      name: <DonorPeekLink quiet charityId={id} donorId={d.donor_id} href={`${base}/${d.donor_id}`}>{l.name}</DonorPeekLink>,
      line: `${plural(d.donation_count, "donation")} · last ${formatDate(d.last_paid_at)}`,
      totalCents: d.total_cents, taxYearCents: l.taxYearCents, lastAt: d.last_paid_at,
      thanked: thanked?.get(d.donor_id) ?? null, nextMessage: thisWeek.has(d.donor_id) ? nextMonday : null,
      badges, moreTags: Math.max(0, dtags.length - 1),
      note: view.s18a === "details_missing" && missing.has(d.donor_id) ? `Still needed for the s18A receipt: ${missingList(missing.get(d.donor_id)!)}.` : undefined,
      tickable: true,
    };
  });
  const sortedBy = view.sort === "tax_year" ? "tax_year" : view.sort === "latest" ? "latest" : view.sort === null || view.sort === "total" ? "total" : null;

  const viewNoSort = viewQuery(view, { sort: false });
  const remindIds = remindable ? matching.map((d) => d.donor_id) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Donors"
        intro={ticks ? "Everyone who has given to you. Tick donors to thank, tag or email them together. Open a donor for their gifts, notes and follow-ups." : "Everyone who has given to you. Open a donor for their gifts, notes and follow-ups. Anonymous donors are anonymous on public pages only."}
        actions={
          <>
            {canDownload ? <ActionLink download href={`/charity-admin/${id}/export/donors`}>Download donors (CSV)</ActionLink> : null}
            {canDownload ? <ActionLink download href={`/charity-admin/${id}/export/donors?format=xlsx`}>Excel</ActionLink> : null}
            {canDownload ? <ActionLink download href={`/charity-admin/${id}/export/donors?format=salesforce`}>For Salesforce</ActionLink> : null}
            <ActionLink href={`/charity-admin/${id}/donors/import`}>Import donors (CSV)</ActionLink>
          </>
        }
      />
      <DonePanel charity={charity} sp={sp} here={here} />
      {typeof sp.did === "string" && CARE_DONE[sp.did] ? (
        <p role="status" className="rounded-card bg-success-soft p-3 text-sm text-success">{CARE_DONE[sp.did]}</p>
      ) : null}

      <Tabs
        label="Donor groups"
        items={[{ key: null, label: "All" }, ...donorGroups].map((g) => ({
          href: hrefFor({ ...view, group: g.key }),
          label: g.label,
          active: view.group === g.key,
          count: all.filter((d) => inView(d, { ...view, group: g.key }, ctx)).length,
        }))}
      />

      <DonorFinder
        action={base}
        view={view}
        hrefFor={(v) => hrefFor(v)}
        taxYear={taxYear}
        monthlyCount={monthlyCount}
        missingCount={missingCount}
        tags={tags}
        segments={segments.map((s) => ({ id: s.id, name: s.name, href: hrefFor(viewFromSegment(s.filters, view.sort)) }))}
        shownCount={lines.length}
        tagName={view.tag ? (tagName.get(view.tag) ?? null) : null}
        groupLabel={view.group ? (donorGroups.find((g) => g.key === view.group)?.label ?? null) : null}
        save={canMessage ? <SaveListForm key={`save-${viewNoSort}-${key}`} action={saveDonorList.bind(null, id, segmentFromView(view))} /> : null}
        notices={
          <>
            {dropped === "tax_year" ? (
              <p role="status" className="mt-3 rounded-2xl bg-warning-soft p-3 text-sm text-warning">This tax year&apos;s totals aren&apos;t ready yet, so that filter or order was left out and the list shows everyone it would otherwise. Nothing was changed. Try again later.</p>
            ) : null}
            {view.group ? <p className="mt-2 text-xs text-muted">{donorGroups.find((g) => g.key === view.group)?.hint}.</p> : null}
            {view.s18a === "details_missing" || view.s18a === "asked" ? (
              <p className="mt-2 text-xs text-muted">
                s18A receipts aren&apos;t issued donor by donor: your charity issues them for the whole tax year at once, from the{" "}
                {seesReceipts ? <Link href={`/charity-admin/${id}/receipts`} className="font-semibold text-brand underline underline-offset-2">s18A receipts page</Link> : "s18A receipts page"}
                .{view.s18a === "details_missing" ? " A donor with details missing can't get one until their details are in." : ""}
              </p>
            ) : null}
            {missingRead === null ? (
              <p role="status" className="mt-3 rounded-2xl bg-warning-soft p-3 text-sm text-warning">We couldn&apos;t check which donors have s18A details missing just now. Nothing was changed. Refresh the page to try again.</p>
            ) : null}
            {thanked === null ? (
              <p role="status" className="mt-3 rounded-2xl bg-warning-soft p-3 text-sm text-warning">We couldn&apos;t read when donors were last thanked just now, so that column says &quot;Not yet&quot; for everyone. Nothing was changed. Refresh the page to try again.</p>
            ) : null}
          </>
        }
      />

      {view.s18a === "details_missing" && missingRead !== null && matching.length && !remindable ? (
        <p className="rounded-card bg-honey-soft p-3 text-sm text-navy">{!owner ? "Only your charity's owner can send reminders to add s18A details." : "You can send reminders to add s18A details once your page is live."}</p>
      ) : null}
      {live && !ticks && shown.length ? (
        <p className="text-xs text-muted">Your role can see donors but not thank, tag or email them. Ask your charity&apos;s owner if you need to.</p>
      ) : null}
      {contacts.length && showsImported(view) && contactLines.length ? <p className="text-xs text-muted">Donors you imported are marked &quot;Imported, no gifts yet&quot;. Givezy never emails them, and they can&apos;t be ticked.</p> : null}

      {shown.length === 0 ? (
        view.s18a === "details_missing" && missingRead !== null && !filtered({ ...view, s18a: null }) ? (
          <EmptyState title="No details missing">
            Every donor who asked for an s18A receipt has added what SARS needs, so there is nobody to remind.
          </EmptyState>
        ) : filtered(view) ? (
          <Card><p className="text-sm text-muted"><NoMatch what="donors" clearHref={hrefFor({ ...EMPTY_VIEW, sort: view.sort })} /></p></Card>
        ) : (
          <EmptyState title="No donors yet" action={<ActionLink href={`${base}/import`}>Import donors (CSV)</ActionLink>}>
            People appear here once their first donation is paid. You can also import the donor list you already keep.
          </EmptyState>
        )
      ) : ticks ? (
        <BulkProvider key={`${viewNoSort}|${page}|${key}`} total={matching.length} view={viewNoSort}>
          <BulkBar
            charityName={charity.name_en}
            replyTo={priv?.contact_email ?? null}
            tagNames={tags.map((x) => x.name)}
            ownHosts={ownSiteHosts()}
            actions={{
              ...(canMessage
                ? {
                    check: { thank: checkChosen.bind(null, id, "thank"), email: checkChosen.bind(null, id, "email") },
                    thank: thankChosen.bind(null, id, here),
                    tag: tagChosen.bind(null, id, here),
                    emailBase: `/charity-admin/${id}/email-donors?to=`,
                  }
                : {}),
              ...(remindable ? { remind: { action: remindS18aDetails.bind(null, id, here), allIds: remindIds, max: MAX_REMINDERS } } : {}),
            }}
            winback={canWinback ? { base: `/charity-admin/${id}/journey/winback?list=donors`, max: WINBACK_PRESS_CAP } : undefined}
          />
          <DonorRows rows={rows} ticks taxYear={taxYear} sortedBy={sortedBy} />
        </BulkProvider>
      ) : (
        <DonorRows rows={rows} ticks={false} taxYear={taxYear} sortedBy={sortedBy} />
      )}

      <div className="flex flex-col items-center gap-2 text-sm">
        {pages > 1 ? (
          <div className="flex w-full items-center justify-between gap-2">
            {page > 1 ? <Link href={hrefFor(view, page - 1)} className={secondaryAction}>← Previous</Link> : <span />}
            <span className="text-muted">Page {page} of {pages}</span>
            {page < pages ? <Link href={hrefFor(view, page + 1)} className={secondaryAction}>Next →</Link> : <span />}
          </div>
        ) : lines.length ? (
          <p className="text-muted">{plural(lines.length, "donor")}, all on this page</p>
        ) : null}
        <p className="w-full text-xs text-muted">Givezy sends each donor at most one message a week from your charity. Emails go from Givezy, so you never handle donors&apos; addresses.</p>
      </div>

      <details className="group/settings rounded-card border-2 border-border bg-surface text-sm">
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-card px-5 py-3 font-semibold text-navy transition hover:text-brand focus-visible:text-brand sm:px-6">
          Settings: lapsed donors, tags and saved lists
          <span aria-hidden className="text-brand transition group-open/settings:rotate-180">▾</span>
        </summary>
        <div className="space-y-5 border-t-2 border-border px-5 py-4 sm:px-6">
          <LapsedForm action={saveLapsedPeriod.bind(null, id)} days={lapsedDays} />
          {tags.length ? (
            <div className="space-y-2">
              <h2 className="font-display text-lg font-bold text-indigo">Your tags</h2>
              <ul className="divide-y divide-border">
                {tags.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]" dir="auto">{x.name}</span>
                    <ButtonForm action={deleteCharityTag.bind(null, id, x.id)} label="Delete tag" pending="Deleting…" confirm={`Delete the tag "${x.name}"? It comes off every donor. The donors themselves are not changed.`} confirmLabel="Yes, delete it" />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {segments.length ? (
            <div className="space-y-2">
              <h2 className="font-display text-lg font-bold text-indigo">Your saved lists</h2>
              <ul className="divide-y divide-border">
                {segments.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{s.name}</span>
                    <ButtonForm action={deleteDonorList.bind(null, id, s.id)} label="Remove list" pending="Removing…" />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}
