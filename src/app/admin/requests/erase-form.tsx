"use client";

import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/fields";
import type { FormState } from "@/lib/form";

/**
 * What is still to do before "Erase this person's information?" is asked (real-person pass 02/12/2026: it asked first,
 * then the browser's popup pointed at a box). Null when all is there. The server checks it all again.
 */
export function eraseStillToDo(formData: FormData): string | null {
  const email = String(formData.get("email") ?? "").trim();
  const again = String(formData.get("again") ?? "").trim();
  const fill = [email ? "" : "email address", again ? "" : "email address again"].filter(Boolean);
  const parts = [
    fill.length ? `Still to fill in: ${fill.join(", ")}.` : "",
    email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? "Check the email address: it isn't a full address." : "",
    email && again && email.toLowerCase() !== again.toLowerCase() ? "The two email addresses are not the same." : "",
    formData.get("checked") === "on" ? "" : "Still to tick: I have checked this is really the person.",
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/** Erase a guest donor by email. What was typed stays if something needs fixing. */
export function EraseByEmailForm({ action }: { action: (state: FormState, formData: FormData) => Promise<FormState> }) {
  return (
    <ActionForm action={action} submitLabel="Erase their information" confirm="Erase this person's information? This can't be undone." checkFirst={eraseStillToDo}>
      <TextField name="email" label="Email address" type="email" required />
      <TextField name="again" label="Email address again" type="email" required />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="checked" className="mt-1" />
        <span>I have checked this is really the person.</span>
      </label>
    </ActionForm>
  );
}

/** What is still to do before "Erase this donor's information?" is asked: the tick. Null when it is there. */
export function eraseRecordStillToDo(formData: FormData): string | null {
  return formData.get("checked") === "on" ? null : "Still to tick: I have checked this is really the person.";
}

/**
 * Erase one donor a charity recorded without an email, from that charity's donor page (Givezy's Admin only). Asked
 * first on the page; it can't be undone.
 */
export function EraseDonorRecordForm({ action }: { action: (state: FormState, formData: FormData) => Promise<FormState> }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Erase this donor"
      pendingLabel="Erasing…"
      confirm="Erase this donor's information? Their name, phone number and address go from Givezy and from this charity's records. This can't be undone."
      confirmLabel="Yes, erase it"
      checkFirst={eraseRecordStillToDo}
    >
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="checked" className="mt-1" />
        <span>I have checked this is really the person.</span>
      </label>
    </ActionForm>
  );
}
