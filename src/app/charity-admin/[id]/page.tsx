import type { Metadata } from "next";
import Link from "next/link";
import { SupportContact } from "@/components/legal";
import { legalConfig } from "@/config/legal";
import { Notice } from "@/components/card";
import { OverviewView } from "./overview-view";
import { requireViewer } from "@/lib/auth";
import { canIssue18a } from "@/lib/charities";
import { gettingStarted } from "@/lib/charity/checklist";
import { loadStartFacts } from "@/lib/charity/start-facts";
import { can } from "@/lib/charity/permissions";
import { viewerRole } from "@/lib/charity/team";
import { loadCharityForManager, loadStories } from "@/lib/charity/queries";
import { allTime, lastMonth, monthlySummary, saDate, thisMonth, thisTaxYear } from "@/lib/charity/dashboard";
import { donorGroupsFor, endsWithinAWeek, giftsPerDonor, lapsedPeriodText, lastMonths, monthlyAttention } from "@/lib/charity/insights";
import { dueReminders, lapsedDaysFor } from "@/lib/charity/donor-care";
import { loadCampaigns } from "@/lib/charity/campaign-queries";
import { isRunning } from "@/lib/charity/campaigns";
import { loadDonorSummary, loadGiftSources, loadInsights, loadMonthlyDonations, loadMonthlyTotals, loadOverview, loadRecentDonations, loadReversalsSince } from "@/lib/charity/dashboard-queries";
import { isoDateInJhb } from "@/lib/dates";
import { impactUnitFrom } from "@/lib/charity/impact";
import { keepingWindow } from "@/lib/charity/keeping-donors";
import { lapsedPeriod } from "@/lib/charity/lapsed-monthly";
import { loadLapsedMonthly } from "@/lib/charity/lapsed-monthly-queries";
import { loadS18aMissing } from "@/lib/charity/s18a-reminder-send";
import { recentReversals, reversalsSince, thisWeek, TO_THANK_DAYS } from "@/lib/charity/this-week";
import { newDonorsToThank } from "@/lib/charity/this-week-store";
import { KeepingNotSetUp, loadKeepingSummary } from "@/lib/charity/keeping-donors-queries";

export const metadata: Metadata = { title: "Overview" };

/** One part of "Needs you this week" couldn't be read: log it (no donor details) and let the card say so. */
function quiet(what: string, e: unknown): null {
  console.error(`[overview] ${what} couldn't load`, e instanceof Error ? e.message : e);
  return null;
}

/** What a charity that can't issue s18A receipts still has to send to be listed again: only what is missing. */
function s18aStillNeeded(c: { is_s18a: boolean; mandate_signed_at: string | null }): string {
  if (!c.is_s18a && c.mandate_signed_at === null) return "To list you again we need two things: your SARS s18A approval letter and your signed receipting mandate.";
  if (!c.is_s18a) return "To list you again we need your SARS s18A approval letter.";
  return "To list you again we need your signed receipting mandate.";
}

/** Whether the reason Givezy gave already asks for the s18A approval and the mandate, so the card doesn't say it twice. */
function reasonAsksForBoth(reason: string | null): boolean {
  return Boolean(reason && /s18A approval/i.test(reason) && /mandate/i.test(reason));
}

/** The one next step for a suspended charity: a button that starts the email to Givezy, or the contact details. */
function SuspendedNextStep({ name, s18a }: { name: string; s18a: boolean }) {
  const email = legalConfig.supportEmail;
  if (!email) return <p className="mt-2">To sort this out, <SupportContact />.</p>;
  const subject = s18a ? `s18A documents for ${name}` : `Suspended: ${name}`;
  return (
    <p className="mt-3">
      <a href={`mailto:${email}?subject=${encodeURIComponent(subject)}`} className="pressable inline-flex min-h-11 items-center rounded-control bg-brand px-4 text-sm font-semibold text-brand-contrast">
        {s18a ? "Email us your s18A documents" : "Email us to sort it out"}
      </a>
    </p>
  );
}

export default async function CharityDashboardPage({ params }: PageProps<"/charity-admin/[id]">) {
  const { id } = await params;
  await requireViewer(`/charity-admin/${id}`);
  const { charity } = await loadCharityForManager(id);
  const base = `/charity-admin/${id}`;

  if (charity.status === "suspended") {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl text-indigo">Overview</h1>
        {/* One name for this state, the badge's (design review 08/12/2026), and one next step: what to send, and a button
            to send it. A charity suspended because it can't issue s18A receipts is told the two things that list it again. */}
        <Notice tone="warning">
          <p className="font-medium">Your page is suspended</p>
          <p className="mt-1">Your page is hidden, donors can&apos;t give to you and monthly donations aren&apos;t collected. Your past donations and receipts are kept.</p>
          {charity.rejection_reason ? <p className="mt-2 whitespace-pre-line">The reason: {charity.rejection_reason}</p> : null}
          {/* Said once: not again when the reason already asks for both (as the 08/12/2026 s18A-only change's does). */}
          {canIssue18a(charity) || reasonAsksForBoth(charity.rejection_reason) ? null : <p className="mt-2">{s18aStillNeeded(charity)}</p>}
          <SuspendedNextStep name={charity.name_en} s18a={!canIssue18a(charity)} />
        </Notice>
        <p className="text-sm">
          <Link href={`${base}/donations`} className="text-brand underline">Your donations</Link>
          {" · "}
          <Link href={`${base}/receipts`} className="text-brand underline">s18A receipts</Link>
        </p>
      </div>
    );
  }
  if (charity.status !== "approved") {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl text-indigo">Overview</h1>
        {charity.status === "rejected" ? (
          <Notice tone="warning">
            <p className="font-medium">Your application was sent back for changes</p>
            {charity.rejection_reason ? <p className="mt-1 whitespace-pre-line">{charity.rejection_reason}</p> : null}
            <p className="mt-2"><Link href={`${base}/application`} className="underline">Make the changes and submit again</Link>.</p>
          </Notice>
        ) : charity.status === "pending_review" ? (
          <Notice tone="neutral">
            Your application is with us for review. We&apos;ll email you when it&apos;s done.{" "}
            <Link href={`${base}/application`} className="underline">See your application</Link>.
          </Notice>
        ) : (
          <Notice tone="warning">
            Donations start once your application is approved.{" "}
            <Link href={`${base}/application`} className="underline">Finish your application</Link>.
          </Notice>
        )}
      </div>
    );
  }

  const now = new Date();
  const taxYear = thisTaxYear(now);
  // The donor groups need the charity's own lapsed period (one small row), so the donor figures wait for it alone.
  const lapsedRead = lapsedDaysFor(id);
  const [month, prev, year, all, monthly, recurring, insights, campaigns, stories, donors, recent, sources] = await Promise.all([
    loadOverview(id, thisMonth(now)),
    loadOverview(id, lastMonth(now)),
    loadOverview(id, taxYear),
    loadOverview(id, allTime),
    loadMonthlyTotals(id, 12),
    loadMonthlyDonations(id),
    loadInsights(id, thisMonth(now)),
    loadCampaigns(id),
    loadStories(id, 1),
    // The donor figures, worked out in the database from the same list (10/12/2026), not the whole list.
    lapsedRead.then((days) => loadDonorSummary(id, now, days, new Date(now.getTime() - TO_THANK_DAYS * 86_400_000))),
    loadRecentDonations(id, 7),
    loadGiftSources(id, taxYear),
  ]);
  const keepingYear = keepingWindow("this", now);
  // "Needs you this week" (CRM step 17): each line links to the page where the charity acts on it. Unpaid attempts
  // are not shown to charities. A part that can't be read is named on the card; the rest still shows.
  const [lapsedDays, due, keepingRows, toThank, stopped, s18aMissing, reversals] = await Promise.all([
    lapsedRead,
    dueReminders(id, isoDateInJhb(now)),
    // A bonus panel: if it can't load, the overview still shows, with a plain line instead. Not set up yet: no panel.
    loadKeepingSummary(id, keepingYear).catch((e) => (e instanceof KeepingNotSetUp ? undefined : null)),
    newDonorsToThank(id, donors.recent, now).catch((e: unknown) => quiet("new donors to thank", e)),
    loadLapsedMonthly(id, lapsedPeriod("30-days", now)).then(
      (rows) => ({ count: rows.length, centsPerMonth: rows.reduce((t, r) => t + Number(r.amount_cents), 0) }),
      (e: unknown) => quiet("stopped monthly donors", e),
    ),
    // Anyone who manages the charity sees the count; only the owner can send the reminder from the Donors list.
    loadS18aMissing(id, now).then((m) => m.size, (e: unknown) => quiet("s18A details", e)),
    // Refunds and chargebacks of the last 30 days only (Yehuda's decision), not all time.
    loadReversalsSince(id, reversalsSince(now)).then((rows) => recentReversals(rows, now), (e: unknown) => quiet("refunds and chargebacks", e)),
  ]);
  const keeping = keepingRows === undefined ? undefined : keepingRows === null ? null : { summary: keepingRows, window: keepingYear };
  const donorGroups = donorGroupsFor(lapsedDays);
  const activeCampaigns = campaigns.filter((c) => isRunning(c, now));
  // "Getting started" ticks itself off from real data; each step's button only for roles that may do it.
  const [startFacts, role] = await Promise.all([loadStartFacts(id, charity, stories.updates.length), viewerRole(id)]);
  const start = gettingStarted(startFacts, base, (p) => can(role, p));
  const publicLink = `${(process.env.SITE_URL ?? "").replace(/\/+$/, "")}/c/${charity.slug}`;
  const regular = monthlySummary(recurring);
  const receipts = canIssue18a(charity);
  const today = saDate(now);
  const chart = lastMonths(monthly, today, 12);
  const groups = donors.groups;
  const unit = impactUnitFrom(charity);
  const top = donors.top;
  const giftsTotal = donors.giftCount;
  const perDonor = giftsPerDonor(giftsTotal, donors.donorCount);
  const needs = monthlyAttention(recurring, now);
  const endingSoon = activeCampaigns.filter((c) => endsWithinAWeek(c.endsAt, now));
  const week = thisWeek({
    base,
    todaySa: isoDateInJhb(now),
    toThank,
    monthly: needs,
    stopped,
    s18aMissing,
    lapsed: { count: groups.lapsed, periodText: lapsedPeriodText(lapsedDays) },
    followUps: due,
    endingSoon,
    refunded: reversals?.refunded ?? null,
    chargedBack: reversals?.chargedBack ?? null,
  });

  return (
    <OverviewView
      charityName={charity.name_en}
      base={base}
      now={now}
      publicLink={publicLink}
      month={month}
      prev={prev}
      year={year}
      all={all}
      taxYear={taxYear}
      chart={chart}
      recurring={recurring}
      regular={regular}
      sources={sources}
      recent={recent}
      campaigns={campaigns}
      activeCampaigns={activeCampaigns}
      start={start}
      groups={groups}
      donorGroups={donorGroups}
      insights={insights}
      donorCount={donors.donorCount}
      top={top}
      giftsTotal={giftsTotal}
      perDonor={perDonor}
      unit={unit}
      receipts={receipts}
      todo={week.items}
      todoUnavailable={week.unavailable}
      keeping={keeping}
    />
  );
}
