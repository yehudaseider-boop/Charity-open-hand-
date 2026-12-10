import type { Metadata } from "next";
import Link from "next/link";
import { Card, Notice } from "@/components/card";
import { PageHeader } from "@/components/dash";
import { DonePanel, formKey } from "@/components/done-panel";
import { RemoveButton } from "@/components/forms/remove-button";
import { requireViewer } from "@/lib/auth";
import { isRunning, progressPercent } from "@/lib/charity/campaigns";
import { loadCampaigns } from "@/lib/charity/campaign-queries";
import { loadCharityForManager } from "@/lib/charity/queries";
import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { endCampaign, startCampaign } from "./actions";
import { CampaignForm } from "./forms";
import { ShareLinks } from "../share-links";
import { viewerCan } from "@/lib/charity/team";
import { refusedFor } from "@/lib/charity/permissions";
import { journeysV2 } from "@/lib/charity/journey-write";
import { SafeForm } from "@/components/forms/safe-form";

export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage({ params, searchParams }: PageProps<"/charity-admin/[id]/campaigns">) {
  const { id } = await params;
  const sp = await searchParams;
  await requireViewer(`/charity-admin/${id}/campaigns`);
  const { charity } = await loadCharityForManager(id);
  const [campaigns, canCampaign] = await Promise.all([loadCampaigns(id), viewerCan(id, "profile")]);
  const now = new Date();
  const active = campaigns.filter((c) => isRunning(c, now));
  // Ended by hand, or past its last day.
  const past = campaigns.filter((c) => !isRunning(c, now) && c.status !== "draft");
  const site = (process.env.SITE_URL ?? "").replace(/\/+$/, "");
  const giveUrl = (campaignId: string) => `${site}/c/${charity.slug}/donate?campaign=${campaignId}`;
  const whoGave = (campaignId: string) => `/charity-admin/${id}/donations?campaign=${campaignId}`;
  // Each campaign can have its own donor journey (CRM step 6b), once journeys have their own ids.
  const journeys = await journeysV2().catch(() => false);
  const journeyOf = (campaignId: string) => `/charity-admin/${id}/journey?j=${encodeURIComponent(`campaign:${campaignId}`)}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Campaigns"
        intro={
          <>
            Raise for one thing at a time, like winter food parcels or a new roof. Donors give to it in the Givezy app or on your Givezy page, and see how close you are to the goal.
            The money comes to you like any other donation. You can run up to 3 at a time.
          </>
        }
      />

      <DonePanel charity={charity} sp={sp} here={`/charity-admin/${id}/campaigns`} />

      {sp.refused === "profile" ? <Notice>{refusedFor("profile")}</Notice> : null}
      {sp.refused === "gone" ? <Notice>That campaign had already ended or been removed, perhaps by someone else on your team. Nothing else was changed.</Notice> : null}

      {!canCampaign ? <Notice>Your role doesn&apos;t include starting or ending campaigns. You can see them here, but the forms are switched off. Ask your charity&apos;s owner if you need it.</Notice> : null}

      {charity.status !== "approved" ? <Notice tone="warning">Campaigns appear to donors once your application is approved.</Notice> : null}

      {active.length < 3 ? (
        <Card title="Start a campaign">
          <fieldset disabled={!canCampaign} className="m-0 min-w-0 border-0 p-0">
          <CampaignForm key={formKey(sp)} action={startCampaign.bind(null, id)} />
          </fieldset>
        </Card>
      ) : null}

      {active.length ? (
        <Card lights title="Running now">
          <ul className="divide-y divide-border">
            {active.map((c) => (
              <li key={c.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 font-semibold text-indigo [overflow-wrap:anywhere]">{c.title}</p>
                  {canCampaign ? (
                    <SafeForm nothingTyped action={endCampaign.bind(null, id, c.id)}>
                      <RemoveButton label="End" what={c.title} ask={false} />
                    </SafeForm>
                  ) : null}
                </div>
                <CampaignBar raised={c.raisedCents} target={c.targetCents} gifts={c.giftCount} endsAt={c.endsAt} />
                {c.giftCount || journeys ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {c.giftCount ? <Link href={whoGave(c.id)} className={link}>See who gave</Link> : null}
                    {journeys ? <Link href={journeyOf(c.id)} className={link}>Emails for this campaign&apos;s donors</Link> : null}
                  </div>
                ) : null}
                {charity.status === "approved" ? (
                  <details className="text-sm">
                    <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-control font-semibold text-brand underline hover:no-underline focus-visible:no-underline">Share this campaign</summary>
                    <div className="mt-2">
                      <ShareLinks url={giveUrl(c.id)} message={`${charity.name_en} is raising for ${c.title}. Give here:`} />
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {past.length ? (
        <Card lights title="Ended">
          <ul className="divide-y divide-border">
            {past.map((c) => (
              <li key={c.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                <p className="font-semibold text-indigo [overflow-wrap:anywhere]">{c.title}</p>
                <CampaignBar raised={c.raisedCents} target={c.targetCents} gifts={c.giftCount} endsAt={null} />
                {c.status === "active" && c.endsAt ? <p className="text-xs text-muted">Ended on {formatDate(c.endsAt)}</p> : null}
                {c.giftCount ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <Link href={whoGave(c.id)} className={link}>See who gave</Link>
                    <Link href={`/charity-admin/${id}/email-donors?to=campaign:${c.id}`} className={link}>Tell them how it went</Link>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

/** A text link as on the Overview: blue and underlined, the underline drops on hover and keyboard focus. */
const link = "inline-flex min-h-11 items-center gap-1 rounded-control text-sm font-semibold text-brand underline hover:no-underline focus-visible:no-underline";

/** Progress towards the goal as a ring, as on the Overview: orange on a light-purple track. */
function CampaignBar({ raised, target, gifts, endsAt }: { raised: number; target: number | null; gifts: number; endsAt: string | null }) {
  const pct = progressPercent(raised, target);
  const p = Math.max(0, Math.min(100, pct));
  const c = 2 * Math.PI * 15.5;
  return (
    <div className="flex items-center gap-4 text-sm">
      {target ? (
        <div className="shrink-0" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${pct}% of the goal`}>
          <svg viewBox="0 0 36 36" aria-hidden className="h-16 w-16 -rotate-90">
            <circle cx="18" cy="18" r="15.5" fill="none" strokeWidth="4.5" className="stroke-border" />
            <circle cx="18" cy="18" r="15.5" fill="none" strokeWidth="4.5" strokeLinecap="round" className="stroke-coral" strokeDasharray={`${(c * Math.max(2, p)) / 100} ${c}`} />
          </svg>
        </div>
      ) : null}
      <div className="min-w-0 space-y-0.5">
        <p>
          <span className="font-display text-lg font-extrabold tabular-nums text-indigo">{formatRand(raised)}</span> raised{target ? ` of ${formatRand(target)}` : ""}
        </p>
        <p className="text-muted">({gifts} {gifts === 1 ? "donation" : "donations"}{endsAt ? `, until ${formatDate(endsAt)}` : ""})</p>
        {target ? <p className="text-muted" aria-hidden>{p}% of the goal</p> : null}
      </div>
    </div>
  );
}
