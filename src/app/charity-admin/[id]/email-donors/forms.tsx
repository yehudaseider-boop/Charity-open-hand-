"use client";

import { startTransition, useActionState, useState } from "react";
import { ActionForm } from "@/components/forms/action-form";
import { blueAction, field } from "@/components/dash";
import { APPEAL_BODY_MAX, APPEAL_SUBJECT_MAX, APPEALS_PER_MONTH } from "@/lib/charity/appeals-rules";
import { WEB_ADDRESS_FLAG, mentionsWebAddress } from "@/lib/charity/thank-you-note";
import { WEEKLY_LIMIT } from "@/lib/charity/weekly-limit-rule";
import type { FormState } from "@/lib/form";
import type { AppealCheck } from "./actions";

type Option = { value: string; label: string };

/**
 * Write an email to donors, see who it goes to, send yourself a test, then send. What's typed stays on
 * the page through every step and every refusal. Changing anything after checking means checking again.
 */
export function AppealForm({
  check,
  test,
  send,
  audiences,
  initialAudience,
  initialSubject = "",
  initialBody = "",
  fromGivy = false,
  draftId,
  ownHosts = [],
}: {
  check: (s: AppealCheck, f: FormData) => Promise<AppealCheck>;
  test: (s: FormState, f: FormData) => Promise<FormState>;
  send: (s: FormState, f: FormData) => Promise<FormState>;
  audiences: { group: string; options: Option[] }[];
  initialAudience: string;
  initialSubject?: string;
  initialBody?: string;
  /** A thank-you Givy prepared (24/11/2026): offered in donors' Givezy app too, ticked to start with. */
  fromGivy?: boolean;
  /** That draft's id: the server shows it in the app only with this, and removes the draft once it is sent. */
  draftId?: string;
  /** Givezy's own addresses (ownSiteHosts): links to these are safe, so they are not flagged. */
  ownHosts?: readonly string[];
}) {
  const [inApp, setInApp] = useState(fromGivy);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [audience, setAudience] = useState(initialAudience);
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const now = `${audience}\n${subject}\n${body}`;
  const safeCheck = async (prev: AppealCheck, f: FormData): Promise<AppealCheck> => {
    try {
      const r = await check(prev, f);
      if (r.state === "checked") setCheckedFor(now);
      return r;
    } catch {
      return { state: "refused", message: typeof navigator !== "undefined" && !navigator.onLine ? "You're offline. What you wrote is still here. Check again when you're back online." : "We couldn't check just now. What you wrote is still here. Please try again." };
    }
  };
  const [preview, runCheck, checking] = useActionState(safeCheck, { state: "idle" } as AppealCheck);
  const stale = preview.state === "checked" && checkedFor !== now;
  // A web address in the words is flagged before sending, not blocked (Yehuda, 07/12/2026): mail apps make it a link.
  const flagged = mentionsWebAddress(`${subject}\n${body}`, ownHosts);
  const fields = (f: FormData) => {
    f.set("subject", subject);
    f.set("body", body);
    f.set("audience", audience);
    if (fromGivy && draftId) f.set("draft", draftId);
    if (fromGivy && inApp) f.set("in_app", "yes");
  };
  const errors = preview.state === "refused" ? preview.fieldErrors ?? {} : {};

  return (
    <div className="space-y-4">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData();
            fields(f);
            startTransition(() => runCheck(f));
          }}
        >
          <div className="space-y-1">
            <label htmlFor="audience" className="block text-sm font-semibold text-navy">Who it goes to</label>
            <select id="audience" value={audience} onChange={(e) => setAudience(e.currentTarget.value)} className={`${field} w-full`}>
              {audiences.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </optgroup>
              ))}
            </select>
            {errors.audience ? <p role="alert" className="text-xs text-danger">{errors.audience}</p> : null}
          </div>
          <div className="space-y-1">
            <label htmlFor="subject" className="block text-sm font-semibold text-navy">Subject</label>
            <input id="subject" dir="auto" value={subject} onChange={(e) => setSubject(e.currentTarget.value)} maxLength={APPEAL_SUBJECT_MAX} aria-invalid={errors.subject ? true : undefined} className={`${field} w-full aria-invalid:border-danger`} />
            {errors.subject ? <p role="alert" className="text-xs text-danger">{errors.subject}</p> : <p className="text-xs text-muted">What donors see in their inbox. For example: Winter parcels, how you helped.</p>}
          </div>
          <div className="space-y-1">
            <label htmlFor="body" className="block text-sm font-semibold text-navy">Your message</label>
            <textarea id="body" dir="auto" rows={10} value={body} onChange={(e) => setBody(e.currentTarget.value)} maxLength={APPEAL_BODY_MAX} aria-invalid={errors.body ? true : undefined} className={`${field} w-full py-2.5 aria-invalid:border-danger`} />
            {errors.body ? (
              <p role="alert" className="text-xs text-danger">{errors.body}</p>
            ) : (
              <p className="text-xs text-muted">Plain text, up to 5 000 characters. Each donor sees &quot;Dear&quot; and their first name above it, your charity&apos;s name below it, and a link to stop these emails. Use real numbers only.</p>
            )}
          </div>
          {fromGivy ? (
            <label className="flex items-start gap-3 text-sm text-navy">
              <input type="checkbox" checked={inApp} onChange={(e) => setInApp(e.currentTarget.checked)} className="mt-0.5 h-6 w-6 shrink-0 accent-brand" />
              <span>
                <span className="font-semibold">Also show it in the Givezy app</span>
                <span className="block text-xs text-muted">Donors who use the app see it there too, as a message from you. Only donors who get the email, and no phone notification.</span>
              </span>
            </label>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button disabled={checking} className={`${blueAction} disabled:opacity-60`}>
              {checking ? "Checking…" : "Check who it goes to"}
            </button>
            {checking ? <p role="status" className="text-sm text-muted">Checking, please wait… Nothing is sent.</p> : null}
          </div>
        </form>

      {preview.state === "refused" ? <p role="alert" className="rounded-card bg-danger-soft p-3 text-sm text-danger">{preview.message}</p> : null}

      {preview.state === "checked" ? (
        <section aria-label="Who it goes to" className="space-y-3 rounded-card border-2 border-brand/40 bg-honey-soft p-4 text-sm sm:p-5">
          {stale ? (
            <p role="status" className="rounded-card bg-warning-soft p-3 text-warning">You changed something since you checked. Press Check who it goes to again before sending.</p>
          ) : (
            <>
              <p className="font-display text-lg font-bold text-indigo [overflow-wrap:anywhere]">
                {preview.count ? `${preview.label}: ${preview.count} ${preview.count === 1 ? "donor" : "donors"}.` : `${preview.label}: nobody to send it to.`}
              </p>
              {preview.names.length ? (
                <details className="rounded-control border-2 border-border bg-surface p-3">
                  <summary className="cursor-pointer font-semibold text-brand">See who it goes to</summary>
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-navy">
                    {preview.names.map((n, i) => <li key={i} dir="auto" className="[overflow-wrap:anywhere]">{n}</li>)}
                  </ul>
                  {preview.count > preview.names.length ? <p className="mt-2 text-xs text-muted">And {preview.count - preview.names.length} more. The Donors page lists everyone.</p> : null}
                </details>
              ) : null}
              {preview.stopped ? <p className="text-muted">{preview.stopped} more {preview.stopped === 1 ? "is" : "are"} left out because they asked not to get emails.</p> : null}
              {preview.thisWeek ? (
                <p className="text-muted">
                  {preview.thisWeek} more {preview.thisWeek === 1 ? "is" : "are"} left out because they already had a message from you this week. {WEEKLY_LIMIT}
                </p>
              ) : null}
              {preview.recordedOnly ? (
                <p className="text-muted">
                  {preview.recordedOnly} {preview.recordedOnly === 1 ? "donor who has" : "donors who have"} only given by EFT, cash or a file you imported {preview.recordedOnly === 1 ? "is" : "are"} left out for now: we&apos;re checking with our lawyer that we may email them for you.
                </p>
              ) : null}
              <p className="text-muted">Anyone who has already had {APPEALS_PER_MONTH} emails from you in the last 30 days is left out too, and counted after sending.</p>
              {flagged ? <p role="status" className="rounded-card bg-warning-soft p-3 text-warning">{WEB_ADDRESS_FLAG}</p> : null}
              <ActionForm action={async (s, f) => (fields(f), test(s, f))} submitLabel="Send me a test" pendingLabel="Sending the test…" />
              {preview.count ? (
                <ActionForm
                  action={async (s, f) => (fields(f), f.set("fingerprint", preview.fingerprint), send(s, f))}
                  submitLabel={`Send to ${preview.count} ${preview.count === 1 ? "donor" : "donors"}`}
                  pendingLabel="Sending… keep this page open"
                  confirm={`Send "${subject.trim()}" to ${preview.count} ${preview.count === 1 ? "donor" : "donors"}? Sent emails can't be called back.${flagged ? ` ${WEB_ADDRESS_FLAG}` : ""}`}
                  confirmLabel="Yes, send it"
                />
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}

export function ContinueForm({ action, waiting }: { action: (s: FormState, f: FormData) => Promise<FormState>; waiting: number }) {
  return <ActionForm action={action} submitLabel={`Send the rest (${waiting})`} pendingLabel="Sending… keep this page open" />;
}
