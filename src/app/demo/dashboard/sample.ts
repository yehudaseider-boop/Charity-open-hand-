import type { OverviewProps } from "@/app/charity-admin/[id]/overview-view";
import { gettingStarted } from "@/lib/charity/checklist";
import { monthlySummary, thisTaxYear } from "@/lib/charity/dashboard";
import { countDonorGroups, donorGroupsFor, giftsPerDonor, lastMonths, monthlyAttention, topDonors } from "@/lib/charity/insights";
import { taxYearRange } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { demoData, donorFacts, type DemoData, type DemoGift } from "./data";

/**
 * The demo charity: made up, and only ever shown at `/demo/dashboard` and in pictures of it. The name was checked
 * on 17/11/2026 not to be a South African charity's; its registration numbers and address stay obviously fake.
 */
export const DEMO_CHARITY = { name_en: "Kestrel Ridge Community Trust", slug: "sample-charity", status: "approved" } as const;
export const DEMO_BASE = "/demo/dashboard";
/**
 * Where the demo's share link, give link and QR code lead (review 04/12/2026: they opened the demo itself and dropped
 * the amount, and the poster printed /c/sample-charity, which doesn't exist). On the test site, and on a local machine,
 * Givezy's approved test charity has a real page, so they open it with the amount kept. Anywhere else (the live site)
 * there is no page to open, so null: the demo then shows a sample address and says it doesn't open, rather than send
 * people to a real charity.
 */
export function demoGiveSlug(site: string): string | null {
  try {
    const host = new URL(site).hostname;
    return host.startsWith("test.") || host === "localhost" || host === "127.0.0.1" ? "demo-charity" : null;
  } catch {
    return null;
  }
}
/** The demo treats donors as lapsed after a year, the dashboard's own default. */
export const DEMO_LAPSED_DAYS = 365;

const sum = (gifts: DemoGift[]) => gifts.reduce((t, g) => t + g.amountCents, 0);

/** The demo's gifts as rows of the dashboard's donations list (`DonationRow`), so the real Overview can draw them. */
export function asDonationRow(data: DemoData, g: DemoGift) {
  const d = data.donor(g.donorId)!;
  return {
    id: g.id, donor_id: d.id, status: g.status, amount_cents: g.amountCents, paid_at: g.paidAt, created_at: g.paidAt, refunded_at: null, charged_back_at: null, tax_year: null,
    wants_18a: g.wants18a, is_anonymous: false, message: null, dedication_kind: null, dedication_name: null, donor_type: "individual", first_name: d.first, last_name: d.last,
    organisation_name: null, registration_number: null, contact_person: null, email: d.email, phone: null, address_line1: null, address_line2: null, suburb: null, city: null,
    postal_code: null, recorded_method: g.recordedMethod, external_ref: null, came_from: g.source, campaign_id: g.campaignId,
  };
}

/** Everything the real Overview needs, worked out from the demo's records the way the real page works it out. */
export function demoOverview(now: Date = new Date(), data: DemoData = demoData(now)): OverviewProps {
  const paid = data.gifts.filter((g) => g.status === "paid");
  const inMonth = (m: string) => paid.filter((g) => monthOf(g.paidAt) === m);
  const rows = data.months.map((m) => {
    const gs = paid.filter((g) => monthOf(g.paidAt) === m);
    return { month: `${m}-01`, amountCents: sum(gs), monthlyCents: sum(gs.filter((g) => g.recurringId)), donationCount: gs.length };
  });
  const chart = lastMonths(rows, data.today, 12);
  const taxYear = thisTaxYear(now);
  const taxStart = taxYearRange(taxYear.taxYear).start;
  const inYear = paid.filter((g) => saDay(g.paidAt) >= taxStart);
  const current = data.months[11];
  const before = data.months[10];
  const facts = donorFacts(data);
  const ov = (gs: DemoGift[]) => ({
    paid_count: gs.length,
    paid_cents: sum(gs),
    donor_count: new Set(gs.map((g) => g.donorId)).size,
    receipt_requested_cents: sum(gs.filter((g) => g.wants18a)),
    refunded_count: data.gifts.filter((g) => g.status === "refunded").length,
    refunded_cents: sum(data.gifts.filter((g) => g.status === "refunded")),
    charged_back_count: data.gifts.filter((g) => g.status === "charged_back").length,
    pending_count: 0,
    failed_count: 0,
  });
  const newDonors = facts.filter((f) => monthOf(f.first_paid_at) === current).length;
  const repeat = facts.filter((f) => f.donation_count > 1).length;
  const needs = monthlyAttention(data.monthly, now);
  const base = DEMO_BASE;
  const todo: OverviewProps["todo"] = [];
  if (newDonors) todo.push({ key: "new", text: `${newDonors} new ${newDonors === 1 ? "donor" : "donors"} this month`, href: `${base}/thank-donors`, link: "Say thank you" });
  if (needs.retrying) todo.push({ key: "retry", text: `${needs.retrying} monthly ${needs.retrying === 1 ? "donation" : "donations"} declined this month and being tried again`, href: `${base}/monthly?show=declined`, link: "See who" });
  const refunded = data.gifts.filter((g) => g.status === "refunded");
  if (refunded.length) todo.push({ key: "refund", text: `${refunded.length} donations refunded (${formatRand(sum(refunded))})`, href: `${base}/donations?status=refunded`, link: "See them" });

  return {
    charityName: DEMO_CHARITY.name_en,
    base,
    now,
    publicLink: "",
    month: ov(inMonth(current)),
    prev: ov(inMonth(before)),
    year: ov(inYear),
    all: ov(paid),
    taxYear,
    chart,
    recurring: data.monthly,
    regular: monthlySummary(data.monthly),
    sources: inYear.map((g) => ({ came_from: g.source })),
    recent: data.gifts.slice(0, 7).map((g) => asDonationRow(data, g)),
    campaigns: data.campaigns,
    activeCampaigns: data.campaigns,
    // A sample charity part way through getting started, so the demo shows the card (owner's view, all buttons).
    start: gettingStarted(
      {
        charity: { logo_path: "demo/logo.png", cover_path: "demo/cover.jpg", description_en: "Hot meals every weekday", funds_use_en: "Ingredients", thank_you_en: null, gateway_subaccount_ref: "DEMO" },
        bank: { saved: true, checked: true },
        s18a: { issues: true, sarsDetails: false },
        // The demo's welcome journey is on (04/12/2026: the journey pages are in the demo now).
        journeyOn: true,
        updates: 1,
        teamSize: 1,
      },
      base,
      () => true,
    ),
    groups: countDonorGroups(facts, now, DEMO_LAPSED_DAYS),
    donorGroups: donorGroupsFor(DEMO_LAPSED_DAYS),
    insights: { newDonors, returningDonors: 0, repeatDonors: repeat, allDonors: facts.length, monthlyActive: monthlySummary(data.monthly).runningCount, monthlyActiveCents: monthlySummary(data.monthly).runningCentsPerMonth },
    donorCount: facts.length,
    top: topDonors(facts, 5),
    giftsTotal: paid.length,
    perDonor: giftsPerDonor(paid.length, facts.length),
    unit: null,
    receipts: true,
    todo,
  } as unknown as OverviewProps;
}

/**
 * The small overview on the For charities page, drawn from the demo it links to ("Try the full dashboard"), so the two
 * always agree (review 04/12/2026: the page showed its own made-up R4 920, R970 and 9 donors). Bars are the last eight
 * months as a share of the biggest (at least 8, so an empty month still shows a stub).
 */
export function demoMarketingSample(now: Date = new Date()) {
  const data = demoData(now);
  const o = demoOverview(now, data);
  const last8 = o.chart.slice(-8).map((m) => m.amountCents);
  const top = Math.max(1, ...last8);
  const c = data.campaigns[0];
  return {
    monthCents: o.month.paid_cents,
    monthlyCents: o.regular.runningCentsPerMonth,
    donors: o.donorCount,
    bars: last8.map((v) => Math.max(8, Math.round((v / top) * 100))),
    recent: data.gifts.filter((g) => g.status === "paid").slice(0, 2).map((g) => ({
      id: g.id,
      who: data.donor(g.donorId)!.name,
      what: g.recurringId ? "monthly" : g.campaignId ? (data.campaigns.find((x) => x.id === g.campaignId)?.title ?? "once-off") : "once-off",
      cents: g.amountCents,
    })),
    campaign: { title: c.title, raisedCents: c.raisedCents, targetCents: c.targetCents },
  };
}

/** The Johannesburg calendar day (yyyy-mm-dd) and month (yyyy-mm) of a moment. */
export function saDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date(iso));
}
export function monthOf(iso: string): string {
  return saDay(iso).slice(0, 7);
}
