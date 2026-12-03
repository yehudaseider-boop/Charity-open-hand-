"use client";

import { useEffect, useRef, useState } from "react";
import { ActionForm, useFieldError } from "@/components/forms/action-form";
import { FileField } from "@/components/forms/fields";
import { PROOF_COVER_ADVICE, PROOF_KINDS } from "@/lib/charity/gift-proof";
import type { FormState } from "@/lib/form";
import { formatRand } from "@/lib/money";

/** The file picker for proof, with what to send and what to cover first. Used on the proof page and when recording. */
export function ProofFileField({ label = "Proof that it came in", optional = false }: { label?: string; optional?: boolean }) {
  return (
    <div className="space-y-2">
      <FileField
        name="proof"
        label={label}
        accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
        required={!optional}
        hint={`A PDF or a photo (JPG or PNG) of ${PROOF_KINDS}, up to 4 MB.${optional ? " You can also add it later." : ""}`}
      />
      <p className="rounded-control bg-honey-soft p-3 text-sm text-navy">{PROOF_COVER_ADVICE}</p>
    </div>
  );
}

/** More gifts than this and the list scrolls in its own box. */
const LONG_LIST = 6;

export type ChoosableGift = { id: string; donorName: string; date: string; amountCents: number; method: string; reference: string | null; note: string | null };

/**
 * One document for one or more gifts recorded by hand: choose the file, then tick the gifts it is proof for (a month's
 * bank statement can cover many). Gifts opened from a link (?gift=) start ticked.
 */
export function AddProofForm({ action, gifts, preselected }: { action: (s: FormState, f: FormData) => Promise<FormState>; gifts: ChoosableGift[]; preselected: string[] }) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(preselected.filter((id) => gifts.some((g) => g.id === id))));
  const all = chosen.size === gifts.length;
  const long = gifts.length > LONG_LIST;
  // A gift opened from a link starts ticked: in a long list, show it inside the box (only the box scrolls, not the page).
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const box = list.current;
    const first = box?.querySelector<HTMLElement>("li:has(input:checked)");
    if (box && first && box.scrollHeight > box.clientHeight) box.scrollTop = Math.max(0, first.offsetTop - 8);
    // Only when the page opens: later ticks are where the person is already looking.
  }, []);
  const total = gifts.filter((g) => chosen.has(g.id)).reduce((t, g) => t + g.amountCents, 0);
  return (
    <ActionForm action={action} submitLabel={chosen.size > 1 ? `Add proof for ${chosen.size} gifts` : "Add proof"} pendingLabel="Uploading…">
      <ProofFileField />
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Which gifts is it proof for?</legend>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-muted" aria-live="polite">{chosen.size ? `${chosen.size} chosen, ${formatRand(total)}` : "None chosen yet"}</p>
          <button
            type="button"
            onClick={() => setChosen(all ? new Set() : new Set(gifts.map((g) => g.id)))}
            className="inline-flex min-h-11 items-center px-1 font-semibold text-brand underline"
          >
            {all ? "Clear all" : `Choose all ${gifts.length}`}
          </button>
        </div>
        {/* A long list scrolls inside its own box, so the Add proof button stays close (break-it pass 03/12/2026: with
            many gifts it sat far below). */}
        {long ? <p className="text-sm text-muted">Scroll the list to see all {gifts.length} gifts.</p> : null}
        {/* No overscroll-contain (review 03/12/2026): at the end of the list a swipe carries on down the page, so a thumb
            that lands on the box on a phone is never stuck. */}
        <ul ref={list} className={`relative divide-y divide-border rounded-control border-2 border-border${long ? " max-h-[26rem] overflow-y-auto" : ""}`}>
          {gifts.map((g) => (
            <li key={g.id}>
              <label className="flex cursor-pointer items-start gap-3 p-3 text-sm has-checked:bg-brand-soft">
                <input
                  type="checkbox"
                  name="gift"
                  value={g.id}
                  checked={chosen.has(g.id)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.currentTarget.checked) next.add(g.id);
                    else next.delete(g.id);
                    setChosen(next);
                  }}
                  className="mt-1 size-4 shrink-0"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 font-semibold text-indigo [overflow-wrap:anywhere]" dir="auto">{g.donorName}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-indigo">{formatRand(g.amountCents)}</span>
                  </span>
                  <span className="text-muted [overflow-wrap:anywhere]">
                    {g.date} · {g.method}
                    {g.reference ? <> · Ref <bdi>{g.reference}</bdi></> : null}
                  </span>
                  {g.note ? <span className="mt-1 text-warning">Givezy didn&apos;t accept the proof you added: <bdi>{g.note}</bdi></span> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <GiftError />
      </fieldset>
    </ActionForm>
  );
}

function GiftError() {
  const error = useFieldError("gift");
  return error ? <p role="alert" className="text-sm text-danger">{error}</p> : null;
}

/** Remove a document (the wrong file). Asked first on the page. */
export function RemoveProofForm({ action, fileName }: { action: (s: FormState, f: FormData) => Promise<FormState>; fileName: string }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Remove this document"
      pendingLabel="Removing…"
      confirm={`Remove "${fileName}"? The gifts it covers wait for proof again before they go on s18A receipts. This can't be undone, but you can add the right document.`}
      confirmLabel="Yes, remove it"
    />
  );
}
