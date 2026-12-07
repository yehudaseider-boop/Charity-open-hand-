import Link from "next/link";
import { Card } from "@/components/card";
import { blueAction, MiniStat, PageHeader, Tabs } from "@/components/dash";
import { WINBACK_PRESS_CAP, WINBACK_SCREEN_CAP } from "@/lib/charity/journey";
import { winbackFromList, winbackListNote, winbackViewNote } from "@/lib/charity/donor-view";
import {
  keepingDetails,
  keepingListKey,
  keepingListRows,
  keepingLists,
  keepingSummary,
  keepingWindow,
  keepingYearKey,
  keepingYears,
  retentionSentence,
  type KeepingList,
  type KeepingYearKey,
} from "@/lib/charity/keeping-donors";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { plural } from "@/lib/text";
import type { DemoData } from "./data";
import { DemoJourney, DemoWinbackAdd, type DemoJourneyKey } from "./journeys";
import { demoKeepingRows, demoWinbackIds } from "./keeping";
import { demoWinbackFromView } from "./donors-view";
import { DEMO_BASE as base, DEMO_LAPSED_DAYS } from "./sample";

/**
 * Keeping donors, donor journeys, win-back and activity in the public demo (review 04/12/2026: they said "Not in the
 * demo"). Server parts here, the editing parts in journeys.tsx. Made-up donors; what a visitor changes stays in their browser.
 */

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const DAY = 86_400_000;

/** When the demo's welcome journey was switched on (yyyy-mm-dd): six weeks ago, so a few new donors are part way. */
export function demoJourneyOnSince(data: DemoData): string {
  return new Date(new Date(`${data.today}T12:00:00+02:00`).getTime() - 42 * DAY).toISOString().slice(0, 10);
}

/** The donors whose first paid gift came in the last eight weeks, newest first: who the welcome journey has met. */
export function demoNewcomers(data: DemoData): { id: string; name: string; firstGift: string }[] {
  const first = new Map<string, string>();
  for (const g of data.gifts) {
    if (g.status !== "paid") continue;
    const had = first.get(g.donorId);
    if (!had || g.paidAt < had) first.set(g.donorId, g.paidAt);
  }
  const since = data.now.getTime() - 56 * DAY;
  return [...first.entries()]
    .filter(([, at]) => new Date(at).getTime() >= since)
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map(([id, at]) => ({ id, name: data.donor(id)?.name ?? "A donor", firstGift: at }));
}

export function DemoKeeping({ data, sp }: { data: DemoData; sp: Sp }) {
  const w = keepingWindow(keepingYearKey(one(sp.year)), data.now);
  const list = keepingListKey(one(sp.list));
  const href = (o: { year?: KeepingYearKey; list?: KeepingList }) => {
    const y = o.year ?? w.key;
    const l = o.list ?? list;
    const qs = new URLSearchParams({ ...(y !== "this" ? { year: y } : {}), ...(l !== "lybunt" ? { list: l } : {}) }).toString();
    return qs ? `${base}/keeping?${qs}` : `${base}/keeping`;
  };
  const rows = demoKeepingRows(data, w);
  const summary = keepingSummary(rows);
  const listed = keepingListRows(rows, list);
  const shown = listed.slice(0, 50);
  const soFar = w.running ? " so far" : "";
  const meta = keepingLists.find((l) => l.key === list)!;
  const canWinBack = list === "lybunt" || list === "sybunt";
  return (
    <div className="space-y-5">
      <PageHeader
        title="Keeping donors"
        intro={<>How many of last tax year&apos;s donors gave again in {w.words}, and who to get in touch with. Only donations that went through count; refunds don&apos;t. The demo&apos;s made-up records go back about a year.</>}
      />
      <Tabs label="Tax year" items={keepingYears.map((y) => ({ href: href({ year: y.key, list }), label: y.label, active: w.key === y.key }))} />
      <section aria-labelledby="retention" className="space-y-2 rounded-card border-2 border-border bg-surface p-4 sm:p-5">
        <h2 id="retention" className="font-display text-lg font-bold text-indigo">Gave again</h2>
        <p className="text-sm text-navy">{retentionSentence(summary, w)}</p>
        {summary.counts.lybunt > 0 ? (
          <p className="text-sm text-muted">The {plural(summary.counts.lybunt, "donor")} who haven&apos;t given again{soFar} gave {formatRand(summary.lybuntLastYearCents)} last tax year.</p>
        ) : null}
      </section>
      <ul className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
        {keepingLists.map((l) => (
          <li key={l.key}>
            <MiniStat strong={l.key === list} href={href({ list: l.key })} label={l.label} value={summary.counts[l.key]} note={l.key === list ? "Showing below" : "Show this list"} />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-indigo">{meta.label}{w.running ? " (so far)" : ""}</h2>
        {listed.length > 0 && canWinBack ? <Link href={`${base}/email-donors`} className={blueAction}>Email these donors</Link> : null}
      </div>
      {listed.length === 0 ? (
        <p className="rounded-card border-2 border-border bg-surface p-4 text-sm text-muted">{meta.empty}</p>
      ) : (
        <>
          {listed.length > shown.length ? <p className="text-sm text-muted">Showing the first {shown.length} of {plural(listed.length, "donor")}.</p> : null}
          {canWinBack ? (
            <p className="text-sm text-muted">
              Tick donors below to add them to your win-back journey, or{" "}
              <Link href={`${base}/journey/winback?list=${list}${w.key === "last" ? "&year=last" : ""}&all=1`} className="font-semibold text-brand underline">add everyone on this list</Link>{" "}
              (up to {WINBACK_PRESS_CAP} at a time). You&apos;ll see who joins before anything happens.
            </p>
          ) : null}
          <form method="get" action={`${base}/journey/winback`} className="space-y-2">
            <input type="hidden" name="list" value={list} />
            {w.key === "last" ? <input type="hidden" name="year" value="last" /> : null}
            <ul className="space-y-2">
              {shown.map((r) => {
                const d = keepingDetails(r);
                return (
                  <li key={r.donor_id} className="rounded-card border-2 border-border bg-surface p-4 text-sm sm:p-5">
                    <div className="flex items-start justify-between gap-3">
                      {canWinBack && d.donorId ? <input type="checkbox" name="d" value={d.donorId} aria-label={`Choose ${d.name} for the win-back journey`} className="mt-1 size-5 shrink-0 accent-brand" /> : null}
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-indigo" dir="auto"><bdi>{d.name}</bdi></p>
                        {d.email ? <p className="break-all text-muted">{d.email}</p> : null}
                      </div>
                      <p className="shrink-0 text-right font-display text-lg font-extrabold tabular-nums text-indigo">
                        {formatRand(list === "sybunt" ? r.earlier_cents : r.last_cents)}
                        <span className="block font-sans text-xs font-normal text-muted">{list === "sybunt" ? "in earlier years" : `in ${w.lastName}`}</span>
                      </p>
                    </div>
                    <ul className="mt-2 space-y-0.5 text-muted">
                      {list === "more" || list === "less" ? <li>{formatRand(r.this_cents)} in {w.thisName}{soFar}</li> : null}
                      {d.lastPaidAt ? <li>Last donation on {formatDate(d.lastPaidAt)}</li> : null}
                    </ul>
                    {d.donorId ? (
                      <p className="mt-3">
                        <Link href={`${base}/donors/${d.donorId}`} className="font-semibold text-brand underline-offset-2 hover:underline focus-visible:underline">
                          Open this donor&apos;s page<span className="sr-only">: <span dir="auto"><bdi>{d.name}</bdi></span></span> →
                        </Link>
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {canWinBack ? <button className="inline-flex min-h-11 items-center rounded-control border-2 border-outline px-4 text-sm font-semibold text-brand">Add ticked donors to win-back journey</button> : null}
          </form>
        </>
      )}
      <p className="text-xs text-muted">From the donor&apos;s page you can say thank you, add a note or set a follow-up. Givezy sends a donor at most one message a week from you.</p>
    </div>
  );
}

export function DemoJourneyPage({ data, sp }: { data: DemoData; sp: Sp }) {
  const raw = one(sp.j) ?? "general";
  const campaigns = data.campaigns.map((c) => ({ id: c.id, title: c.title }));
  const which: DemoJourneyKey =
    raw === "winback" ? "winback" : raw.startsWith("campaign:") && campaigns.some((c) => `campaign:${c.id}` === raw) ? (raw as DemoJourneyKey) : "general";
  return (
    <div className="space-y-5">
      <PageHeader
        title="Donor journeys"
        intro="Short emails in your own words that go to donors on their own: a welcome after a first gift, a thank-you for a campaign, a hello to donors who haven't given in a while. Givezy sends a donor at most one message a week from you."
      />
      <DemoJourney which={which} campaigns={campaigns} newcomers={demoNewcomers(data)} onSince={demoJourneyOnSince(data)} nowIso={data.now.toISOString()} />
    </div>
  );
}

export function DemoWinbackPage({ data, sp }: { data: DemoData; sp: Sp }) {
  const w = keepingWindow(keepingYearKey(one(sp.year)), data.now);
  const list = keepingListKey(one(sp.list));
  // Since 07/12/2026 also the donors ticked on the Donors list (list=donors, with the view they were ticked in).
  const fromDonors = one(sp.list) === "donors";
  const ticked = ([] as string[]).concat(sp.d ?? []);
  // As on the live page: from the Donors list only its lapsed donors go; from any list at most the screening cap, and the
  // note says who else isn't added, and why.
  const chosenOnly = one(sp.all) === "1" ? undefined : ticked;
  const screen = fromDonors
    ? demoWinbackFromView(data, one(sp.view) ?? "", chosenOnly)
    : list === "lybunt" || list === "sybunt"
      ? winbackFromList(demoWinbackIds(data, w, list), chosenOnly, WINBACK_SCREEN_CAP)
      : null;
  const viewNote = !screen ? "" : fromDonors ? winbackViewNote(screen, DEMO_LAPSED_DAYS, WINBACK_SCREEN_CAP) : winbackListNote("keeping", screen.over, WINBACK_SCREEN_CAP);
  const ids = (screen?.ids ?? []).slice(0, WINBACK_PRESS_CAP);
  const chosen = ids.map((id) => ({ id, name: data.donor(id)?.name ?? "A donor" }));
  const backHref = fromDonors ? `${base}/donors${one(sp.view) ? `?${(one(sp.view) ?? "").slice(0, 2000)}` : ""}` : `${base}/keeping${list !== "lybunt" || w.key === "last" ? `?${new URLSearchParams({ ...(w.key === "last" ? { year: "last" } : {}), ...(list !== "lybunt" ? { list } : {}) })}` : ""}`;
  return (
    <div className="space-y-5">
      <PageHeader back={<Link href={backHref} className="text-muted hover:text-brand">{fromDonors ? "← Donors" : "← Keeping donors"}</Link>} title="Add to your win-back journey" />
      {chosen.length === 0 && viewNote ? (
        <Card title="Nobody to add">
          <p className="text-sm text-muted">{viewNote} Nothing was changed.</p>
          <p className="mt-3"><Link href={backHref} className="font-semibold text-brand underline">Back to the list</Link></p>
        </Card>
      ) : chosen.length === 0 ? (
        <Card title="No donors chosen">
          <p className="text-sm text-muted">Tick donors on a &ldquo;not since&rdquo; list, or choose &ldquo;add everyone on this list&rdquo;. Nothing was changed.</p>
          <p className="mt-3"><Link href={backHref} className="font-semibold text-brand underline">Back to the list</Link></p>
        </Card>
      ) : (
        <>
          {viewNote ? <p className="text-sm text-muted">{viewNote}</p> : null}
          <ul className="flex flex-wrap gap-2 text-sm">
            {chosen.slice(0, 12).map((c) => <li key={c.id} dir="auto" className="rounded-full bg-brand-soft px-3 py-1 text-navy [overflow-wrap:anywhere]">{c.name}</li>)}
            {chosen.length > 12 ? <li className="px-1 py-1 text-muted">and {chosen.length - 12} more</li> : null}
          </ul>
          <DemoWinbackAdd chosen={chosen} backHref={backHref} onSince={demoJourneyOnSince(data)} />
        </>
      )}
    </div>
  );
}

/** Made-up lines in the real page's wording: who in the demo team did what, newest first. */
export function demoActivityLines(data: DemoData): { at: string; text: string }[] {
  const ago = (days: number, hour: number) => new Date(new Date(`${data.today}T00:00:00+02:00`).getTime() - days * DAY + hour * 3_600_000).toISOString();
  const when = (iso: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return `${formatDate(iso)} ${p.hour}:${p.minute}`;
  };
  const c = data.campaigns[0];
  const lines: [string, string][] = [
    [ago(0, 9), "You approved 4 s18A receipts."],
    [ago(1, 15), "finance@samplecharity.example downloaded the donor list."],
    [ago(2, 11), "finance@samplecharity.example recorded a gift of R500 (EFT)."],
    [ago(4, 10), `You changed the campaign "${c?.title ?? "Food parcels for families"}".`],
    [ago(7, 14), "You sent a thank-you to 12 donors."],
    [ago(9, 8), "You changed the welcome journey's emails."],
    [ago(21, 12), "finance@samplecharity.example downloaded the s18A receipts file for SARS."],
    [ago(42, 9), "You switched the welcome journey on."],
  ];
  return lines.map(([at, text]) => ({ at, text: `${when(at)}: ${text}` }));
}

export function DemoActivity({ data }: { data: DemoData }) {
  return (
    <div className="space-y-5">
      <PageHeader title="Activity" intro="Who did what on your dashboard, newest first. The latest 100 things are shown. In the demo these lines are made up." />
      <Card>
        <ul className="divide-y divide-border text-sm">
          {demoActivityLines(data).map((l) => <li key={l.at} dir="auto" className="py-2.5 text-navy [overflow-wrap:anywhere]">{l.text}</li>)}
        </ul>
      </Card>
    </div>
  );
}
