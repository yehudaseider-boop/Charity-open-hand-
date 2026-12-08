"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, useState } from "react";
import { initialFormState, type FormState } from "@/lib/form";

/** Exported for tests only: lets a test give a field the server's answer without a real form. */
export const FormStateContext = createContext<FormState>(initialFormState);

/**
 * A form wired to a server action, showing its result and field errors.
 *
 * The action is dispatched manually rather than through <form action>,
 * because React clears a form after an action runs: someone who made one
 * mistake would lose everything they typed.
 */
const PRIMARY = "pressable inline-flex min-h-11 items-center rounded-control bg-brand px-4 text-sm font-semibold text-brand-contrast disabled:opacity-60";
const DANGER_QUIET = "inline-flex min-h-11 items-center rounded-control border-2 border-danger/40 bg-surface px-4 text-sm font-semibold text-danger hover:border-danger disabled:opacity-60";
const DANGER_SOLID = "pressable inline-flex min-h-11 items-center rounded-control bg-danger px-4 text-sm font-semibold text-white disabled:opacity-60";

export function ActionForm({
  action,
  submitLabel,
  pendingLabel = "Saving…",
  children,
  className = "",
  confirm,
  confirmLabel,
  resetOnSuccess = false,
  checkFirst,
  tone = "primary",
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  submitLabel: string;
  /** What the button says while it works: "Sending…", "Uploading…". */
  pendingLabel?: string;
  children?: React.ReactNode;
  className?: string;
  /**
   * Ask the person to confirm before sending, on the page (for actions that can't be taken back). A function words the
   * question from what was filled in (06/12/2026: a correction lists each change it will make).
   */
  confirm?: string | ((formData: FormData) => string);
  /** The confirming button's words; default "Yes, " and the submit label. */
  confirmLabel?: string;
  /**
   * How the button looks (design pass, 08/12/2026): "primary" is the blue button; "danger" is for taking something
   * away (removing a person): a quiet red outline, and a solid red "Yes, remove" once confirmed. Looks only.
   */
  tone?: "primary" | "danger";
  /** Clear the form after a successful submit (e.g. uploads). */
  resetOnSuccess?: boolean;
  /**
   * Checked on the page before anything is asked or sent: what is still to do ("Still to tick: …"), or null. With it,
   * the browser's own popups are off, so the page says it in its own words (real-person pass 02/12/2026).
   */
  checkFirst?: (formData: FormData) => string | null;
}) {
  // A dropped connection or a server error stays on this form, with everything typed kept: it never
  // throws the whole page away. Next's own redirects (after a save) still go through.
  const safeAction = async (prev: FormState, formData: FormData): Promise<FormState> => {
    try {
      return await action(prev, formData);
    } catch (e) {
      return { ok: false, message: connectionTroubleMessage(e) };
    }
  };
  const [state, dispatch, pending] = useActionState(safeAction, initialFormState);
  const formRef = useRef<HTMLFormElement>(null);
  // The filled-in form, held while the person confirms.
  const [asking, setAsking] = useState<FormData | null>(null);
  // What is still to do before the form can be asked about or sent (checkFirst).
  const [stillToDo, setStillToDo] = useState<string | null>(null);
  // The question was worded from the form, and the form changed while it was open: it is asked again.
  const [askedAgain, setAskedAgain] = useState(false);
  // Yes is off for a moment after asking again, so a double click can't send changes nobody read.
  const [holdYes, setHoldYes] = useState(false);
  const againRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!holdYes) return;
    againRef.current?.focus();
    const t = setTimeout(() => setHoldYes(false), ASK_AGAIN_HOLD_MS);
    return () => clearTimeout(t);
  }, [holdYes, asking]);

  useEffect(() => {
    if (resetOnSuccess && state.ok) formRef.current?.reset();
  }, [state, resetOnSuccess]);

  // After a refusal, take the person to the first thing to fix (on a long form it may be far above).
  useEffect(() => {
    if (!state.fieldErrors) return;
    const first = formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]");
    first?.focus();
    first?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state]);

  return (
    <FormStateContext value={state}>
      <form
        ref={formRef}
        // Our own plain-words checks run (on the server, shown by each field). Forms that ask first keep
        // the browser's quick checks, so nothing is confirmed that would then be refused.
        noValidate={!confirm || Boolean(checkFirst)}
        // While it asks, a form that sits in a row (Remove beside a name) takes the whole row, so the question wraps
        // under it at the row's width instead of running off the side of a phone.
        className={`space-y-3 has-[[role=alertdialog]]:basis-full ${className}`}
        onSubmit={(e) => {
          e.preventDefault();
          const formData = new FormData(e.currentTarget);
          const missing = checkFirst ? checkFirst(formData) : null;
          setStillToDo(missing);
          if (missing) return;
          if (confirm) {
            setAskedAgain(false);
            setAsking(formData);
            return;
          }
          startTransition(() => dispatch(formData));
        }}
      >
        {children}
        {stillToDo ? (
          <p role="alert" className="text-sm font-medium text-danger">{stillToDo}</p>
        ) : null}
        {asking ? (
          <div role="alertdialog" aria-label="Please confirm" className="w-full min-w-0 space-y-3 rounded-card border-2 border-honey bg-honey-soft p-4 text-sm [overflow-wrap:anywhere]">
            {askedAgain ? (
              <p ref={againRef} role="alert" tabIndex={-1} className="font-semibold text-warning outline-none">
                You changed the form while this was open, so here is the question again.
              </p>
            ) : null}
            <p className="whitespace-pre-line font-medium text-navy">{typeof confirm === "function" ? confirm(asking) : confirm}</p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                autoFocus
                disabled={holdYes}
                onClick={() => {
                  // What is in the form now, in case something was edited while the question was open.
                  const now = formRef.current ? new FormData(formRef.current) : asking;
                  const next = afterYes({ confirm, checkFirst, asked: asking, now });
                  setAskedAgain(next.kind === "ask-again");
                  if (next.kind === "still-to-do") {
                    setAsking(null);
                    setStillToDo(next.message);
                    return;
                  }
                  if (next.kind === "ask-again") {
                    setAsking(next.formData);
                    setHoldYes(true);
                    return;
                  }
                  setAsking(null);
                  startTransition(() => dispatch(next.formData));
                }}
                className={tone === "danger" ? DANGER_SOLID : PRIMARY}
              >
                {confirmLabel ?? `Yes, ${submitLabel.charAt(0).toLowerCase()}${submitLabel.slice(1)}`}
              </button>
              <button type="button" onClick={() => (setAsking(null), setAskedAgain(false), setHoldYes(false))} className="inline-flex min-h-11 items-center px-2 font-medium text-brand underline">
                Not yet
              </button>
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button
            disabled={pending}
            hidden={Boolean(asking)}
            className={tone === "danger" ? DANGER_QUIET : PRIMARY}
          >
            {pending ? pendingLabel : submitLabel}
          </button>
          {pending ? (
            <p role="status" className="text-sm text-muted">{pendingLabel.replace(/…$/, "")}, please wait…</p>
          ) : null}
          {state.message && !pending ? (
            <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-success" : "text-danger"}`}>
              {state.message}
            </p>
          ) : null}
        </div>
      </form>
    </FormStateContext>
  );
}

/**
 * What pressing Yes sends (06/12/2026). A question with fixed words sends the form as it is now, as before. A question
 * worded from the form (a correction listing each change) sends only what it listed: if the form was edited while it
 * was open and the question would now say something else, it is asked again with the new words, and nothing is sent.
 * Exported for tests.
 */
/** How long Yes stays off after a question is asked again (afterYes). */
export const ASK_AGAIN_HOLD_MS = 1000;

export function afterYes(a: {
  confirm: string | ((formData: FormData) => string) | undefined;
  checkFirst?: (formData: FormData) => string | null;
  asked: FormData;
  now: FormData;
}): { kind: "send"; formData: FormData } | { kind: "ask-again"; formData: FormData } | { kind: "still-to-do"; message: string } {
  if (typeof a.confirm !== "function") return { kind: "send", formData: a.now };
  if (a.confirm(a.now) === a.confirm(a.asked)) return { kind: "send", formData: a.now };
  const missing = a.checkFirst ? a.checkFirst(a.now) : null;
  if (missing) return { kind: "still-to-do", message: missing };
  return { kind: "ask-again", formData: a.now };
}

/**
 * What a form says when its action never reached Givezy (offline, or the server failed): what happened, that what was
 * typed is kept, and what to do now. Next's own redirects and not-founds are passed on, never swallowed.
 */
export function connectionTroubleMessage(e: unknown, opts: { nothingTyped?: boolean; nothingChanged?: boolean } = {}): string {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  // An admin button that changes a record (Admin, Payments, 02/12/2026): offline, nothing reached us, so nothing changed.
  if (opts.nothingChanged) {
    return offline
      ? "You're offline, so nothing was changed. Press it again when you're back online."
      : "We couldn't reach Givezy, so this may not have gone through. Refresh the page to see where it stands, then try again.";
  }
  // A button with nothing to type (Undo, Remove, Stop emails) says nothing about typing (21/11/2026).
  const kept = opts.nothingTyped ? "" : " What you typed is still here.";
  return offline
    ? `You're offline, so this wasn't sent.${kept} Check your connection and try again.`
    : `We couldn't reach Givezy, so this may not have gone through.${kept} Please try again in a moment.`;
}

/** For forms that manage their own action state but reuse the field components. */
export function FormStateProvider({ state, children }: { state: FormState; children: React.ReactNode }) {
  return <FormStateContext value={state}>{children}</FormStateContext>;
}

export function useFieldError(name: string): string | undefined {
  return useContext(FormStateContext).fieldErrors?.[name];
}
