"use client";

import { ActionForm } from "@/components/forms/action-form";
import { TextArea } from "@/components/forms/fields";
import type { FormState } from "@/lib/form";
import { checkNotAcceptedNote } from "@/lib/charity/gift-proof";

export function VoidForm({ action }: { action: (state: FormState, formData: FormData) => Promise<FormState> }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Withdraw receipt"
      confirm="Withdraw this receipt? The donor can no longer download it, and is emailed to say so. It stays on record."
    >
      <TextArea name="reason" label="Reason (kept on record)" required rows={2} minLength={5} maxLength={2000} hint="At least 5 characters." />
    </ActionForm>
  );
}

export function SignOffForm({ action, count, total }: { action: (s: FormState, f: FormData) => Promise<FormState>; count: number; total: string }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Checked: send the receipts"
      pendingLabel="Issuing receipts…"
      confirm={`Issue ${count} s18A ${count === 1 ? "receipt" : "receipts"} (${total}) and email them to the donors? Issued receipts can only be withdrawn one by one.`}
      confirmLabel="Yes, issue them"
    />
  );
}

export function SendBackForm({ action }: { action: (s: FormState, f: FormData) => Promise<FormState> }) {
  return (
    <ActionForm action={action} submitLabel="Send back to the charity" pendingLabel="Sending back…">
      <TextArea name="reason" label="Why (the charity sees this)" required rows={2} minLength={5} maxLength={300} hint="At least 5 characters." />
    </ActionForm>
  );
}

/** Givezy doesn't accept a proof document, with a short note the charity sees (02/12/2026). */
export function NotAcceptProofForm({ action }: { action: (s: FormState, f: FormData) => Promise<FormState> }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Mark not accepted"
      pendingLabel="Saving…"
      confirm="Mark this document not accepted? Its gifts wait for proof again, and this list goes back to the charity with your note."
      confirmLabel="Yes, not accepted"
      // Our own words, not the browser's popup, for an empty note (break-it pass 03/12/2026); the server checks again.
      checkFirst={(f) => {
        const checked = checkNotAcceptedNote(String(f.get("note") ?? ""));
        return checked.ok ? null : `${checked.message}.`;
      }}
    >
      <TextArea name="note" label="Why (the charity sees this)" required rows={2} minLength={1} maxLength={300} hint="For example: the amount on the slip doesn't match the gift." />
    </ActionForm>
  );
}

export function FinishForm({ action }: { action: (s: FormState, f: FormData) => Promise<FormState> }) {
  return <ActionForm action={action} submitLabel="Finish" pendingLabel="Finishing…" />;
}

export function EmailArrivedForm({ action }: { action: (s: FormState, f: FormData) => Promise<FormState> }) {
  return (
    <ActionForm
      action={action}
      submitLabel="It arrived"
      pendingLabel="Saving…"
      confirm="Has the donor confirmed they have this receipt? It will be marked emailed and never sent again."
      confirmLabel="Yes, it arrived"
    />
  );
}

export function EmailSendAgainForm({ action }: { action: (s: FormState, f: FormData) => Promise<FormState> }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Send again"
      pendingLabel="Saving…"
      confirm="Has the donor confirmed they did not get it? The receipt will be emailed again the next time Finish runs. If the first copy turns up late, they get two."
      confirmLabel="Yes, send it again"
    />
  );
}

/** The email telling a donor their s18A receipt was withdrawn, sent again (02/12/2026). */
export function WithdrawalEmailAgainForm({ action, mayHaveGone }: { action: (s: FormState, f: FormData) => Promise<FormState>; mayHaveGone: boolean }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Send the email again"
      pendingLabel="Sending…"
      confirm={
        mayHaveGone
          ? "Has the donor confirmed they didn't get it? If the first email turns up late, they get two."
          : "Send the email telling the donor this s18A receipt was withdrawn?"
      }
      confirmLabel="Yes, send it"
    />
  );
}

export function MarkStoppedForm({ action }: { action: (s: FormState, f: FormData) => Promise<FormState> }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Mark as stopped"
      pendingLabel="Marking…"
      confirm="Mark this send as stopped? Receipts already sent stay sent. Then use Finish to make the missing PDFs and send the emails. Nothing is sent twice."
      confirmLabel="Yes, mark it stopped"
    />
  );
}
