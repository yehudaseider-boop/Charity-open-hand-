"use client";

import Link from "next/link";
import { useState } from "react";
import { Card } from "@/components/card";
import { secondaryAction } from "@/components/dash";
import { ActionForm } from "@/components/forms/action-form";
import { JourneyEditor } from "@/app/charity-admin/[id]/journey/editor";
import { checkJourneySteps, enrolmentLabel, journeyCounts, journeyStartWords, journeyTitle, starterSteps, STARTER_STEPS, type JourneyStep } from "@/lib/charity/journey";
import { formatDate } from "@/lib/dates";
import type { FormState } from "@/lib/form";
import { plural } from "@/lib/text";
import { DEMO_BASE as base, DEMO_CHARITY } from "./sample";
import { demoNow, pause, useDemo } from "./store";

/**
 * Donor journeys and "Add to win-back journey" in the public demo (review 04/12/2026: they said "Not in the demo"):
 * the real page's cards and the real email editor, with what the visitor writes, switches and adds kept in this
 * browser only. The welcome journey starts on, with Givezy's example emails and the demo's newest donors on it.
 */

type Saved = { enabled: boolean; switchedOn: string | null; steps: JourneyStep[] };
type Added = { id: string; name: string; at: string };
const DAY = 86_400_000;
const KEPT = "Kept in this browser only.";

/** The welcome journey is on in the demo from the start; the others are waiting to be written. */
function startJourneys(onSince: string): Record<string, Saved> {
  return { general: { enabled: true, switchedOn: onSince, steps: STARTER_STEPS } };
}

function useJourneys(onSince: string) {
  return useDemo<Record<string, Saved>>("journeys", startJourneys(onSince));
}

/** Where a donor who joined at `joined` is now, if each email went on time. */
function enrolment(joined: string, steps: JourneyStep[], now: number) {
  let due = new Date(joined).getTime();
  for (let i = 0; i < steps.length; i++) {
    due += steps[i].waitDays * DAY;
    if (due > now) return { status: "active", next_step: i + 1, next_due_at: new Date(due).toISOString(), stopped_reason: null };
  }
  return { status: "finished", next_step: steps.length + 1, next_due_at: new Date(due).toISOString(), stopped_reason: null };
}

export type DemoJourneyKey = "general" | "winback" | `campaign:${string}`;

export function DemoJourney({
  which,
  campaigns,
  newcomers,
  onSince,
  nowIso,
}: {
  which: DemoJourneyKey;
  campaigns: { id: string; title: string }[];
  /** The demo's newest donors, with their first gift: who the welcome journey has taken on. */
  newcomers: { id: string; name: string; firstGift: string }[];
  /** yyyy-mm-dd: when the demo's welcome journey was switched on. */
  onSince: string;
  nowIso: string;
}) {
  const [journeys, setJourneys] = useJourneys(onSince);
  const [added] = useDemo<Added[]>("winback-added", []);
  const kind = which === "general" ? "general" : which === "winback" ? "winback" : "campaign";
  const campaign = kind === "campaign" ? campaigns.find((c) => `campaign:${c.id}` === which) ?? null : null;
  const saved = journeys[which] ?? { enabled: false, switchedOn: null, steps: [] };
  const href = (k: DemoJourneyKey) => (k === "general" ? `${base}/journey` : `${base}/journey?j=${encodeURIComponent(k)}`);
  const status = (k: DemoJourneyKey) => {
    const j = journeys[k];
    return !j || !j.steps.length ? "Not set up" : `${j.enabled ? "On" : "Off"}, ${plural(j.steps.length, "email")}`;
  };
  const now = new Date(nowIso).getTime();
  // Who is on it: the welcome journey's newcomers, and the donors the visitor added to win-back. A campaign's journey
  // starts empty: in the demo nobody gives after it is switched on.
  const people =
    !saved.steps.length
      ? []
      : kind === "general"
        ? newcomers.filter((p) => saved.switchedOn && p.firstGift.slice(0, 10) >= saved.switchedOn).map((p) => ({ id: p.id, name: p.name, joined: p.firstGift }))
        : kind === "winback"
          ? added.map((a) => ({ id: a.id, name: a.name, joined: a.at }))
          : [];
  const rows = people.map((p) => ({ ...p, e: enrolment(p.joined, saved.steps, now) }));
  const counts = journeyCounts(rows.map((r) => r.e), saved.steps.length);

  const save = async (_: FormState, f: FormData): Promise<FormState> => {
    const count = Math.min(6, Math.max(0, Number(f.get("steps") ?? 0) || 0));
    const raw = Array.from({ length: count }, (_, i) => ({
      subject: f.get(`subject_${i + 1}`),
      body: f.get(`body_${i + 1}`),
      waitDays: f.get(`wait_${i + 1}`),
      imagePath: null,
      imageAlt: null,
    }));
    // The real rules, the real words (src/lib/charity/journey.ts).
    const checked = checkJourneySteps(raw, "demo");
    if (!checked.ok) {
      const fieldErrors: Record<string, string> = {};
      checked.errors.forEach((e, i) => {
        if (e.subject) fieldErrors[`subject_${i + 1}`] = e.subject;
        if (e.body) fieldErrors[`body_${i + 1}`] = e.body;
        if (e.waitDays) fieldErrors[`wait_${i + 1}`] = e.waitDays;
      });
      return { ok: false, message: checked.message, fieldErrors };
    }
    await pause();
    setJourneys({ ...journeys, [which]: { ...saved, steps: checked.steps } });
    return { ok: true, message: `Saved. ${KEPT}` };
  };
  const switchTo = (on: boolean) => async (): Promise<FormState> => {
    await pause(400);
    setJourneys({ ...journeys, [which]: { ...saved, enabled: on, switchedOn: on ? (saved.switchedOn ?? nowIso.slice(0, 10)) : saved.switchedOn } });
    return { ok: true, message: on ? `Switched on. In your real dashboard, emails go out each morning. ${KEPT}` : `Switched off. Nobody gets an email from it. ${KEPT}` };
  };
  const joinWords =
    kind === "winback"
      ? "Donors join when you add them from your stopped monthly donors or keeping-donors lists. Anyone who gives again leaves it."
      : kind === "campaign"
        ? "Each donor joins on their first gift to this campaign, from when you switch it on. People who gave to it before aren't added."
        : "Each new donor joins on their first gift. Someone whose first gift is to a campaign with its own journey gets that journey instead, so one gift brings one thank-you.";
  const withoutJourney = campaigns.filter((c) => !journeys[`campaign:${c.id}`]?.steps.length && `campaign:${c.id}` !== which);

  return (
    <>
      <Card title="Your journeys">
        <ul className="divide-y divide-border text-sm">
          {([["general", "Welcome journey", "Everyone's first gift"], ["winback", "Win-back journey", "Donors you add from your lists"]] as [DemoJourneyKey, string, string][])
            .concat(campaigns.filter((c) => journeys[`campaign:${c.id}`]?.steps.length || `campaign:${c.id}` === which).map((c) => [`campaign:${c.id}`, `Journey for ${c.title}`, "A first gift to this campaign"]))
            .map(([k, label, hint]) => (
              <li key={k} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                {k === which ? (
                  <span className="font-semibold text-navy" dir="auto" aria-current="page">{label} (showing)</span>
                ) : (
                  <Link href={href(k)} dir="auto" className="min-w-0 font-semibold text-brand underline [overflow-wrap:anywhere]">{label}</Link>
                )}
                <span className="text-muted">{hint} · {status(k)}</span>
              </li>
            ))}
        </ul>
        {withoutJourney.length ? (
          <div className="mt-4 space-y-2 text-sm">
            <p className="font-semibold text-navy">Give a campaign its own journey</p>
            <ul className="flex flex-wrap gap-2">
              {withoutJourney.map((c) => (
                <li key={c.id}>
                  <Link href={href(`campaign:${c.id}`)} dir="auto" className="inline-flex min-h-11 items-center rounded-control border-2 border-outline px-3 font-semibold text-brand [overflow-wrap:anywhere]">{c.title}</Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>

      <h2 className="font-display text-xl font-bold text-indigo" dir="auto">{journeyTitle(kind, campaign?.title)}</h2>

      <Card title="On or off">
        <div id="switch" className="space-y-3 text-sm">
          <p role="status" className="font-semibold text-navy">
            {saved.enabled
              ? `On since ${saved.switchedOn ? formatDate(`${saved.switchedOn}T12:00:00+02:00`) : "today"}. ${joinWords}`
              : saved.switchedOn
                ? "Off. Nobody gets an email from it and nobody new joins. Everyone on it keeps their place."
                : "Off. It hasn't been switched on yet."}
          </p>
          {saved.enabled ? (
            <ActionForm key={`off-${which}`} action={switchTo(false)} submitLabel="Switch it off" pendingLabel="Switching off…" />
          ) : saved.steps.length ? (
            <ActionForm key={`on-${which}`} action={switchTo(true)} submitLabel="Switch it on" pendingLabel="Switching on…" />
          ) : (
            <p className="text-muted">Save at least one email below, then switch it on here.</p>
          )}
          <p className="text-muted">
            Emails go out each morning.{" "}
            {kind === "winback" ? (
              <>Add donors from <Link href={`${base}/keeping`} className="font-semibold text-brand underline">keeping donors</Link>, once it is on.</>
            ) : null}
          </p>
        </div>
      </Card>

      <Card title="Your emails">
        <div className="space-y-3 text-sm">
          <p className="text-muted">
            Up to five short emails in your own words, no web addresses. Givezy adds the button to your page and the stop link. Changes apply from
            each donor&apos;s next email.
          </p>
          <JourneyEditor
            key={`journey-${which}`}
            action={save}
            charityName={DEMO_CHARITY.name_en}
            slug={DEMO_CHARITY.slug}
            saved={saved.steps}
            canEdit
            starter={starterSteps(kind, campaign?.title)}
            start={journeyStartWords(kind, campaign?.title)}
            onIt={rows.filter((r) => r.e.status === "active").length}
          />
        </div>
      </Card>

      <Card title="Who is on it">
        <div id="people" className="space-y-4 text-sm">
          {counts.total === 0 ? (
            <p className="rounded-control border-2 border-dashed border-honey bg-honey-soft/60 p-4 text-muted">
              {kind === "winback"
                ? saved.enabled
                  ? "Nobody yet. Add donors from your keeping-donors lists."
                  : "Nobody yet. Switch it on, then add donors from your lists."
                : saved.enabled
                  ? "Nobody yet. The next person who gives for the first time joins the next morning."
                  : "Nobody yet. Switch the journey on and donors join from their first gift."}
            </p>
          ) : (
            <>
              <ul className="grid gap-2 sm:grid-cols-2">
                {counts.waiting.map((n, i) => (
                  <li key={i} className="rounded-card bg-honey-soft p-3">
                    <span className="font-display text-xl font-bold text-indigo tabular-nums">{n}</span> <span className="text-muted">waiting for email {i + 1}</span>
                  </li>
                ))}
                <li className="rounded-card bg-honey-soft p-3">
                  <span className="font-display text-xl font-bold text-indigo tabular-nums">{counts.finished}</span> <span className="text-muted">had every email</span>
                </li>
              </ul>
              <ul className="-mb-3 divide-y divide-border">
                {rows.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                    <Link href={`${base}/donors/${p.id}`} dir="auto" className="min-w-0 font-semibold text-brand underline [overflow-wrap:anywhere]">{p.name}</Link>
                    <span className="text-muted">
                      {enrolmentLabel(p.e, saved.steps.length, formatDate)} · joined {formatDate(p.joined)}
                      {kind === "winback" ? " (added)" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </Card>
    </>
  );
}

/**
 * "Add to win-back journey" in the demo: the donors chosen on a keeping-donors list, added in this browser only.
 * After Add, the dashboard's pattern (review 07/12/2026): what just happened, Undo, and what next. Before, adding
 * emptied the list of who could join, so the card turned into "Everyone chosen is on your win-back journey already.
 * Nothing was changed." and the success message was lost. That card is now only for a visitor who arrives with
 * nobody to add.
 */
export function DemoWinbackAdd({ chosen, backHref, onSince }: { chosen: { id: string; name: string }[]; backHref: string; onSince: string }) {
  const [journeys] = useJourneys(onSince);
  const [added, setAdded] = useDemo<Added[]>("winback-added", []);
  // What this visit just did: the donors it added (for Undo) and what to say. `ids` is empty once taken back.
  const [done, setDone] = useState<{ ids: string[]; message: string } | null>(null);
  const winback = journeys.winback;
  const already = new Set(added.map((a) => a.id));
  const toAdd = chosen.filter((c) => !already.has(c.id));
  const on = chosen.length - toAdd.length;
  if (!winback?.enabled || !winback.steps.length) {
    return (
      <Card title="Switch your win-back journey on first">
        <p className="text-sm text-muted">Write its emails and switch it on, then come back to this list. Nothing was changed.</p>
        <p className="mt-3"><Link href={`${base}/journey?j=winback`} className={secondaryAction}>Go to your win-back journey</Link></p>
      </Card>
    );
  }
  const add = async (): Promise<FormState> => {
    await pause(500);
    // The date part of demoNow (dd/mm/yyyy hh:mm) as an ISO moment, so "joined" reads as today.
    const [d, m, y] = demoNow().slice(0, 10).split("/");
    const at = `${y}-${m}-${d}T08:00:00+02:00`;
    const kept = setAdded([...added, ...toAdd.map((c) => ({ id: c.id, name: c.name, at }))]);
    const message = `Added ${plural(toAdd.length, "donor")} to your win-back journey. In your real dashboard their first email goes the next morning. ${kept ? KEPT : "This browser won't keep it after you leave the page."}`;
    setDone({ ids: toAdd.map((c) => c.id), message });
    return { ok: true, message };
  };
  const undo = () => {
    if (!done) return;
    const back = done.ids.length;
    setAdded(added.filter((a) => !done.ids.includes(a.id)));
    setDone({ ids: [], message: `Taken back: ${plural(back, "donor")} ${back === 1 ? "is" : "are"} off your win-back journey again. Nothing had been sent.` });
  };
  const nextSteps = (
    <>
      <Link href={`${base}/journey?j=winback`} className={secondaryAction}>See your win-back journey</Link>
      <Link href={backHref} className={secondaryAction}>Back to the list</Link>
    </>
  );
  // Just added: what happened, Undo, and what next. Taken back: the add card again, with what Undo did above it.
  if (done && done.ids.length) {
    return (
      <Card title={`${plural(done.ids.length, "donor")} added`}>
        <div className="space-y-3 text-sm">
          <p role="status" className="rounded-control bg-success-soft p-3 font-medium text-navy">
            {done.message}{" "}
            <button type="button" onClick={undo} className="min-h-11 font-bold text-brand underline underline-offset-4">Undo</button>
          </p>
          <p className="text-muted">Next: see who is on the journey and when each email goes, or go back to the list to choose more donors.</p>
          <div className="flex flex-wrap items-center gap-3">{nextSteps}</div>
        </div>
      </Card>
    );
  }
  return (
    <Card title={toAdd.length ? `Add ${plural(toAdd.length, "donor")}?` : "Nobody to add"}>
      <div className="space-y-3 text-sm">
        {done ? (
          <p role="status" className="rounded-control bg-success-soft p-3 font-medium text-navy">{done.message}</p>
        ) : null}
        {toAdd.length ? (
          <p>
            {plural(toAdd.length, "donor")} will get your win-back emails, never more than one message from you a week.
            {on ? ` ${plural(on, "donor")} ${on === 1 ? "is" : "are"} on it already and left out.` : ""}
          </p>
        ) : (
          <p className="text-muted">{on ? `Everyone chosen is on your win-back journey already.` : "None of the donors chosen can be added."} Nothing was changed.</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {toAdd.length ? (
            <ActionForm
              action={add}
              submitLabel={`Add ${plural(toAdd.length, "donor")}`}
              pendingLabel="Adding…"
              confirm={`Add ${plural(toAdd.length, "donor")} to your win-back journey? In the demo nothing is sent.`}
              confirmLabel="Yes, add them"
            />
          ) : null}
          {nextSteps}
        </div>
      </div>
    </Card>
  );
}
