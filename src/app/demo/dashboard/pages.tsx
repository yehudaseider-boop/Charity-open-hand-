import Link from "next/link";
import { Badge } from "@/components/badge";
import { Card } from "@/components/card";
import { ActionLink, EmptyState, MiniStat, PageHeader, Tabs, blueAction, field, rowLink, TableScroll, table } from "@/components/dash";
import { GoalRing } from "@/app/charity-admin/[id]/overview-parts";
import { chargeDayLabel, donationStatus, monthlyState, monthlyStateLabel } from "@/lib/charity/dashboard";
import { donorGroup, donorGroupsFor } from "@/lib/charity/insights";
import { progressPercent } from "@/lib/charity/campaigns";
import { initials } from "@/lib/charity/initials";
import { RECORDED_METHODS, type RecordedMethod } from "@/lib/charity/recorded-gifts";
import { GIFT_SOURCES, giftSourceLabel } from "@/lib/donations/source";
import { formatDate, taxYearFor, taxYearName, taxYearRange } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { typedDay } from "@/lib/typed-date";
import { plural } from "@/lib/text";
import { donorFacts, type DemoData, type DemoGift } from "./data";
import { DEMO_BASE as base, DEMO_CHARITY, DEMO_LAPSED_DAYS, demoGiveSlug, monthOf, saDay } from "./sample";
import { DEMO_TAGS, demoCareSeed, demoDonorIndex } from "./care";
import { DemoDonorCare } from "./donor-care";
import { DemoEmailDonors, DemoThankDonors } from "./donor-tools";
import { DemoApplication } from "./application";
import { DemoDonorList } from "./donor-list";
import { demoDonorList, demoIdsInView, demoView } from "./donors-view";
import { DonorFinder, type ListBadge, type ListRow } from "@/app/charity-admin/[id]/donors/list-parts";
import { EMPTY_VIEW, inView, viewQuery, type DonorView } from "@/lib/charity/donor-view";
import { sortDonors } from "@/lib/charity/donor-sort";
import { nextMondayLabel } from "@/lib/charity/donor-bulk";
import { weekStart } from "@/lib/charity/thank-you";
import { demoDeposits, dmyDay } from "./deposits";
import { DemoRecordGift } from "./charity-tools";
import { DemoReceiptsList } from "./receipts-list";
import { ButtonBuilder } from "@/app/charity-admin/[id]/website-button/button-builder";
import { STEPS } from "@/app/charity-admin/[id]/website-button/steps";
import { PosterView } from "@/app/charity-admin/[id]/poster/view";
import { PrintButton } from "@/app/charity-admin/[id]/poster/print-button";
import { monthLabel, recentMonths } from "@/lib/charity/thank-you";

/**
 * The demo's own versions of the dashboard pages: the same look and the same words as the real pages, drawn
 * from the demo's made-up records, read-only. Filters are plain links and a plain search form, so every
 * click leads somewhere real inside the demo.
 */

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const sum = (gs: DemoGift[]) => gs.reduce((t, g) => t + g.amountCents, 0);
const tints = ["bg-honey", "bg-peach", "bg-brand-soft", "bg-success-soft"];

function Avatar({ name, i }: { name: string; i: number }) {
  return <span aria-hidden className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-[11px] font-bold text-navy ${tints[i % tints.length]}`}>{initials(name)}</span>;
}

function campaignTitle(data: DemoData, id: string | null) {
  return id ? (data.campaigns.find((c) => c.id === id)?.title ?? "A campaign") : "General";
}

function fromLabel(g: DemoGift) {
  return g.recordedMethod ? `Recorded: ${RECORDED_METHODS[g.recordedMethod as RecordedMethod] ?? "by you"}` : giftSourceLabel(g.source);
}

// Donations --------------------------------------------------------------------------------------------------

const PERIODS = { all: "Any time", "this-month": "This month", "last-month": "Last month", "this-tax-year": "This tax year", "last-tax-year": "Last tax year", custom: "Chosen dates" } as const;
type Period = keyof typeof PERIODS;
const STATUSES = ["all", "paid", "refunded", "charged_back"] as const;

function inPeriod(data: DemoData, g: DemoGift, period: Period, from: string, to: string) {
  const day = saDay(g.paidAt);
  const ty = taxYearFor(data.now);
  switch (period) {
    case "this-month": return day.slice(0, 7) === data.months[11];
    case "last-month": return day.slice(0, 7) === data.months[10];
    case "this-tax-year": { const r = taxYearRange(ty); return day >= r.start && day <= r.end; }
    case "last-tax-year": { const r = taxYearRange(ty - 1); return day >= r.start && day <= r.end; }
    case "custom": return (!from || day >= from) && (!to || day <= to);
    default: return true;
  }
}

export function DemoDonations({ data, sp }: { data: DemoData; sp: Params }) {
  const status = (STATUSES as readonly string[]).includes(one(sp.status)) ? one(sp.status) : "all";
  const period: Period = Object.hasOwn(PERIODS, one(sp.period)) ? (one(sp.period) as Period) : "all";
  // Only a real yyyy-mm-dd day: anything else (13th month, 45th day, other words) is ignored, never shown.
  const from = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.from)) ? (typedDay(one(sp.from)) ?? "") : "";
  const to = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.to)) ? (typedDay(one(sp.to)) ?? "") : "";
  const source = one(sp.source);
  const campaign = one(sp.campaign);
  const q = one(sp.q).trim().toLowerCase().slice(0, 60);
  const page = Math.max(1, Number(one(sp.page)) || 1);

  const rows = data.gifts.filter((g) => {
    const d = data.donor(g.donorId)!;
    return (status === "all" || g.status === status)
      && inPeriod(data, g, period, from, to)
      && (!source || (source === "recorded" ? Boolean(g.recordedMethod) || g.source === "recorded" : g.source === source))
      && (!campaign || (campaign === "none" ? !g.campaignId : g.campaignId === campaign))
      && (!q || d.name.toLowerCase().includes(q) || d.email.includes(q));
  });
  const PAGE = 25;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice((Math.min(page, pages) - 1) * PAGE, Math.min(page, pages) * PAGE);
  // As on the real page: the total and its count are paid gifts only, with refunds and chargebacks said apart,
  // so the count agrees with the Overview's chart (17/11/2026: "306 donations" here against 303 there).
  const paid = rows.filter((g) => g.status === "paid");
  const paidTotal = sum(paid);
  const reversed = rows.filter((g) => g.status !== "paid");
  const keep = (over: Record<string, string>) => {
    const p = new URLSearchParams();
    const all: Record<string, string> = { status, period, from, to, source, campaign, q: one(sp.q), ...over };
    for (const [k, v] of Object.entries(all)) if (v && !(k === "status" && v === "all") && !(k === "period" && v === "all")) p.set(k, v);
    const s = p.toString();
    return `${base}/donations${s ? `?${s}` : ""}`;
  };
  const range = period === "custom" ? `${from ? formatDate(`${from}T12:00:00+02:00`) : "the start"} to ${to ? formatDate(`${to}T12:00:00+02:00`) : "today"}` : PERIODS[period].toLowerCase();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Donations"
        intro="Every gift that went through, newest first. Record a gift or import a file for EFT, cash and other gifts that didn't come through Givezy."
        actions={<>
          <ActionLink href={`${base}/donations/deposits`}>Deposits</ActionLink>
          <ActionLink href={`${base}/donations/import`}>Import from a file</ActionLink>
          <ActionLink href={`${base}/donations/record`} primary>Record a gift</ActionLink>
        </>}
      />
      <Card>
        <form action={`${base}/donations`} method="get" className="flex flex-wrap gap-2">
          <label htmlFor="demo-q" className="sr-only">Search name or email</label>
          <input id="demo-q" name="q" defaultValue={one(sp.q)} placeholder="Search name or email" className={`${field} min-w-0 flex-1 basis-56`} />
          <label htmlFor="demo-period" className="sr-only">Period</label>
          <select id="demo-period" name="period" defaultValue={period} className={field}>
            {Object.entries(PERIODS).filter(([k]) => k !== "custom" || period === "custom").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <label htmlFor="demo-source" className="sr-only">Came from</label>
          <select id="demo-source" name="source" defaultValue={source} className={field}>
            <option value="">From anywhere</option>
            {Object.entries(GIFT_SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <label htmlFor="demo-campaign" className="sr-only">Campaign</label>
          <select id="demo-campaign" name="campaign" defaultValue={campaign} className={field}>
            <option value="">Every campaign</option>
            <option value="none">No campaign</option>
            {data.campaigns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
          {status !== "all" ? <input type="hidden" name="status" value={status} /> : null}
          {/* A month picked from the chart or report stays picked while other filters change. */}
          {period === "custom" && from ? <input type="hidden" name="from" value={from} /> : null}
          {period === "custom" && to ? <input type="hidden" name="to" value={to} /> : null}
          <button className={blueAction}>Search</button>
        </form>
      </Card>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs label="Show donations" items={STATUSES.map((s) => ({ href: keep({ status: s, page: "" }), label: s === "all" ? "All" : donationStatus[s].label, active: status === s }))} />
        <p className="text-sm text-muted">
          <span className="font-display text-2xl font-extrabold text-indigo">{formatRand(paidTotal)}</span> received, {range}
          {source ? `, from ${source === "recorded" ? "gifts you recorded" : giftSourceLabel(source)}` : ""}
          {campaign ? `, ${campaign === "none" ? "no campaign" : campaignTitle(data, campaign)}` : ""} · {plural(paid.length, "paid donation")}
          {reversed.length ? <span className="block sm:text-right">Not counted: {formatRand(sum(reversed))} refunded or charged back ({reversed.length}).</span> : null}
        </p>
      </div>
      {shown.length === 0 ? (
        <EmptyState title="No matches" action={<ActionLink href={`${base}/donations`}>Show every donation</ActionLink>}>No donations match these filters. Try a wider period or clear the search.</EmptyState>
      ) : (
        <Card lights>
          {/* On a phone, one row per gift with the amount always in view, as the real Donations page does (17/11/2026). */}
          <ul className="divide-y divide-border sm:hidden">
            {shown.map((g, i) => {
              const d = data.donor(g.donorId)!;
              const st = donationStatus[g.status];
              return (
                <li key={g.id}>
                  <Link href={`${base}/donations/${g.id}`} className="group -mx-2 flex items-center gap-3 rounded-control px-2 py-2.5 text-sm transition hover:bg-honey-soft focus-visible:bg-honey-soft">
                    <Avatar name={d.name} i={i} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate font-semibold text-indigo group-hover:text-brand group-hover:underline"><bdi>{d.name}</bdi></span>
                        <span className="shrink-0 font-semibold tabular-nums">{formatRand(g.amountCents)}</span>
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                        <span className="tabular-nums">{formatDate(g.paidAt)}</span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                        {g.wants18a ? <span className="rounded-md bg-success-soft px-1.5 py-0.5 text-[11px] font-semibold text-success">s18A</span> : null}
                        <span className="min-w-0 truncate">{campaignTitle(data, g.campaignId)}{g.recurringId ? ", monthly" : ""}</span>
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="hidden sm:block">
          <TableScroll label="Donations table">
            <table className={`${table.table} min-w-[40rem]`}>
              <thead><tr className={table.headRow}><th className={table.th}>Status</th><th className={table.th}>Donor</th><th className={table.th}>For</th><th className={table.th}>From</th><th className={table.th}>Date</th><th className={`${table.th} text-right`}>Amount</th></tr></thead>
              <tbody>
                {shown.map((g, i) => {
                  const d = data.donor(g.donorId)!;
                  const st = donationStatus[g.status];
                  return (
                    <tr key={g.id} className={`${table.row} relative`}>
                      <td className={`${table.td} whitespace-nowrap`}><Badge tone={st.tone}>{st.label}</Badge></td>
                      <td className={table.td}>
                        <Link href={`${base}/donations/${g.id}`} className="flex min-w-0 items-center gap-2.5 font-semibold text-indigo after:absolute after:inset-0 group-hover:text-brand group-hover:underline">
                          <Avatar name={d.name} i={i} /><span className="truncate"><bdi>{d.name}</bdi></span>
                        </Link>
                      </td>
                      <td className={`${table.td} max-w-[11rem] truncate`}>{campaignTitle(data, g.campaignId)}{g.recurringId ? <span className="block text-xs text-muted">Monthly donation</span> : null}</td>
                      <td className={table.td}>{fromLabel(g)}</td>
                      <td className={`${table.td} whitespace-nowrap tabular-nums`}>{formatDate(g.paidAt)}</td>
                      <td className={`${table.num} whitespace-nowrap`}>{formatRand(g.amountCents)}{g.wants18a ? <span className="ml-1.5 rounded-md bg-success-soft px-1.5 py-0.5 text-[11px] font-semibold text-success">s18A</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
          </div>
        </Card>
      )}
      {pages > 1 ? (
        <nav aria-label="Pages" className="flex items-center justify-between gap-3 text-sm">
          {page > 1 ? <ActionLink href={keep({ page: String(page - 1) })}>Previous</ActionLink> : <span />}
          <span className="text-muted">Page {Math.min(page, pages)} of {pages}</span>
          {page < pages ? <ActionLink href={keep({ page: String(page + 1) })}>Next</ActionLink> : <span />}
        </nav>
      ) : null}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b border-border py-2.5 text-sm last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-semibold [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function DemoDonation({ data, id }: { data: DemoData; id: string }) {
  const g = data.gifts.find((x) => x.id === id);
  if (!g) return <DemoMissing what="donation" back={`${base}/donations`} backLabel="Donations" />;
  const d = data.donor(g.donorId)!;
  const st = donationStatus[g.status];
  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link href={`${base}/donations`} className="font-semibold text-muted hover:text-brand">← Donations</Link>}
        title={formatRand(g.amountCents)}
        intro={<span className="inline-flex flex-wrap items-center gap-2"><Badge tone={st.tone}>{st.label}</Badge>from <bdi>{d.name}</bdi> on {formatDate(g.paidAt)}</span>}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Donation">
          <dl>
            <Detail label="Amount">{formatRand(g.amountCents)}</Detail>
            <Detail label="Date">{formatDate(g.paidAt)}</Detail>
            <Detail label="Status">{st.label}</Detail>
            <Detail label="For">{campaignTitle(data, g.campaignId)}</Detail>
            <Detail label="Kind">{g.recurringId ? "Monthly donation" : "Once-off"}</Detail>
            <Detail label="Came from">{fromLabel(g)}</Detail>
            <Detail label="s18A receipt">{g.wants18a ? "Asked for one" : "Not asked for"}</Detail>
            <Detail label="Reference">GZ-{g.id.replace("demo-g", "").padStart(6, "0")}</Detail>
          </dl>
        </Card>
        <Card lights title="Donor">
          <Link href={`${base}/donors/${d.id}`} className={rowLink}>
            <span className="flex min-w-0 items-center gap-3"><Avatar name={d.name} i={0} /><span className="min-w-0"><span className="block truncate font-semibold text-indigo group-hover:text-brand"><bdi>{d.name}</bdi></span><span className="block truncate text-xs text-muted">{d.email}</span></span></span>
            <span className="shrink-0 text-sm font-semibold text-brand">Open <span aria-hidden>→</span></span>
          </Link>
        </Card>
      </div>
    </div>
  );
}

// Donors -----------------------------------------------------------------------------------------------------

export function DemoDonors({ data, sp }: { data: DemoData; sp: Params }) {
  // The real page's list (07/12/2026, mockup approved by Yehuda): sort, quick filters, ticks and the blue bar.
  const groups = donorGroupsFor(DEMO_LAPSED_DAYS);
  const list = demoDonorList(data);
  const view = demoView(sp);
  const viewNoSort = viewQuery(view, { sort: false });
  const hrefFor = (v: DonorView, p = 1) => {
    const qs = new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(viewQuery(v))), ...(p > 1 ? { page: String(p) } : {}) }).toString();
    return `${base}/donors${qs ? `?${qs}` : ""}`;
  };
  // The usual order is the database's (most given first); the demo's own records are sorted the same way here.
  const matching = sortDonors(
    [...list.facts]
      .sort((a, b) => b.total_cents - a.total_cents)
      .filter((f) => inView(f, view, list.ctx))
      .map((f) => ({ id: f.donor_id, name: f.display_name, totalCents: f.total_cents, taxYearCents: f.tax_year_cents, count: f.donation_count, firstAt: f.first_paid_at, lastAt: f.last_paid_at, f })),
    view.sort,
  );
  const PAGE = 25;
  const pages = Math.max(1, Math.ceil(matching.length / PAGE));
  const page = Math.min(pages, Math.max(1, Number(one(sp.page)) || 1));
  const shown = matching.slice((page - 1) * PAGE, page * PAGE);
  const nextMonday = nextMondayLabel(weekStart(data.now));
  const rows: ListRow[] = shown.map(({ f }) => {
    const badges: ListBadge[] = [];
    const m = list.monthly.get(f.donor_id);
    if (m === "active") badges.push({ label: "Gives monthly", tone: "success" });
    if (m === "paused") badges.push({ label: "Monthly paused" });
    if (donorGroup(f, data.now, DEMO_LAPSED_DAYS) === "new") badges.push({ label: "New", tone: "brand" });
    if (list.missing.has(f.donor_id)) badges.push({ label: "s18A details missing", tone: "warning" });
    return {
      id: f.donor_id,
      plainName: f.display_name,
      name: <Link href={`${base}/donors/${f.donor_id}`} className="relative z-10 font-semibold text-[0.9375rem] text-indigo [overflow-wrap:anywhere] hover:text-brand hover:underline"><bdi>{f.display_name}</bdi></Link>,
      line: `${plural(f.donation_count, "donation")} · last ${formatDate(f.last_paid_at)}`,
      totalCents: f.total_cents,
      taxYearCents: f.tax_year_cents,
      lastAt: f.last_paid_at,
      thanked: list.thanked.get(f.donor_id) ?? null,
      nextMessage: list.thisWeek.has(f.donor_id) ? nextMonday : null,
      badges,
      moreTags: 0,
      tickable: true,
    };
  });
  const sortedBy = view.sort === "tax_year" ? "tax_year" : view.sort === "latest" ? "latest" : view.sort === null || view.sort === "total" ? "total" : null;
  const ctx = list.ctx;
  return (
    <div className="space-y-5">
      <PageHeader title="Donors" intro="Everyone who has given to you. Tick donors to thank, tag or email them together. Open a donor for their gifts, notes and follow-ups." actions={
        // The real page's downloads and import, with made-up donors (review 04/12/2026: the demo had none).
        <>
          <ActionLink download href={`${base}/export/donors`}>Download donors (CSV)</ActionLink>
          <ActionLink download href={`${base}/export/donors?format=xlsx`}>Excel</ActionLink>
          <ActionLink download href={`${base}/export/donors?format=salesforce`}>For Salesforce</ActionLink>
          <ActionLink href={`${base}/donors/import`}>Import donors (CSV)</ActionLink>
        </>
      } />
      <Tabs
        label="Donor groups"
        items={[{ key: null, label: "All" }, ...groups].map((g) => ({ href: hrefFor({ ...view, group: g.key }), label: g.label, active: view.group === g.key, count: list.facts.filter((f) => inView(f, { ...view, group: g.key }, ctx)).length }))}
      />
      <DonorFinder
        action={`${base}/donors`}
        view={view}
        hrefFor={(v) => hrefFor(v)}
        taxYear
        monthlyCount={list.facts.filter((f) => inView(f, { ...view, monthly: true }, ctx)).length}
        missingCount={list.facts.filter((f) => inView(f, { ...view, s18a: "details_missing" }, ctx)).length}
        tags={DEMO_TAGS.map((t) => ({ id: t, name: t }))}
        segments={[{ id: "demo-big", name: "Big monthly givers", href: hrefFor({ ...view, monthly: true, over: { cents: 100_000, period: "all" }, q: "", group: null, tag: null, s18a: null }) }]}
        shownCount={matching.length}
        tagName={view.tag}
        groupLabel={view.group ? (groups.find((g) => g.key === view.group)?.label ?? null) : null}
        save={<p className="rounded-2xl bg-honey-soft p-3 text-xs text-navy">In the real dashboard you name the list here and it appears under Saved lists. The demo doesn&apos;t keep lists.</p>}
        notices={view.group ? <p className="mt-2 text-xs text-muted">{groups.find((g) => g.key === view.group)?.hint}.</p> : null}
      />
      {shown.length === 0 ? (
        <EmptyState title="No matches" action={<ActionLink href={hrefFor({ ...EMPTY_VIEW, sort: view.sort })}>Clear filters</ActionLink>}>No donors match. Try another search, or take a filter off.</EmptyState>
      ) : (
        <DemoDonorList
          rows={rows}
          seedTags={Object.fromEntries(shown.map(({ f }) => [f.donor_id, list.tagsOf(f.donor_id)]))}
          inView={matching.map(({ f }) => ({ id: f.donor_id, name: f.display_name, thisWeek: list.thisWeek.has(f.donor_id) }))}
          view={viewNoSort}
          total={matching.length}
          taxYear
          sortedBy={sortedBy}
          tagNames={DEMO_TAGS}
          today={list.today}
          nextMonday={nextMonday}
        />
      )}
      <div className="flex flex-col items-center gap-2 text-sm">
        {pages > 1 ? (
          <div className="flex w-full items-center justify-between gap-2">
            {page > 1 ? <Link href={hrefFor(view, page - 1)} className="font-semibold text-brand underline">← Previous</Link> : <span />}
            <span className="text-muted">Page {page} of {pages}</span>
            {page < pages ? <Link href={hrefFor(view, page + 1)} className="font-semibold text-brand underline">Next →</Link> : <span />}
          </div>
        ) : matching.length ? <p className="text-muted">{plural(matching.length, "donor")}, all on this page</p> : null}
        <p className="w-full text-xs text-muted">Givezy sends each donor at most one message a week from your charity. Emails go from Givezy, so you never handle donors&apos; addresses.</p>
      </div>
    </div>
  );
}

export function DemoDonor({ data, id }: { data: DemoData; id: string }) {
  const d = data.donor(id);
  const gifts = data.gifts.filter((g) => g.donorId === id);
  if (!d || gifts.length === 0) return <DemoMissing what="donor" back={`${base}/donors`} backLabel="Donors" />;
  const paid = gifts.filter((g) => g.status === "paid");
  const largest = [...paid].sort((a, b) => b.amountCents - a.amountCents)[0];
  const monthly = data.monthly.find((m) => m.email === d.email);
  const today = saDay(data.now.toISOString());
  const index = demoDonorIndex(id);
  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link href={`${base}/donors`} className="font-semibold text-muted hover:text-brand">← Donors</Link>}
        title={d.name}
        intro={<span className="inline-flex flex-wrap items-center gap-2">{d.email}{monthly ? <Badge tone={monthly.status === "active" ? "success" : "neutral"}>{monthlyStateLabel[monthlyState(monthly)].label}</Badge> : null}{d.wants18a ? <Badge tone="brand">Asks for s18A receipts</Badge> : null}</span>}
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MiniStat strong label="Given in all" value={formatRand(sum(paid))} note={plural(paid.length, "donation")} />
        <MiniStat label="First gift" value={formatDate(paid[paid.length - 1]?.paidAt ?? gifts[0].paidAt)} />
        <MiniStat label="Latest gift" value={formatDate(paid[0]?.paidAt ?? gifts[0].paidAt)} />
        <MiniStat label="Largest gift" value={largest ? formatRand(largest.amountCents) : "None"} note={largest ? formatDate(largest.paidAt) : undefined} />
      </div>
      <DemoDonorCare donorId={id} donorIndex={index} today={today} tagSuggestions={DEMO_TAGS} />
      <Card lights title="Gifts">
        <ul className="divide-y divide-border">
          {gifts.map((g) => {
            const st = donationStatus[g.status];
            return (
              <li key={g.id}>
                <Link href={`${base}/donations/${g.id}`} className={rowLink}>
                  <span className="min-w-0">
                    <span className="block font-semibold tabular-nums group-hover:text-brand">{formatDate(g.paidAt)}</span>
                    <span className="block truncate text-xs text-muted">{campaignTitle(data, g.campaignId)}{g.recurringId ? " · Monthly donation" : ""} · {fromLabel(g)}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">{g.status !== "paid" ? <Badge tone={st.tone}>{st.label}</Badge> : null}<span className="font-semibold tabular-nums">{formatRand(g.amountCents)}</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

// Monthly donations ------------------------------------------------------------------------------------------

export function DemoMonthly({ data, sp }: { data: DemoData; sp: Params }) {
  const show = ["running", "declined", "paused", "ended"].includes(one(sp.show)) ? one(sp.show) : "running";
  const of = (s: string) =>
    data.monthly.filter((m) =>
      s === "running" ? m.status === "active" : s === "declined" ? m.status === "active" && m.retrying : s === "paused" ? m.status === "paused" : m.status === "cancelled" || m.status === "failed",
    );
  const running = of("running");
  const rows = of(show);
  const donorId = (email: string | null) => data.donors.find((d) => d.email === email)?.id;
  return (
    <div className="space-y-5">
      <PageHeader title="Monthly donations" intro="Donors who give every month. A declined card is tried again automatically, and the donor is asked to update it." />
      <div className="grid gap-3 sm:grid-cols-2">
        <MiniStat strong label="Running" value={formatRand(running.reduce((t, m) => t + m.amount_cents, 0))} note={`a month, from ${plural(running.length, "monthly donor")}`} />
        <MiniStat label="Collected so far" value={formatRand(data.monthly.reduce((t, m) => t + m.paid_cents, 0))} note={plural(data.monthly.reduce((t, m) => t + m.paid_count, 0), "monthly payment")} />
      </div>
      <Tabs label="Show" items={[["running", "Running"], ["declined", "Declined, trying again"], ["paused", "Paused"], ["ended", "Ended"]].map(([k, l]) => ({ href: `${base}/monthly?show=${k}`, label: l, active: show === k, count: of(k).length }))} />
      {rows.length === 0 ? (
        <EmptyState title="None here">No monthly donations in this list.</EmptyState>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {rows.map((m, i) => {
              const state = monthlyStateLabel[monthlyState(m)];
              const id = donorId(m.email);
              return (
                <li key={m.recurring_id}>
                  <Link href={id ? `${base}/donors/${id}` : `${base}/donors`} className={rowLink}>
                    <span className="flex min-w-0 items-center gap-3">
                      <Avatar name={m.display_name ?? "Donor"} i={i} />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-indigo group-hover:text-brand group-hover:underline">{m.display_name}</span>
                        <span className="block text-xs text-muted">
                          Since {formatDate(m.started_at)} · {plural(m.paid_count, "payment")}
                          {m.status === "active" && chargeDayLabel(m.charge_day) ? ` · on ${chargeDayLabel(m.charge_day)}` : ""}
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="font-display text-lg font-bold tabular-nums">{formatRand(m.amount_cents)}</span>
                      <Badge tone={state.tone}>{state.label}</Badge>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}

// Campaigns --------------------------------------------------------------------------------------------------

export function DemoCampaigns({ data }: { data: DemoData }) {
  return (
    <div className="space-y-5">
      <PageHeader title="Campaigns" intro="Raise for something specific with a goal. Donors see how close you are." actions={<ActionLink href={`${base}/campaigns#start`} primary>Start a campaign</ActionLink>} />
      <Card lights title="Running now">
        <ul className="space-y-4">
          {data.campaigns.map((c) => (
            <GoalRing
              key={c.id}
              percent={progressPercent(c.raisedCents, c.targetCents)}
              title={c.title}
              line={`${formatRand(c.raisedCents)} of ${formatRand(c.targetCents)} · ${plural(c.giftCount, "gift")} · ends ${formatDate(c.endsAt)}`}
              href={`${base}/donations?campaign=${c.id}&status=paid`}
            />
          ))}
        </ul>
      </Card>
      <p id="start" className="text-sm text-muted">In the real dashboard you start a campaign here with a title, a goal in Rand and an end date. The demo doesn&apos;t save anything.</p>
    </div>
  );
}

// s18A receipts ----------------------------------------------------------------------------------------------

export function DemoReceipts({ data }: { data: DemoData }) {
  const ty = taxYearFor(data.now);
  const { start, end } = taxYearRange(ty);
  const asked = data.gifts.filter((g) => g.status === "paid" && g.wants18a && saDay(g.paidAt) >= start && saDay(g.paidAt) <= end);
  const byDonor = new Map<string, DemoGift[]>();
  for (const g of asked) byDonor.set(g.donorId, [...(byDonor.get(g.donorId) ?? []), g]);
  const rows = [...byDonor.entries()].map(([id, gs]) => ({ d: data.donor(id)!, gs, total: sum(gs) })).sort((a, b) => b.total - a.total);
  return (
    <div className="space-y-5">
      <PageHeader title="s18A receipts" intro={`For the ${taxYearName(ty)} tax year. Receipts are issued after the tax year ends on ${formatDate(`${end}T12:00:00+02:00`)}, once you have checked and approved the yearly list.`} />
      <div className="grid gap-3 sm:grid-cols-2">
        <MiniStat strong label="Asked for an s18A receipt" value={formatRand(sum(asked))} note={plural(asked.length, "donation")} />
        <MiniStat label="Donors to receive one" value={String(rows.length)} note="One receipt each for the tax year" />
      </div>
      <DemoReceiptsList
        taxYearName={taxYearName(ty)}
        endsOn={formatDate(`${end}T12:00:00+02:00`)}
        rows={rows.map((r) => ({ id: r.d.id, name: r.d.name, initials: initials(r.d.name), totalCents: r.total, gifts: [...r.gs].sort((a, b) => a.paidAt.localeCompare(b.paidAt)).map((g) => ({ date: formatDate(g.paidAt), cents: g.amountCents })) }))}
      />
    </div>
  );
}

// Annual report ----------------------------------------------------------------------------------------------

export function DemoReport({ data, sp }: { data: DemoData; sp: Params }) {
  const current = taxYearFor(data.now);
  const years = [current, current - 1];
  const ty = years.includes(Number(one(sp.year))) ? Number(one(sp.year)) : current;
  const { start, end } = taxYearRange(ty);
  const paid = data.gifts.filter((g) => g.status === "paid" && saDay(g.paidAt) >= start && saDay(g.paidAt) <= end);
  const months = [...new Set(paid.map((g) => monthOf(g.paidAt)))].sort();
  return (
    <div className="space-y-5">
      <PageHeader
        title="Annual report"
        intro={`What came in during the ${taxYearName(ty)} tax year (${formatDate(`${start}T12:00:00+02:00`)} to ${formatDate(`${end}T12:00:00+02:00`)}).`}
        // As on the real page: save it as a PDF from the print window, or download the figures (review 04/12/2026).
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <PrintButton label="Save as PDF" />
            <ActionLink download href={`${base}/export/report?year=${ty}`}>Download the figures (CSV)</ActionLink>
          </div>
        }
      />
      <Tabs label="Tax year" items={years.map((y) => ({ href: `${base}/report?year=${y}`, label: taxYearName(y), active: y === ty }))} />
      {paid.length === 0 ? (
        <EmptyState title="Nothing in this tax year">No paid donations fall in this tax year in the demo.</EmptyState>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <MiniStat strong label="Received" value={formatRand(sum(paid))} note={plural(paid.length, "donation")} />
            <MiniStat label="Donors" value={String(new Set(paid.map((g) => g.donorId)).size)} />
            <MiniStat label="Monthly donations" value={formatRand(sum(paid.filter((g) => g.recurringId)))} />
          </div>
          <Card title="Month by month">
            <TableScroll label="Donations by month table">
              <table className={table.table}>
                <thead><tr className={table.headRow}><th className={table.th}>Month</th><th className={table.th}>Donations</th><th className={`${table.th} text-right`}>Received</th></tr></thead>
                <tbody>
                  {months.map((m) => {
                    const gs = paid.filter((g) => monthOf(g.paidAt) === m);
                    const last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
                    return (
                      <tr key={m} className={`${table.row} relative`}>
                        <td className={table.td}><Link href={`${base}/donations?status=paid&period=custom&from=${m}-01&to=${m}-${String(last).padStart(2, "0")}`} className="font-semibold text-brand underline-offset-4 after:absolute after:inset-0 hover:underline">{m.slice(5, 7)}/{m.slice(0, 4)}</Link></td>
                        <td className={`${table.td} tabular-nums`}>{gs.length}</td>
                        <td className={table.num}>{formatRand(sum(gs))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          </Card>
        </>
      )}
    </div>
  );
}

// An address the demo doesn't know -------------------------------------------------------------------------------

// Every page in the demo's menu works (09/11/2026; keeping donors, journeys and activity too since 04/12/2026). Any
// other address lands here and says so plainly, without promising a description it doesn't have.
export function DemoAbout({ path }: { path: string }) {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Not in the demo"
        back={path.startsWith("donations/")
          ? <Link href={`${base}/donations`} className="font-semibold text-muted hover:text-brand">← Donations</Link>
          : <Link href={base} className="font-semibold text-muted hover:text-brand">← Overview</Link>}
      />
      <EmptyState
        title="This page isn't part of the demonstration"
        action={<div className="flex flex-wrap justify-center gap-2"><ActionLink href={base}>Back to the Overview</ActionLink><ActionLink href={`${base}/donations`}>See donations</ActionLink></div>}
      >
        It may have been an old link. Every page in the menu works in the demo.
      </EmptyState>
    </div>
  );
}

export function DemoMissing({ what, back, backLabel }: { what: string; back: string; backLabel: string }) {
  return (
    <div className="space-y-5">
      <PageHeader title={`No such ${what}`} back={<Link href={back} className="font-semibold text-muted hover:text-brand">← {backLabel}</Link>} />
      <EmptyState title={`No such ${what} in the demo`} action={<ActionLink href={back}>Back to {backLabel}</ActionLink>}>It may have been an old link. Everything in the demo is made up.</EmptyState>
    </div>
  );
}

// Thank donors and Email donors: worked out from the made-up records, then the real forms run in the browser ------

/** Everyone who gave in a month (yyyy-mm-01), counted once: who a thank-you for that month would reach. */
function giversIn(data: DemoData, month: string): Set<string> {
  const ym = month.slice(0, 7);
  return new Set(data.gifts.filter((g) => g.status === "paid" && monthOf(g.paidAt) === ym).map((g) => g.donorId));
}

export function DemoThankDonorsPage({ data }: { data: DemoData }) {
  const months = recentMonths(data.now).map((m) => ({ month: m, label: monthLabel(m), count: giversIn(data, m).size }));
  return <DemoThankDonors months={months} sampleName={data.donors[0]?.first ?? "Naledi"} charityName={DEMO_CHARITY.name_en} sampleDate={data.now.toISOString()} />;
}

export function DemoEmailDonorsPage({ data, sp = {} }: { data: DemoData; sp?: Params }) {
  const today = saDay(data.now.toISOString());
  const facts = donorFacts(data);
  // A few donors in the demo have asked not to get emails, so the "left out" line shows as it does for real.
  const stoppedOf = (ids: string[]) => ids.filter((id) => demoDonorIndex(id) % 23 === 5).length;
  const audience = (value: string, label: string, ids: string[]) => ({ value, label, count: ids.length - stoppedOf(ids), stopped: stoppedOf(ids) });
  const groups = donorGroupsFor(DEMO_LAPSED_DAYS);
  const tagged = (t: string) => facts.filter((f) => demoCareSeed(demoDonorIndex(f.donor_id), today).tags.includes(t)).map((f) => f.donor_id);
  const audiences = [
    audience("all", "All your donors", facts.map((f) => f.donor_id)),
    ...groups.map((g) => audience(`group:${g.key}`, g.label, facts.filter((f) => donorGroup(f, data.now, DEMO_LAPSED_DAYS) === g.key).map((f) => f.donor_id))),
    ...DEMO_TAGS.map((t) => audience(`tag:${t}`, `Tagged "${t}"`, tagged(t))),
    ...data.campaigns.map((c) => audience(`campaign:${c.id}`, c.title, [...new Set(data.gifts.filter((g) => g.status === "paid" && g.campaignId === c.id).map((g) => g.donorId))])),
  ];
  // Donors chosen on the Donors list (07/12/2026): ticked ones by id, or everyone in a view.
  const to = one(sp.to);
  const known = new Set(facts.map((f) => f.donor_id));
  const chosen = to.startsWith("chosen:") ? to.slice(7).split(",").filter((x) => known.has(x)).slice(0, 25) : to.startsWith("view:") ? demoIdsInView(data, to.slice(5)) : [];
  if (chosen.length) audiences.push(audience(to, `${plural(chosen.length, "donor")} you chose on your Donors list`, chosen));
  return (
    <DemoEmailDonors
      initial={chosen.length ? to : "all"}
      audiences={audiences}
      groups={[
        ...(chosen.length ? [{ group: "Chosen on your Donors list", values: [to] }] : []),
        { group: "Everyone", values: ["all"] },
        { group: "Donor groups", values: groups.map((g) => `group:${g.key}`) },
        { group: "Tags", values: DEMO_TAGS.map((t) => `tag:${t}`) },
        { group: "People who gave to a campaign", values: data.campaigns.map((c) => `campaign:${c.id}`) },
      ]}
    />
  );
}

// Website button, QR poster, Deposits and Application: the real pages' own parts, with made-up details -----------

export function DemoWebsiteButtonPage({ data, site }: { data: DemoData; site: string }) {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Website button"
        intro={<>Put a &quot;Give with Givezy&quot; button on your own website. Donors who press it land on your Givezy page and see only your charity, with no other charities to wander off to. Gifts made this way show as &quot;Website button&quot; on your Donations page.</>}
      />
      <Card title="Make your button">
        <ButtonBuilder site={site} slug="sample-charity" charityName={DEMO_CHARITY.name_en} campaigns={data.campaigns.map((c) => ({ id: c.id, title: c.title }))} previewHref={base} />
      </Card>
      <Card title="2. Add it to your website">
        <p className="mb-4 text-sm text-muted">Find the one your website is built with. It takes about five minutes, and you can take the button off again the same way.</p>
        <div className="space-y-2">
          {STEPS.map((s) => (
            <details key={s.name} className="group rounded-control border-2 border-border bg-surface transition hover:border-brand/60 focus-within:border-brand/60 open:border-brand/60">
              <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-control px-4 font-semibold text-navy transition hover:bg-honey-soft hover:text-brand focus-visible:bg-honey-soft focus-visible:text-brand">
                {s.name}
                <span aria-hidden className="text-muted transition-transform group-open:rotate-180">⌄</span>
              </summary>
              <ol className="list-decimal space-y-1.5 px-4 pb-4 pl-9 text-[15px]">{s.steps.map((step) => <li key={step}>{step}</li>)}</ol>
            </details>
          ))}
        </div>
        <p className="mt-4 text-sm text-muted">In the demo the code points to {DEMO_CHARITY.name_en}, which isn&apos;t a real page. Your own button opens your Givezy page.</p>
      </Card>
    </div>
  );
}

export function DemoPosterPage({ sp, site }: { sp: Params; site: string }) {
  return <PosterView name={DEMO_CHARITY.name_en} slug={DEMO_CHARITY.slug} issues18a sp={sp} backHref={base} demo={{ pageSlug: demoGiveSlug(site), href: `${site.replace(/\/+$/, "")}${base}` }} />;
}

const FEE_NOTE = "The card fee comes off each gift before the deposit. In this demo it shows as \"to be confirmed\": Givezy never makes up a fee.";

export function DemoDeposits({ data }: { data: DemoData }) {
  const deposits = demoDeposits(data);
  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link href={`${base}/donations`} className="font-semibold text-muted hover:text-brand">← Donations</Link>}
        title="Deposits"
        intro="The payment provider pays your gifts into your bank account in one deposit a day, with its fees taken off. Each deposit here shows the gifts it is made of, each fee, and what reached your bank, so it matches your bank statement line for line. s18A receipts are for the gift, not what reached the bank, less any part of it that was refunded."
        actions={<ActionLink href={`${base}/donations/deposits/csv`} download>Download all (CSV)</ActionLink>}
      />
      <Card>
        <p className="text-sm text-muted">{FEE_NOTE} Not in deposits: gifts you recorded yourself (EFT, cash), which never pass through the payment provider.</p>
      </Card>
      <Card lights>
        <ul className="divide-y divide-border">
          {deposits.map((d) => (
            <li key={d.id} className="py-1 first:pt-0 last:pb-0">
              <Link href={`${base}/donations/deposits/${d.id}`} className={`${rowLink} items-start text-sm`}>
                <span className="min-w-0">
                  <span className="block font-semibold text-indigo group-hover:text-brand group-hover:underline">{formatDate(`${d.paidOutOn}T12:00:00+02:00`)}</span>
                  <span className="block text-muted">{plural(d.gifts.length, "gift")}, {formatRand(d.giftCents)}, less the card fee</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-display text-lg font-bold tabular-nums text-indigo">{formatRand(d.giftCents)}</span>
                  <span className="block text-xs text-muted">in gifts</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export function DemoDeposit({ data, id }: { data: DemoData; id: string }) {
  const d = demoDeposits(data).find((x) => x.id === id);
  if (!d) return <DemoMissing what="deposit" back={`${base}/donations/deposits`} backLabel="Deposits" />;
  return (
    <div className="space-y-5">
      <PageHeader back={<Link href={`${base}/donations/deposits`} className="font-semibold text-muted hover:text-brand">← Deposits</Link>} title={`Deposit of ${formatDate(`${d.paidOutOn}T12:00:00+02:00`)}`} />
      <div className="grid gap-3 sm:grid-cols-3">
        <MiniStat strong label="Gifts" value={formatRand(d.giftCents)} note={plural(d.gifts.length, "gift")} />
        <MiniStat label="Card fees" value="To be confirmed" />
        <MiniStat label="To your bank" value="Gifts less fees" />
      </div>
      <Card title="What it is made of">
        <ul className="divide-y divide-border text-sm">
          {d.gifts.map((g) => (
            <li key={g.id}>
              <Link href={`${base}/donations/${g.id}`} className={rowLink}>
                <span className="min-w-0">
                  <span className="block font-semibold text-navy group-hover:text-brand">{data.donor(g.donorId)?.name ?? "A donor"}</span>
                  <span className="block text-xs text-muted">{campaignTitle(data, g.campaignId)}{g.recurringId ? " · Monthly donation" : ""}</span>
                </span>
                <span className="font-semibold tabular-nums">{formatRand(g.amountCents)}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-3 border-t border-border pt-3 text-xs text-muted">{FEE_NOTE}</p>
      </Card>
    </div>
  );
}


export function DemoApplicationPage({ data }: { data: DemoData }) {
  const start = data.months[0];
  return <DemoApplication approvedOn={dmyDay(`${start}-12`)} uploadedOn={`${start}-05`} />;
}

export function DemoRecordGiftPage({ data }: { data: DemoData }) {
  return <DemoRecordGift today={data.today} campaigns={data.campaigns.map((c) => ({ value: c.id, label: c.title }))} />;
}
