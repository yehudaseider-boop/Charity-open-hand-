import Link from "next/link";
import type { Metadata } from "next";
import { DonorJourneyTabsView } from "@/components/donor-journey-tabs";
import { DashboardShell } from "@/components/dashboard-shell";
import { assistantDemoOn } from "@/config/assistant";
import { OverviewView } from "@/app/charity-admin/[id]/overview-view";
import { demoData } from "../data";
import { DEMO_BASE, DEMO_CHARITY, demoGiveSlug, demoOverview } from "../sample";
import { DemoAbout, DemoApplicationPage, DemoCampaigns, DemoDeposit, DemoDeposits, DemoDonation, DemoDonations, DemoDonor, DemoDonors, DemoEmailDonorsPage, DemoMonthly, DemoPosterPage, DemoReceipts, DemoRecordGiftPage, DemoReport, DemoThankDonorsPage, DemoWebsiteButtonPage } from "../pages";
import { DemoImport, DemoProfile, DemoTeam, DemoUpdates } from "../charity-tools";
import { DemoReset } from "../reset";
import { DemoDonorImport } from "../donor-import";
import { DemoActivity, DemoJourneyPage, DemoKeeping, DemoWinbackPage } from "../journey-pages";

/**
 * Pages the demo leaves out of its menu: none since 04/12/2026 (the review: keeping donors, journeys and activity said
 * "Not in the demo"; they now open with the made-up records, and what a visitor changes stays in their browser).
 */
const DEMO_HIDDEN_TABS: string[] = [];

/** The "Keep in touch" tab row above the demo's thank, email, journey and keeping pages. */
function DemoDonorJourneys({ current, children }: { current: "/thank-donors" | "/email-donors" | "/journey" | "/keeping"; children: React.ReactNode }) {
  return (
    <div className="space-y-5">
      <DonorJourneyTabsView base={DEMO_BASE} current={current} hidden={DEMO_HIDDEN_TABS} />
      {children}
    </div>
  );
}

export const metadata: Metadata = { title: "Charity dashboard demo", robots: { index: false, follow: false } };

/**
 * A public look at the whole charity dashboard, with made-up records: no sign-in and no database. Every page
 * of the menu opens; the pages that send or save things describe what they do.
 */
export default async function DemoDashboard({ params, searchParams }: PageProps<"/demo/dashboard/[[...page]]">) {
  const [{ page = [] }, sp] = await Promise.all([params, searchParams]);
  const now = new Date();
  const data = demoData(now);
  const [first, second, third] = page;
  const site = (process.env.SITE_URL ?? "").replace(/\/+$/, "");
  const path = page.join("/");
  let body: React.ReactNode;
  // The share links open Givezy's test charity where it has a page (the test site), else the demo itself: the demo
  // charity has no real page (17/11/2026: they were empty; 04/12/2026: they opened the demo even on the test site).
  const giveSlug = demoGiveSlug(site);
  if (page.length === 0) body = <OverviewView {...demoOverview(now, data)} publicLink={giveSlug ? `${site}/c/${giveSlug}` : `${site}${DEMO_BASE}`} />;
  else if (first === "donations" && !second) body = <DemoDonations data={data} sp={sp} />;
  else if (first === "donations" && second && !["record", "import", "deposits"].includes(second)) body = <DemoDonation data={data} id={second} />;
  else if (first === "donors" && !second) body = <DemoDonors data={data} sp={sp} />;
  else if (first === "donors" && second === "import" && !third) body = <DemoDonorImport />;
  else if (first === "donors" && second) body = <DemoDonor data={data} id={second} />;
  else if (first === "monthly") body = <DemoMonthly data={data} sp={sp} />;
  else if (first === "campaigns") body = <DemoCampaigns data={data} />;
  else if (first === "receipts") body = <DemoReceipts data={data} />;
  else if (first === "report") body = <DemoReport data={data} sp={sp} />;
  else if (first === "thank-donors" && !second) body = <DemoDonorJourneys current="/thank-donors"><DemoThankDonorsPage data={data} /></DemoDonorJourneys>;
  else if (first === "email-donors" && !second) body = <DemoDonorJourneys current="/email-donors"><DemoEmailDonorsPage data={data} sp={sp} /></DemoDonorJourneys>;
  else if (first === "keeping" && !second) body = <DemoDonorJourneys current="/keeping"><DemoKeeping data={data} sp={sp} /></DemoDonorJourneys>;
  else if (first === "journey" && !second) body = <DemoDonorJourneys current="/journey"><DemoJourneyPage data={data} sp={sp} /></DemoDonorJourneys>;
  else if (first === "journey" && second === "winback" && !third) body = <DemoWinbackPage data={data} sp={sp} />;
  else if (first === "activity" && !second) body = <DemoActivity data={data} />;
  else if (first === "team" && !second) body = <DemoTeam />;
  else if (first === "profile" && !second) body = <DemoProfile />;
  else if (first === "updates" && !second) body = <DemoUpdates />;
  else if (first === "application" && !second) body = <DemoApplicationPage data={data} />;
  else if (first === "poster" && !second) body = <DemoPosterPage sp={sp} site={site} />;
  else if (first === "website-button" && !second) body = <DemoWebsiteButtonPage data={data} site={site} />;
  else if (first === "donations" && second === "record" && !third) body = <DemoRecordGiftPage data={data} />;
  else if (first === "donations" && second === "import" && !third) body = <DemoImport today={data.today} />;
  else if (first === "donations" && second === "deposits" && !third) body = <DemoDeposits data={data} />;
  else if (first === "donations" && second === "deposits" && third) body = <DemoDeposit data={data} id={third} />;
  else body = <DemoAbout path={first === "donations" ? `donations/${second}` : path} />;

  return (
    <DashboardShell id="demo" charity={DEMO_CHARITY} asGivezy={false} base={DEMO_BASE} publicHref={null} hiddenTabs={DEMO_HIDDEN_TABS} help={assistantDemoOn() ? { demo: true } : null}>
      <p role="note" className="rounded-card border-2 border-honey bg-honey-soft p-4 text-sm text-navy">
        This is a demonstration with made-up donors and figures. Nothing here is real, and nothing you do is sent: what you add stays in your own browser. <DemoReset />
        {/* The way on from every demo page (journey walk-through, 25/11/2026: the demo was a dead end). */}
        <span className="mt-2 block">
          Ready for the real thing? <Link href="/apply" className="font-semibold text-brand underline underline-offset-4">List your charity</Link>
        </span>
      </p>
      {body}
    </DashboardShell>
  );
}
