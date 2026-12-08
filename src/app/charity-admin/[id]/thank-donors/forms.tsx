"use client";

import { useState } from "react";
import { ActionForm } from "@/components/forms/action-form";
import { TextArea } from "@/components/forms/fields";
import { WEB_ADDRESS_FLAG, mentionsWebAddress } from "@/lib/charity/thank-you-note";
import type { FormState } from "@/lib/form";

export function ThankYouForm({ action, defaultBody, confirm, ownHosts = [] }: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  defaultBody: string;
  confirm: string;
  /** Givezy's own addresses (ownSiteHosts): links to these are safe, so they are not flagged. */
  ownHosts?: readonly string[];
}) {
  // A web address in the words is flagged before sending, not blocked (Yehuda, 07/12/2026): mail apps make it a link.
  const [flagged, setFlagged] = useState(() => mentionsWebAddress(defaultBody, ownHosts));
  return (
    <ActionForm action={action} submitLabel="Send thank-you" pendingLabel="Sending…" confirm={flagged ? `${confirm} ${WEB_ADDRESS_FLAG}` : confirm} confirmLabel="Yes, send it">
      <div className="space-y-3" onInput={(e) => {
        const t = e.target as HTMLTextAreaElement;
        if (t.name === "body") setFlagged(mentionsWebAddress(t.value, ownHosts));
      }}>
        <TextArea name="body" label="Your thank-you" required rows={5} maxLength={1000} defaultValue={defaultBody} hint="Up to 1 000 characters. Plain text. Each donor sees their own first name above it, and nothing about other donors." />
        {flagged ? <p role="status" className="rounded-card bg-warning-soft p-3 text-sm text-warning">{WEB_ADDRESS_FLAG}</p> : null}
      </div>
    </ActionForm>
  );
}

export function SendRestForm({ action, confirm }: { action: (s: FormState, f: FormData) => Promise<FormState>; confirm: string }) {
  return <ActionForm action={action} submitLabel="Send the rest" pendingLabel="Sending…" confirm={confirm} confirmLabel="Yes, send the rest" />;
}
