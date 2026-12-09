import Link from "next/link";
import { Badge } from "@/components/badge";
import { field } from "@/components/dash";
import { LiveFilterForm } from "@/components/forms/live-filter-form";
import { initials } from "@/lib/charity/initials";
import { DONOR_SORTS, USUAL_SORT_LABEL } from "@/lib/charity/donor-sort";
import { EMPTY_VIEW, OVER_CHOICES_CENTS, filtered, overLabel, viewSummary, type DonorView } from "@/lib/charity/donor-view";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { BulkHead, BulkTick } from "./bulk";

/**
 * The Donors list's look (07/12/2026, mockup approved by Yehuda), shared by the real page and the demo: the finder
 * (search, sort, quick filters, the summary line) and the rows (laptop columns: this tax year, all time, last gift,
 * last thanked; on a phone the same facts under the name, with no sideways scrolling at 375px).
 */

export type ListBadge = { label: string; tone?: "success" | "warning" | "brand" | "neutral" };

export type ListRow = {
  id: string;
  /** The name, as a link that opens the donor (or plain text for someone imported). */
  name: React.ReactNode;
  /** For the avatar and the tick's label. */
  plainName: string;
  /** "9 donations · last 27/11/2026", or "Imported, no gifts yet". */
  line: string;
  totalCents: number | null;
  /** This tax year: a number, or null when the tax-year totals aren't known (shown as "—"). */
  taxYearCents: number | null;
  lastAt: string | null;
  /** Last personal thank-you (yyyy-mm-dd or an ISO time), null for not yet. */
  thanked: string | null;
  /** Already had a message from the charity this week (dd/mm/yyyy of the next Monday). */
  nextMessage: string | null;
  badges: ListBadge[];
  /** Tags not shown as a badge ("+2"). */
  moreTags: number;
  /** A line under the row (what is still needed for the s18A receipt). */
  note?: string;
  tickable: boolean;
};

const tints = ["bg-honey", "bg-peach", "bg-brand-soft", "bg-success-soft"];
const count = (n: number) => n.toLocaleString("en-ZA").replace(/[,  ]/g, " ");

const chip = "inline-flex min-h-10 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-semibold transition";
const chipOff = `${chip} border-outline bg-surface text-navy hover:border-brand hover:text-brand focus-visible:border-brand`;
const chipOn = `${chip} border-brand bg-brand text-white`;
const linkish = "font-semibold text-brand underline underline-offset-2 hover:text-indigo";

/** The search, sort and quick filters, and the line that says what the list shows. */
export function DonorFinder({
  action,
  view,
  hrefFor,
  taxYear,
  monthlyCount,
  missingCount,
  tags,
  segments,
  shownCount,
  tagName,
  groupLabel,
  save,
  notices,
}: {
  action: string;
  view: DonorView;
  /** The list's address for another view (page 1). */
  hrefFor: (v: DonorView) => string;
  /** Whether this tax year's totals are known (hides the tax-year sort and filter when not). */
  taxYear: boolean;
  monthlyCount: number;
  /** Null when the s18A details check failed (no count: a 0 would wrongly say nobody is missing anything). */
  missingCount: number | null;
  tags: { id: string; name: string }[];
  segments: { id: string; name: string; href: string }[];
  shownCount: number;
  tagName: string | null;
  groupLabel: string | null;
  /** "Save as a list" (a form), or null where saving isn't offered. */
  save: React.ReactNode;
  notices?: React.ReactNode;
}) {
  const v = view;
  const sum = viewSummary(shownCount, v, { tagName, groupLabel });
  const sorts = Object.entries(DONOR_SORTS).filter(([k]) => taxYear || k !== "tax_year");
  const s18aChip = v.s18a && v.s18a !== "details_missing" ? (v.s18a === "asked" ? "Asked for an s18A receipt" : "Didn't ask for an s18A receipt") : null;
  return (
    <section aria-label="Find donors" className="rounded-card border-2 border-border bg-surface p-4 sm:p-5">
      <LiveFilterForm action={action} className="flex flex-col gap-2.5 lg:flex-row lg:items-end">
        {Object.entries({ group: v.group, tag: v.tag, s18a: v.s18a, monthly: v.monthly ? "1" : null, over: v.over ? String(v.over.cents / 100) : null, overin: v.over?.period === "tax_year" ? "tax" : null }).map(([k, val]) =>
          val ? <input key={k} type="hidden" name={k} value={val} /> : null,
        )}
        <input name="q" dir="auto" defaultValue={v.q} placeholder="Search name or email" aria-label="Search by donor name or email" className={`${field} min-w-0 w-full rounded-full lg:flex-[1_1_auto]`} />
        {/* The box sits under its words and takes the row, so the chosen order reads in full at 375px (02/12/2026). */}
        <label className="flex min-w-0 basis-full flex-col gap-1 text-sm font-semibold text-navy lg:basis-auto lg:flex-[0_1_18rem]">
          <span>Sort by</span>
          <select key={v.sort ?? "usual"} name="sort" defaultValue={v.sort ?? ""} className={`${field} w-full min-w-0 rounded-full`}>
            <option value="">{USUAL_SORT_LABEL}</option>
            {sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <noscript><button className="min-h-11 rounded-control bg-brand px-4 text-sm font-semibold text-white">Search</button></noscript>
      </LiveFilterForm>

      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Show only">
        <span className="mr-0.5 text-xs font-semibold text-muted">Show only:</span>
        <Link href={hrefFor({ ...v, monthly: !v.monthly })} aria-pressed={v.monthly} className={v.monthly ? chipOn : chipOff}>
          {v.monthly ? <span aria-hidden>✓</span> : null}Gives monthly
          <span className={`rounded-full px-1.5 text-xs tabular-nums ${v.monthly ? "bg-white/20" : "bg-honey-soft"}`}>{count(monthlyCount)}</span>
          {v.monthly ? <span aria-hidden className="grid size-5 place-items-center rounded-full bg-white/20 text-xs">✕</span> : null}
        </Link>
        {v.over ? (
          <Link href={hrefFor({ ...v, over: null })} className={chipOn} aria-label={`${overLabel(v.over)}: take this filter off`}>
            <span aria-hidden>✓</span>{overLabel(v.over)}<span aria-hidden className="grid size-5 place-items-center rounded-full bg-white/20 text-xs">✕</span>
          </Link>
        ) : (
          <details className="group/over relative">
            <summary className={`${chipOff} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>Gave over… <span aria-hidden className="text-xs text-brand">▾</span></summary>
            <div className="absolute left-0 z-30 mt-2 w-[min(18rem,calc(100vw-3rem))] rounded-card border-2 border-border bg-surface p-3 shadow-[0_10px_30px_rgba(14,27,61,0.15)]">
              <p className="text-xs font-semibold text-muted">In all</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {OVER_CHOICES_CENTS.map((c) => <Link key={c} href={hrefFor({ ...v, over: { cents: c, period: "all" } })} className={chipOff}>{formatRand(c)}</Link>)}
              </div>
              {taxYear ? (
                <>
                  <p className="mt-3 text-xs font-semibold text-muted">This tax year</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {OVER_CHOICES_CENTS.map((c) => <Link key={c} href={hrefFor({ ...v, over: { cents: c, period: "tax_year" } })} className={chipOff}>{formatRand(c)}</Link>)}
                  </div>
                </>
              ) : (
                <p className="mt-3 text-xs text-muted">This tax year&apos;s totals aren&apos;t ready yet, so only all-time amounts can be chosen for now.</p>
              )}
            </div>
          </details>
        )}
        {s18aChip ? (
          <Link href={hrefFor({ ...v, s18a: null })} className={chipOn}><span aria-hidden>✓</span>{s18aChip}<span aria-hidden className="grid size-5 place-items-center rounded-full bg-white/20 text-xs">✕</span></Link>
        ) : (
          <Link href={hrefFor({ ...v, s18a: v.s18a === "details_missing" ? null : "details_missing" })} aria-pressed={v.s18a === "details_missing"} className={v.s18a === "details_missing" ? chipOn : chipOff}>
            {v.s18a === "details_missing" ? <span aria-hidden>✓</span> : <span aria-hidden className="size-2 rounded-full bg-warning" />}s18A details missing
            {missingCount !== null ? <span className={`rounded-full px-1.5 text-xs tabular-nums ${v.s18a === "details_missing" ? "bg-white/20" : "bg-honey-soft"}`}>{count(missingCount)}</span> : null}
            {v.s18a === "details_missing" ? <span aria-hidden className="grid size-5 place-items-center rounded-full bg-white/20 text-xs">✕</span> : null}
          </Link>
        )}
        {v.tag ? (
          <Link href={hrefFor({ ...v, tag: null })} className={`${chipOn} [overflow-wrap:anywhere]`} aria-label={`Tagged ${tagName ?? "a tag that was removed"}: take this filter off`}>
            <span aria-hidden>✓</span><bdi>{tagName ?? "A removed tag"}</bdi><span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-white/20 text-xs">✕</span>
          </Link>
        ) : (
          <Menu label="Tag" empty="No tags yet. Open a donor to tag them, or tick donors and press Tag.">
            {tags.map((t) => <Link key={t.id} href={hrefFor({ ...v, tag: t.id })} className={`${chipOff} [overflow-wrap:anywhere]`}><bdi>{t.name}</bdi></Link>)}
          </Menu>
        )}
        <Menu label="Saved lists" empty="No saved lists yet. Choose filters, then Save as a list.">
          {segments.map((s) => <Link key={s.id} href={s.href} className={`${chip} border-honey bg-honey-soft text-indigo hover:border-brand hover:text-brand [overflow-wrap:anywhere]`}><bdi>{s.name}</bdi></Link>)}
        </Menu>
      </div>

      {notices}

      <div className="mt-3 flex flex-wrap items-baseline gap-x-3.5 gap-y-1 border-t-2 border-border pt-3 text-sm text-muted">
        <p role="status"><strong className="text-navy">{sum.lead}</strong> {sum.rest}</p>
        {filtered(v) ? <Link href={hrefFor({ ...EMPTY_VIEW, sort: v.sort })} className={linkish}>Clear filters</Link> : null}
        {filtered(v) && save ? (
          <details className="group/save basis-full sm:basis-auto">
            <summary className={`${linkish} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>Save as a list</summary>
            <div className="mt-3 max-w-md">{save}</div>
          </details>
        ) : null}
      </div>
    </section>
  );
}

function Menu({ label, empty, children }: { label: string; empty: string; children: React.ReactNode[] }) {
  return (
    <details className="relative">
      <summary className={`${chipOff} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{label} <span aria-hidden className="text-xs text-brand">▾</span></summary>
      <div className="absolute left-0 z-30 mt-2 flex w-[min(18rem,calc(100vw-3rem))] flex-wrap gap-1.5 rounded-card border-2 border-border bg-surface p-3 shadow-[0_10px_30px_rgba(14,27,61,0.15)]">
        {children.length ? children : <p className="text-xs text-muted">{empty}</p>}
      </div>
    </details>
  );
}

const thankedText = (r: ListRow) => (r.nextMessage ? "Messaged this week" : r.thanked ? formatDate(r.thanked) : "Not yet");

/**
 * The rows, with ticks when `ticks` (a role that can act, on a live page). On a laptop, a header with the columns;
 * on a phone, "Choose all N in this view" and the total on the right.
 */
export function DonorRows({ rows, ticks, taxYear, sortedBy }: { rows: ListRow[]; ticks: boolean; taxYear: boolean; sortedBy: "tax_year" | "total" | "latest" | null }) {
  const arrow = (k: typeof sortedBy) => (sortedBy === k ? <span aria-hidden> ↓</span> : null);
  const grid = `lg:grid lg:items-center lg:gap-x-4 ${ticks ? "lg:grid-cols-[2.75rem_minmax(0,1fr)_6.5rem_6.5rem_6.5rem_9rem]" : "lg:grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_6.5rem_9rem]"}`;
  return (
    <section aria-label="Donors" className="rounded-card border-2 border-border bg-surface px-3 pb-2 pt-1 sm:px-4">
      {ticks ? (
        <div className="lg:border-b-0">
          <BulkHead right={<span className="lg:hidden">Total given, all time</span>} />
        </div>
      ) : null}
      <div aria-hidden className={`hidden border-b-2 border-border pb-2 text-xs font-semibold text-muted ${grid}`}>
        {ticks ? <span /> : null}
        <span className="pl-12">Donor</span>
        <span className={`text-right ${sortedBy === "tax_year" ? "text-brand" : ""}`}>This tax year{arrow("tax_year")}</span>
        <span className={`text-right ${sortedBy === "total" ? "text-brand" : ""}`}>All time{arrow("total")}</span>
        <span className={sortedBy === "latest" ? "text-brand" : ""}>Last gift{arrow("latest")}</span>
        <span>Last thanked</span>
      </div>
      {!ticks ? (
        <p className="flex justify-between py-2 text-xs font-semibold text-muted lg:hidden"><span>Donor</span><span>Total given, all time</span></p>
      ) : null}
      <ul className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={r.id} className={`relative -mx-1 rounded-control px-1 py-3 text-sm transition hover:bg-honey-soft focus-within:bg-honey-soft has-[:checked]:bg-honey-soft has-[:checked]:shadow-[inset_3px_0_0_var(--brand)] ${grid}`}>
            <div className="flex items-start gap-3 lg:contents">
              {ticks ? <span className="pt-1.5 lg:pt-0">{r.tickable ? <BulkTick id={r.id} name={r.plainName} /> : <span className="block size-6" />}</span> : null}
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-full text-[11px] font-bold text-navy ${tints[i % tints.length]}`}>{initials(r.plainName)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <div dir="auto" className="min-w-0">{r.name}</div>
                    <span className="shrink-0 whitespace-nowrap font-display text-lg font-extrabold tabular-nums text-indigo lg:hidden">{r.totalCents === null ? "—" : formatRand(r.totalCents)}</span>
                  </div>
                  <p className="text-xs text-muted lg:hidden">
                    {taxYear && r.taxYearCents !== null ? <><b className="font-semibold text-navy">{formatRand(r.taxYearCents)}</b> this tax year · </> : null}
                    {r.line}
                  </p>
                  <p className="hidden text-xs text-muted lg:block">{r.line}</p>
                  {r.badges.length || r.moreTags ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {r.badges.map((b, j) => <Badge key={j} tone={b.tone}><bdi dir="auto">{b.label}</bdi></Badge>)}
                      {r.moreTags ? <Badge>+{r.moreTags}</Badge> : null}
                    </div>
                  ) : null}
                  {r.nextMessage ? (
                    <p className="mt-1.5 text-xs text-muted"><b className="font-semibold text-navy">Messaged this week.</b> Next message from {r.nextMessage}</p>
                  ) : r.thanked ? (
                    <p className="mt-1.5 text-xs text-muted lg:hidden">Thanked {formatDate(r.thanked)}</p>
                  ) : null}
                  {r.note ? <p className="mt-1.5 text-xs text-navy">{r.note}</p> : null}
                </div>
              </div>
            </div>
            <span className="hidden text-right text-sm font-semibold tabular-nums text-navy lg:block">{r.totalCents === null || r.taxYearCents === null || !taxYear ? <span title="This tax year's totals aren't ready yet">—</span> : formatRand(r.taxYearCents)}</span>
            <span className="hidden text-right font-display text-lg font-extrabold tabular-nums text-indigo lg:block">{r.totalCents === null ? "—" : formatRand(r.totalCents)}</span>
            <span className="hidden text-sm tabular-nums text-muted lg:block">{r.lastAt ? formatDate(r.lastAt) : "—"}</span>
            <span className={`hidden text-sm lg:block ${r.nextMessage ? "font-semibold text-navy" : "text-muted"}`}>{r.totalCents === null ? "—" : thankedText(r)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
