"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { BulkBar, BulkProvider, type BulkActions } from "@/app/charity-admin/[id]/donors/bulk";
import type { ChosenCheck } from "@/app/charity-admin/[id]/donors/bulk-actions";
import { DonorRows, type ListRow } from "@/app/charity-admin/[id]/donors/list-parts";
import { THANKS_PER_HOUR } from "@/lib/charity/donor-view";
import { leftOutSentence, namesSentence, thankPlan, whyShort, bulkName, type BulkDonor, type LeftWhy } from "@/lib/charity/donor-bulk";
import { describeDone, describeUndone, headlineOf, type Details } from "@/lib/charity/done";
import { initialFormState, type FormState } from "@/lib/form";
import { demoCareSeed, demoDonorIndex, type DemoCare } from "./care";
import { pause } from "./store";
import { DEMO_BASE as base } from "./sample";

/**
 * The demo's tick-and-act on the Donors list (07/12/2026): the real page's ticks, bar and ask-first panels, with
 * browser-only actions. Thank sends nothing; Tag keeps the tag in this browser (as on the demo's donor page) and can be
 * taken back. Everyone in the view is passed in, so "Choose all" works without a server.
 */

export type DemoInView = { id: string; name: string; thisWeek: boolean };

const careKey = (id: string) => `givezy-demo-care:${id}`;
const CARE_EVENT = "givezy-demo-care";
const subscribe = (fn: () => void) => {
  window.addEventListener(CARE_EVENT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(CARE_EVENT, fn);
    window.removeEventListener("storage", fn);
  };
};
function readCare(id: string, today: string): DemoCare {
  const seed = demoCareSeed(demoDonorIndex(id), today);
  try {
    const raw = window.localStorage.getItem(careKey(id));
    if (!raw) return seed;
    const v = JSON.parse(raw) as DemoCare;
    return Array.isArray(v.tags) && Array.isArray(v.notes) && Array.isArray(v.followUps) ? v : seed;
  } catch {
    return seed;
  }
}
function writeCare(id: string, care: DemoCare): boolean {
  try {
    window.localStorage.setItem(careKey(id), JSON.stringify(care));
    return true;
  } catch {
    return false;
  }
}

type Done = { kind: "donors_thanked" | "donors_tagged"; details: Details; at: Date; undo?: { tag: string; ids: string[] }; undone?: boolean; kept: boolean };

export function DemoDonorList({ rows, seedTags, inView, view, total, taxYear, sortedBy, tagNames, today, nextMonday }: {
  /** Rows without tag badges, and each row's sample tags. */
  rows: ListRow[];
  seedTags: Record<string, string[]>;
  inView: DemoInView[];
  view: string;
  total: number;
  taxYear: boolean;
  sortedBy: "tax_year" | "total" | "latest" | null;
  tagNames: string[];
  today: string;
  nextMonday: string;
}) {
  const [done, setDone] = useState<Done | null>(null);
  const [round, setRound] = useState(0);
  const byId = new Map(inView.map((d) => [d.id, d]));

  // The tags this browser keeps for the donors shown (the server only knows the sample).
  const kept = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return rows.map((r) => window.localStorage.getItem(careKey(r.id)) ?? "").join("\u0000");
      } catch {
        return "";
      }
    },
    () => "",
  );
  // Rows come without tag badges: the tags are the sample's, or what this browser keeps.
  const shown: ListRow[] = rows.map((r) => {
    if (!r.tickable) return r;
    const tags = kept ? readCare(r.id, today).tags : (seedTags[r.id] ?? []);
    return { ...r, badges: [...r.badges, ...(tags[0] ? [{ label: tags[0] }] : [])], moreTags: Math.max(0, tags.length - 1) };
  });

  const chosen = (f: FormData): DemoInView[] => (f.get("all") === "1" ? inView : f.getAll("donor").flatMap((x) => (byId.has(String(x)) ? [byId.get(String(x))!] : [])));
  const asBulk = (d: DemoInView): BulkDonor => ({ donor_id: d.id, display_name: d.name, email: "demo@example.org" });
  const screen = (ds: DemoInView[]) => {
    const goes = ds.filter((d) => !d.thisWeek);
    const left = ds.filter((d) => d.thisWeek).map((d) => ({ d: asBulk(d), why: "this_week" as LeftWhy }));
    return { goes, left };
  };
  const check = (kind: "thank" | "email") => async (_: ChosenCheck, f: FormData): Promise<ChosenCheck> => {
    await pause(350);
    const ds = chosen(f);
    if (!ds.length) return { state: "refused", message: "None of the donors chosen are on your list any more. Nothing was sent. Choose again." };
    const { goes, left } = screen(ds);
    return {
      state: "checked",
      kind,
      chosen: ds.length,
      goes: goes.slice(0, 12).map((d) => bulkName(asBulk(d))),
      goesCount: goes.length,
      left: left.slice(0, 12).map((l) => ({ name: bulkName(l.d), why: whyShort(l.why, kind) })),
      leftCount: left.length,
      leftSentence: leftOutSentence(kind, left, nextMonday),
      ...(kind === "thank" ? { now: Math.min(goes.length, THANKS_PER_HOUR) } : { emailTo: f.get("all") === "1" ? `view:${view}` : `chosen:${ds.map((d) => d.id).join(",")}` }),
    };
  };
  const finish = (d: Omit<Done, "at">) => {
    setDone({ ...d, at: new Date() });
    setRound((n) => n + 1);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const thank = async (_: FormState, f: FormData): Promise<FormState> => {
    const body = String(f.get("body") ?? "").trim();
    if (!body) return { ok: false, fieldErrors: { body: "Write your thank-you first" } };
    if (body.length > 1000) return { ok: false, fieldErrors: { body: "Keep it to 1 000 characters" } };
    await pause(900);
    const ds = chosen(f);
    const { goes, left } = screen(ds);
    const plan = thankPlan(goes, THANKS_PER_HOUR);
    const later = left.length === 1 && !plan.later.length ? left[0].d : null;
    finish({
      kind: "donors_thanked",
      kept: true,
      details: {
        sent: plan.now.length,
        chosen: ds.length,
        sentNames: namesSentence(plan.now.map(asBulk)),
        leftOut: [leftOutSentence("thank", left, nextMonday), plan.later.length ? `${plan.later.length} more would get one, but ${THANKS_PER_HOUR} thank-yous an hour is the most: thank them after an hour, or use Email donors for a larger group.` : ""].filter(Boolean).join(" "),
        overHour: plan.later.length,
        replyTo: "hello@samplecharity.example",
        ...(later ? { laterId: later.donor_id, laterName: bulkName(later) } : {}),
      },
    });
    return initialFormState;
  };
  const tag = async (_: FormState, f: FormData): Promise<FormState> => {
    const name = String(f.get("name") ?? "").trim().replace(/\s+/g, " ");
    if (!name) return { ok: false, fieldErrors: { name: "Type a tag, for example Volunteer" } };
    if (name.length > 40) return { ok: false, fieldErrors: { name: "Keep the tag to 40 characters" } };
    await pause(500);
    const ds = chosen(f);
    const tagName = tagNames.find((t) => t.toLowerCase() === name.toLowerCase()) ?? name;
    const added: DemoInView[] = [];
    let stored = true;
    for (const d of ds) {
      const care = readCare(d.id, today);
      if (care.tags.some((t) => t.toLowerCase() === tagName.toLowerCase())) continue;
      stored = writeCare(d.id, { ...care, tags: [...care.tags, tagName] }) && stored;
      added.push(d);
    }
    window.dispatchEvent(new Event(CARE_EVENT));
    finish({
      kind: "donors_tagged",
      kept: stored,
      details: { tag: tagName, added: added.length, had: ds.length - added.length, names: added.length ? namesSentence(added.map(asBulk)) : null },
      undo: added.length ? { tag: tagName, ids: added.map((d) => d.id) } : undefined,
    });
    return initialFormState;
  };
  const undo = () => {
    if (!done?.undo) return;
    for (const id of done.undo.ids) {
      const care = readCare(id, today);
      writeCare(id, { ...care, tags: care.tags.filter((t) => t !== done.undo!.tag) });
    }
    window.dispatchEvent(new Event(CARE_EVENT));
    setDone({ ...done, undone: true, details: { ...done.details, removed: done.undo.ids.length } });
  };

  const actions: BulkActions = { check: { thank: check("thank"), email: check("email") }, thank, tag, emailBase: `${base}/email-donors?to=` };

  return (
    <>
      {done ? <DemoDone done={done} onUndo={undo} /> : null}
      <BulkProvider key={`${view}|${round}`} total={total} view={view}>
        <BulkBar actions={actions} winback={{ base: `${base}/journey/winback?list=donors`, max: 100 }} charityName="Kestrel Ridge Community Trust" replyTo="hello@samplecharity.example" tagNames={tagNames} />
        <DonorRows rows={shown} ticks taxYear={taxYear} sortedBy={sortedBy} />
      </BulkProvider>
    </>
  );
}

/** The dashboard's done panel, in the demo: what just happened, Undo for 30 minutes where it can be taken back, what next. */
function DemoDone({ done, onUndo }: { done: Done; onUndo: () => void }) {
  if (done.undone) {
    return <div role="status" className="rounded-card border border-border bg-honey-soft p-4 text-sm font-medium text-navy">{describeUndone(done.kind, done.details)} Kept in this browser only.</div>;
  }
  const what = describeDone(done.kind, done.details, { base, publicUrl: null, approved: true });
  const head = headlineOf(done.kind, done.details);
  const time = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hour12: false }).format(done.at);
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Johannesburg", day: "2-digit", month: "2-digit", year: "numeric" }).format(done.at);
  const next = what.next ? { ...what.next, href: what.next.href.replace(/email-donors\?to=tag:.*/, `email-donors?to=${encodeURIComponent(`tag:${String(done.details.tag ?? "")}`)}`) } : null;
  return (
    <section role="status" aria-label="What just happened" className={`space-y-3 rounded-card border-2 p-4 text-sm sm:p-5 ${head.partly ? "border-brand bg-honey-soft" : "border-success bg-success-soft"}`}>
      <div className="flex items-center gap-3">
        <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-white ${head.partly ? "bg-brand" : "bg-success"}`}>
          {head.partly ? <span className="font-display text-xl font-extrabold leading-none">!</span> : (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          )}
        </span>
        <h2 className="font-display text-xl font-extrabold text-navy">{head.text}</h2>
      </div>
      <p className="text-[0.9375rem] font-medium text-navy">{what.what}</p>
      <p className="text-xs text-muted">Done at {time} on {day}. {done.kind === "donors_thanked" ? "In the demo nothing is emailed." : done.kept ? "Kept in this browser only." : "This browser won't keep it after you leave the page."}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {next ? <Link href={next.href} className="pressable rounded-control bg-coral px-4 py-2.5 font-bold text-navy">{next.label}</Link> : null}
        {done.undo ? (
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onUndo} className="pressable min-h-11 rounded-control bg-brand px-4 font-semibold text-brand-contrast">Undo</button>
            <span className="text-xs text-muted">You can take this back for 30 more minutes.</span>
          </span>
        ) : null}
      </div>
    </section>
  );
}
