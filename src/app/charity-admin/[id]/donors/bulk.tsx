"use client";

import { createContext, startTransition, useActionState, useContext, useMemo, useRef, useState } from "react";
import { initialFormState, type FormState } from "@/lib/form";
import { THANKS_PER_HOUR } from "@/lib/charity/donor-view";
import { WEB_ADDRESS_FLAG, mentionsWebAddress } from "@/lib/charity/thank-you-note";
import type { ChosenCheck } from "./bulk-actions";

/**
 * Tick and act on the Donors list (07/12/2026, mockup approved by Yehuda): a tick on each row, "Choose all N in this
 * view", and a blue bar with Thank, Tag, Email and Add to win-back journey (at the top of the list on a laptop, stuck to
 * the bottom of the screen on a phone). Built on the s18A reminder's tick pattern: nothing chosen is lost if a press is
 * refused or the connection drops, and what can't be called back is asked first on the page. The demo uses the same
 * parts with its own browser-only actions.
 */

type Selection = {
  /** Everyone in this view, on every page (worked out again on the server). */
  all: boolean;
  ids: ReadonlySet<string>;
  total: number;
  view: string;
  setAll: (on: boolean) => void;
  toggle: (id: string, on: boolean) => void;
  clear: () => void;
};

const Ctx = createContext<Selection | null>(null);
const useSelection = () => useContext(Ctx);

const count = (n: number) => n.toLocaleString("en-ZA").replace(/[,  ]/g, " ");
const people = (n: number) => `${count(n)} ${n === 1 ? "donor" : "donors"}`;

/** Holds the choice for one view. Remounted (a new key) when the view changes or an action went through. */
export function BulkProvider({ total, view, children, className = "" }: { total: number; view: string; children: React.ReactNode; className?: string }) {
  const [all, setAllState] = useState(false);
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const value = useMemo<Selection>(
    () => ({
      all,
      ids,
      total,
      view,
      setAll: (on) => {
        setAllState(on);
        if (!on) setIds(new Set());
      },
      toggle: (id, on) => {
        // Unticking one donor ends "everyone in this view": what is ticked on this page is the choice again.
        if (all && !on) setAllState(false);
        setIds((prev) => {
          const next = new Set(prev);
          if (on) next.add(id);
          else next.delete(id);
          return next;
        });
      },
      clear: () => {
        setAllState(false);
        setIds(new Set());
      },
    }),
    [all, ids, total, view],
  );
  return (
    <Ctx.Provider value={value}>
      <div className={`flex flex-col gap-4 ${className}`}>{children}</div>
    </Ctx.Provider>
  );
}

/** How many are chosen now. */
function chosenCount(s: Selection) {
  return s.all ? s.total : s.ids.size;
}

/** The tick on one donor's row. `pageIds` lets "everyone" show as ticked here. */
export function BulkTick({ id, name }: { id: string; name: string }) {
  const s = useSelection();
  if (!s) return null;
  const on = s.all || s.ids.has(id);
  return (
    <label className="relative z-10 -m-2.5 grid size-11 shrink-0 cursor-pointer place-items-center">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          if (s.all && !e.target.checked) {
            // Out of "everyone": keep this page's other donors ticked, so one untick doesn't lose the rest of the page.
            for (const box of document.querySelectorAll<HTMLInputElement>("input[data-bulk-tick]")) if (box.value !== id) s.toggle(box.value, true);
          }
          s.toggle(id, e.target.checked);
        }}
        data-bulk-tick
        value={id}
        className="size-[1.375rem] cursor-pointer rounded-[7px] accent-brand"
        aria-label={`Choose ${name}`}
      />
    </label>
  );
}

/** The line above the rows: "Choose all 13 in this view", or "3 of 13 chosen". */
export function BulkHead({ right }: { right?: React.ReactNode }) {
  const s = useSelection();
  if (!s) return null;
  const n = chosenCount(s);
  const allOn = s.all || (n > 0 && n >= s.total);
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-[0.8125rem] font-semibold text-muted">
      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-navy">
        <input
          type="checkbox"
          checked={allOn}
          ref={(el) => {
            if (el) el.indeterminate = n > 0 && !allOn;
          }}
          onChange={(e) => s.setAll(e.target.checked)}
          className="size-[1.375rem] cursor-pointer accent-brand"
        />
        {n ? `${count(n)} of ${count(s.total)} chosen` : `Choose all ${count(s.total)} in this view`}
      </label>
      {right ? <span className="text-right">{right}</span> : null}
    </div>
  );
}

export type BulkActions = {
  /** Who a thank-you or an email would reach. Sends nothing. */
  check?: { thank: (s: ChosenCheck, f: FormData) => Promise<ChosenCheck>; email: (s: ChosenCheck, f: FormData) => Promise<ChosenCheck> };
  thank?: (s: FormState, f: FormData) => Promise<FormState>;
  tag?: (s: FormState, f: FormData) => Promise<FormState>;
  /** Email donors' address, to which the audience ("chosen:…" or "view:…") is added. */
  emailBase?: string;
  /** "Remind to add their details" (only on "details missing", for the owner of a live charity). */
  remind?: { action: (s: FormState, f: FormData) => Promise<FormState>; allIds: string[]; max: number };
};

type Mode = null | "thank" | "tag" | "email" | "remind";

/** A press that may fail to reach Givezy: say so plainly, with the choice and the words kept. */
function safe<S>(fn: (s: S, f: FormData) => Promise<S>, failed: (offline: boolean) => S) {
  return async (prev: S, f: FormData): Promise<S> => {
    try {
      return await fn(prev, f);
    } catch (e) {
      const digest = (e as { digest?: unknown } | null)?.digest;
      if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
      return failed(typeof navigator !== "undefined" && navigator.onLine === false);
    }
  };
}

const lost = (what: string) => (offline: boolean) =>
  offline
    ? `You're offline, so ${what}. Your choice is still ticked and your words are kept. Check your connection and try again.`
    : `We couldn't reach Givezy, so we can't tell whether it went through. Nobody gets a thank-you twice in a week and nobody is tagged twice, so you can safely try again in a moment. Your choice is still ticked.`;

const whiteButton = "pressable inline-flex min-h-11 items-center justify-center rounded-control bg-surface px-4 text-sm font-semibold text-brand disabled:opacity-60";
const blueButton = "pressable inline-flex min-h-11 items-center justify-center rounded-control bg-brand px-4 text-sm font-semibold text-brand-contrast disabled:opacity-60";

/**
 * The blue bar for the chosen donors, and the ask-first panels it opens. Only shows once someone is chosen. On a phone
 * it sits after the list, stuck to the bottom of the screen; on a laptop above the list, stuck to the top.
 */
export function BulkBar({ actions, winback: winbackTo, charityName, replyTo, tagNames, ownHosts = [] }: {
  actions: BulkActions;
  /** The win-back page ("…/journey/winback?list=donors") and how many hand-ticked donors one link carries. */
  winback?: { base: string; max: number };
  charityName: string;
  replyTo: string | null;
  tagNames: string[];
  /** Givezy's own addresses (ownSiteHosts): links to these are safe, so they are not flagged. */
  ownHosts?: readonly string[];
}) {
  const s = useSelection();
  const [mode, setMode] = useState<Mode>(null);
  const [body, setBody] = useState("");
  const [tagName, setTagName] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);

  const selectionForm = (extra: Record<string, string> = {}) => {
    const f = new FormData();
    if (!s) return f;
    f.set("view", s.view);
    if (s.all) f.set("all", "1");
    else for (const id of s.ids) f.append("donor", id);
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };

  const idle: ChosenCheck = { state: "idle" };
  const checkFailed = (offline: boolean): ChosenCheck => ({ state: "refused", message: offline ? "You're offline, so we couldn't check who would get it. Nothing was sent. Your choice is still ticked. Check your connection and try again." : "We couldn't reach Givezy to check who would get it. Nothing was sent. Your choice is still ticked. Please try again in a moment." });
  const [thankCheck, runThankCheck, thankChecking] = useActionState(safe(actions.check?.thank ?? (async () => idle), checkFailed), idle);
  const [emailCheck, runEmailCheck, emailChecking] = useActionState(safe(actions.check?.email ?? (async () => idle), checkFailed), idle);
  const [thankState, sendThanks, sending] = useActionState(safe(actions.thank ?? (async () => initialFormState), (o) => ({ ok: false, message: lost("no thank-yous were sent")(o) })), initialFormState);
  const [tagState, sendTag, tagging] = useActionState(safe(actions.tag ?? (async () => initialFormState), (o) => ({ ok: false, message: lost("nobody was tagged")(o) })), initialFormState);
  const [remindState, sendRemind, reminding] = useActionState(safe(actions.remind?.action ?? (async () => initialFormState), (o) => ({ ok: false, message: lost("no reminders were sent")(o) })), initialFormState);

  if (!s) return null;
  const n = chosenCount(s);
  if (!n) return null;
  const busy = thankChecking || emailChecking || sending || tagging || reminding;
  const open = (m: Mode) => {
    setMode(m);
    // The bar stops sticking while a panel is open, so bring the panel into view (on a phone it sits after the list).
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    if (m === "thank") startTransition(() => runThankCheck(selectionForm()));
    if (m === "email") startTransition(() => runEmailCheck(selectionForm()));
  };
  // Win-back: everyone in the view, or the ticked donors (up to `max` in the address). The win-back page works out
  // the list again and asks first.
  // The search is never carried in those links (a searched email address would travel in more addresses): ticked
  // donors go with the other filters, and "everyone in this view" while a search is on is offered neither.
  const searching = new URLSearchParams(s.view).has("q");
  const viewNoSearch = (() => {
    const p = new URLSearchParams(s.view);
    p.delete("q");
    return p.toString();
  })();
  const allWithSearch = s.all && searching;
  const winback = !winbackTo
    ? undefined
    : allWithSearch
      ? null
      : s.all
        ? `${winbackTo.base}&view=${encodeURIComponent(viewNoSearch)}&all=1`
        : s.ids.size <= winbackTo.max
          ? `${winbackTo.base}&view=${encodeURIComponent(viewNoSearch)}${[...s.ids].map((x) => `&d=${x}`).join("")}`
          : null;
  const remindTooMany = actions.remind ? (s.all ? actions.remind.allIds.length : n) > actions.remind.max : false;

  const panel = (() => {
    if (mode === "thank") {
      if (thankChecking) return <Waiting>Checking who can get a thank-you…</Waiting>;
      if (thankCheck.state === "refused") return <Refused message={thankCheck.message} onClose={() => setMode(null)} />;
      if (thankCheck.state !== "checked") return null;
      const c = thankCheck;
      const now = c.now ?? c.goesCount;
      return (
        <Ask title={c.goesCount === c.chosen ? `Thank the ${people(c.chosen).replace(/^1 donor$/, "chosen donor")}` : `Thank ${count(c.goesCount)} of the ${count(c.chosen)} chosen donors`}>
          <p className="mt-2 text-muted">
            A short personal email from <bdi>{charityName}</bdi>, sent by Givezy, with each donor&apos;s first name.{replyTo ? <> Replies go to <span className="[overflow-wrap:anywhere]">{replyTo}</span>.</> : null}
          </p>
          <Who goes={c.goes} goesCount={c.goesCount} left={c.left} leftCount={c.leftCount} verb="get it" />
          {c.goesCount > 0 && now < c.goesCount ? (
            <p className="mt-3 rounded-2xl bg-warning-soft p-3 text-[0.8125rem] text-warning">
              <strong className="text-navy">{now ? `${count(now)} can go now.` : "None can go now."}</strong> Givezy sends at most {THANKS_PER_HOUR} personal thank-yous an hour from your charity, so the first {count(now)} on the list get one and the other {count(c.goesCount - now)} don&apos;t. For a larger group, use Email donors.
            </p>
          ) : null}
          {c.goesCount > 0 && now > 0 ? (
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                startTransition(() => sendThanks(selectionForm({ body })));
              }}
            >
              <label className="block">
                <span className="text-sm font-semibold text-navy">Your thank-you</span>
                <textarea
                  name="body"
                  dir="auto"
                  required
                  maxLength={1000}
                  rows={4}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="mt-1 w-full rounded-control border-2 border-outline bg-surface px-3 py-2.5 text-sm leading-relaxed text-navy focus:border-brand"
                  aria-describedby="thank-hint"
                />
                <span id="thank-hint" className="mt-1 block text-xs text-muted">Up to 1 000 characters, plain text. They see their first name above it and your charity&apos;s name below.</span>
              </label>
              {thankState.fieldErrors?.body ? <p role="alert" className="text-danger">{thankState.fieldErrors.body}</p> : null}
              {/* Flagged, not blocked (Yehuda, 07/12/2026): mail apps turn a typed web address into a link. */}
              {mentionsWebAddress(body, ownHosts) ? <p role="status" className="rounded-card bg-warning-soft p-3 text-warning">{WEB_ADDRESS_FLAG}</p> : null}
              <div className="flex flex-wrap items-center gap-3">
                <button disabled={sending || !body.trim()} className={blueButton}>
                  {sending ? "Sending…" : `Yes, send ${now === 1 ? "1 thank-you" : `${count(now)} thank-yous`}`}
                </button>
                <button type="button" onClick={() => setMode(null)} className="px-2 py-2.5 font-medium text-brand underline">Not yet</button>
                <span className="text-xs text-muted">An email can&apos;t be called back once it&apos;s sent.</span>
              </div>
              {sending ? <p role="status" className="text-muted">Sending thank-yous, one at a time. Please wait…</p> : null}
              {thankState.message && !sending ? <p role="alert" className="text-danger">{thankState.message}</p> : null}
            </form>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <p className="text-navy">Nothing has been sent.</p>
              <button type="button" onClick={() => setMode(null)} className="px-2 py-2.5 font-medium text-brand underline">Back to your choice</button>
            </div>
          )}
        </Ask>
      );
    }
    if (mode === "email") {
      if (emailChecking) return <Waiting>Checking who can get an email…</Waiting>;
      if (emailCheck.state === "refused") return <Refused message={emailCheck.message} onClose={() => setMode(null)} />;
      if (emailCheck.state !== "checked") return null;
      const c = emailCheck;
      return (
        <Ask title={`Email the ${c.chosen === 1 ? "chosen donor" : `${count(c.chosen)} chosen donors`}`}>
          {c.leftCount ? (
            <p className="mt-3 rounded-2xl bg-warning-soft p-3 text-[0.8125rem] text-warning">
              <strong className="text-navy">{c.leftCount === c.chosen ? (c.chosen === 1 ? "They can't get it." : "None of them can get it.") : `${count(c.leftCount)} of the ${count(c.chosen)} can't get it.`}</strong> {c.leftSentence}
            </p>
          ) : null}
          <Who goes={c.goes} goesCount={c.goesCount} left={c.left} leftCount={c.leftCount} verb="gets it" />
          <p className="mt-3 text-xs text-muted">Nothing has been sent. Next you write the email and see it before it goes. Your choice stays ticked if you come back.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {c.goesCount && c.emailTo && actions.emailBase ? (
              <a href={`${actions.emailBase}${encodeURIComponent(c.emailTo)}`} className={blueButton}>Write an email to {people(c.goesCount)}</a>
            ) : null}
            <button type="button" onClick={() => setMode(null)} className="px-2 py-2.5 font-medium text-brand underline">Not yet</button>
          </div>
        </Ask>
      );
    }
    if (mode === "tag") {
      return (
        <Ask title={`Tag the ${n === 1 ? "chosen donor" : `${count(n)} chosen donors`}`}>
          <form
            className="mt-3 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              startTransition(() => sendTag(selectionForm({ name: tagName })));
            }}
          >
            <label className="block">
              <span className="text-sm font-semibold text-navy">Tag</span>
              <input
                name="name"
                dir="auto"
                required
                maxLength={40}
                list="bulk-tag-names"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                className="mt-1 block min-h-11 w-full rounded-control border-2 border-outline bg-surface px-3 text-sm text-navy focus:border-brand"
              />
              <datalist id="bulk-tag-names">{tagNames.map((t) => <option key={t} value={t} />)}</datalist>
              <span className="mt-1 block text-xs text-muted">{tagNames.length ? `A new tag, or one you use already: ${tagNames.slice(0, 6).join(", ")}${tagNames.length > 6 ? "…" : ""}.` : "For example Volunteer or Winter drive."} You can take it back for 30 minutes.</span>
            </label>
            {tagState.fieldErrors?.name ? <p role="alert" className="text-danger">{tagState.fieldErrors.name}</p> : null}
            <div className="flex flex-wrap items-center gap-3">
              <button disabled={tagging || !tagName.trim()} className={blueButton}>{tagging ? "Tagging…" : `Tag ${people(n)}`}</button>
              <button type="button" onClick={() => setMode(null)} className="px-2 py-2.5 font-medium text-brand underline">Not yet</button>
            </div>
            {tagging ? <p role="status" className="text-muted">Tagging, please wait…</p> : null}
            {tagState.message && !tagging ? <p role="alert" className="text-danger">{tagState.message}</p> : null}
          </form>
        </Ask>
      );
    }
    if (mode === "remind" && actions.remind) {
      const r = actions.remind;
      const target = s.all ? r.allIds.length : n;
      return (
        <Ask title="Remind to add their details">
          <p className="mt-2 text-muted">
            Each chosen donor gets one email from <bdi>{charityName}</bdi>, sent by Givezy, saying what is still needed for their s18A receipt and where to add it. You never see their ID or registration number. Anyone who had a message from you this week, turned off your emails or has added their details since is skipped.
          </p>
          {remindTooMany ? (
            <p className="mt-3 rounded-2xl bg-warning-soft p-3 text-[0.8125rem] text-warning">You can remind up to {count(r.max)} donors at a time. Nothing was sent. Narrow the list with a group, tag or search.</p>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={reminding}
                onClick={() => {
                  const f = new FormData();
                  for (const id of s.all ? r.allIds : s.ids) f.append("donor", id);
                  startTransition(() => sendRemind(f));
                }}
                className={blueButton}
              >
                {reminding ? "Sending…" : `Yes, remind ${people(target)}`}
              </button>
              <button type="button" onClick={() => setMode(null)} className="px-2 py-2.5 font-medium text-brand underline">Not yet</button>
              <span className="text-xs text-muted">An email can&apos;t be called back once it&apos;s sent.</span>
            </div>
          )}
          {reminding ? <p role="status" className="mt-2 text-muted">Sending reminders, please wait…</p> : null}
          {remindState.message && !reminding ? <p role={remindState.ok ? "status" : "alert"} className={`mt-2 ${remindState.ok ? "text-success" : "text-danger"}`}>{remindState.message}</p> : null}
        </Ask>
      );
    }
    return null;
  })();

  const actButton = (label: string, m: Mode, extra = "", off = false) => (
    <button type="button" disabled={busy || off} onClick={() => open(m)} aria-pressed={mode === m} className={`${whiteButton} ${mode === m ? "outline-3 outline-offset-2 outline-coral" : ""} ${extra}`}>
      {label}
    </button>
  );

  // While a panel is open the bar stops sticking, so a long panel never covers the list on a small screen.
  return (
    <div ref={panelRef} className={`order-last flex scroll-mt-4 scroll-mb-4 flex-col gap-3 lg:order-first ${mode ? "" : "sticky bottom-3 z-20 lg:bottom-auto lg:top-3"}`}>
      <div className="order-first flex flex-col gap-3 lg:order-last">{panel}</div>
      <section aria-label="Act on the chosen donors" className={`relative overflow-hidden rounded-card bg-brand p-4 text-white lg:flex lg:items-center lg:justify-between lg:gap-4 lg:px-5 ${mode ? "" : "shadow-[0_10px_30px_rgba(14,27,61,0.25)]"}`}>
        <span aria-hidden className="pointer-events-none absolute -bottom-16 -right-12 size-24 rounded-full border-[14px] border-coral lg:-left-10 lg:right-auto lg:-bottom-14" />
        <span aria-hidden className="pointer-events-none absolute -right-4 -top-5 size-11 rounded-full bg-honey" />
        <div className="relative z-10 flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
          <strong role="status" className="font-display text-xl font-extrabold">{count(n)} chosen</strong>
          {!s.all && s.total > n ? (
            <button type="button" onClick={() => s.setAll(true)} className="min-h-8 font-semibold text-white underline underline-offset-2">Choose all {count(s.total)} in this view</button>
          ) : null}
          <button type="button" onClick={() => { s.clear(); setMode(null); }} className="min-h-8 font-semibold text-white underline underline-offset-2">Clear</button>
        </div>
        <div className="relative z-10 mt-3 grid grid-cols-3 gap-2.5 lg:mt-0 lg:flex lg:flex-wrap lg:justify-end">
          {actions.thank ? actButton("Thank", "thank") : null}
          {actions.tag ? actButton("Tag", "tag") : null}
          {actions.check ? actButton("Email", "email", "", allWithSearch) : null}
          {winback !== undefined ? (
            winback ? (
              <a href={winback} className={`${whiteButton} col-span-3 lg:col-auto`}>Add to win-back journey</a>
            ) : allWithSearch ? null : (
              <span className="col-span-3 text-xs text-white lg:col-auto lg:max-w-48">Up to {winbackTo?.max} ticked by hand go to the win-back journey at a time. Choose all in this view to add more.</span>
            )
          ) : null}
          {allWithSearch && (actions.check || winbackTo) ? (
            <span className="col-span-3 text-xs text-white lg:col-auto lg:max-w-56">Email and win-back don&apos;t take a search along: take the search off, or tick donors one by one.</span>
          ) : null}
          {actions.remind ? actButton("Remind to add details", "remind", "col-span-3 lg:col-auto") : null}
        </div>
        <p className="relative z-10 mt-2.5 text-xs text-white/85 lg:hidden">Each chosen donor is checked again before anything is sent.</p>
      </section>
    </div>
  );
}

function Ask({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section role="alertdialog" aria-label="Please confirm" className="rounded-card border-2 border-honey bg-honey-soft p-4 text-sm text-navy sm:p-5">
      <h2 className="font-display text-xl font-extrabold text-indigo">{title}</h2>
      {children}
    </section>
  );
}

function Waiting({ children }: { children: React.ReactNode }) {
  return <p role="status" className="rounded-card border-2 border-border bg-surface p-4 text-sm text-muted">{children}</p>;
}

function Refused({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div role="alert" className="rounded-card bg-warning-soft p-4 text-sm text-warning">
      <p>{message}</p>
      <button type="button" onClick={onClose} className="mt-2 font-semibold text-brand underline">Back to your choice</button>
    </div>
  );
}

function Who({ goes, goesCount, left, leftCount, verb }: { goes: string[]; goesCount: number; left: { name: string; why: string }[]; leftCount: number; verb: string }) {
  const more = (shown: number, total: number) => (total > shown ? ` and ${count(total - shown)} more` : "");
  return (
    <ul className="mt-3 rounded-2xl border-2 border-border bg-surface">
      {goesCount ? (
        <li className="flex items-start gap-2.5 border-b border-border px-3 py-2.5 text-[0.8125rem] last:border-b-0">
          <span aria-hidden className="mt-px grid size-[1.375rem] shrink-0 place-items-center rounded-full bg-success-soft text-xs font-extrabold text-success">✓</span>
          <span>
            <b className="font-semibold">{goesCount > goes.length ? `${goes.join(", ")}${more(goes.length, goesCount)}` : goes.length > 1 ? `${goes.slice(0, -1).join(", ")} and ${goes[goes.length - 1]}` : goes[0]}</b> {goesCount === 1 ? verb : verb.replace(/^gets /, "get ")}.
          </span>
        </li>
      ) : null}
      {left.map((l, i) => (
        <li key={i} className="flex items-start gap-2.5 border-b border-border px-3 py-2.5 text-[0.8125rem] last:border-b-0">
          <span aria-hidden className="mt-px grid size-[1.375rem] shrink-0 place-items-center rounded-full bg-warning-soft text-xs font-extrabold text-warning">!</span>
          <span><b className="font-semibold">{l.name}</b>: {l.why}</span>
        </li>
      ))}
      {leftCount > left.length ? <li className="px-3 py-2.5 text-[0.8125rem] text-muted">And {count(leftCount - left.length)} more left out for the same reasons.</li> : null}
    </ul>
  );
}
