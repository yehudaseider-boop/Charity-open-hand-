"use client";

import { startTransition, useActionState, useState } from "react";
import { ActionForm, useFieldError } from "@/components/forms/action-form";
import { DateField, SelectField, TextField } from "@/components/forms/fields";
import { RECORDED_METHODS, MAX_IMPORT_BYTES } from "@/lib/charity/recorded-gifts";
import type { FormState } from "@/lib/form";
import { formatRand } from "@/lib/money";
import type { ImportPreview } from "./record-actions";
import { blueAction, field } from "@/components/dash";
import { decodeCsvBytes } from "@/lib/csv-file";
import { ProofFileField } from "./proof-forms";

const methods = Object.entries(RECORDED_METHODS).map(([value, label]) => ({ value, label }));

/** One gift typed in: when, how much, how it came in, who gave it, and their s18A details if they want a receipt. */
export function RecordGiftForm({
  action,
  today,
  campaigns,
  canReceipt,
  proofNote = null,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  today: string;
  campaigns: { value: string; label: string }[];
  canReceipt: boolean;
  /** Set when this person doesn't add proof (a Givezy admin, decision 8): shown instead of the file field. */
  proofNote?: string | null;
}) {
  const [donorType, setDonorType] = useState("individual");
  const [wants, setWants] = useState(false);
  return (
    <ActionForm action={action} submitLabel="Record this gift" pendingLabel="Recording…">
      <fieldset className="space-y-3">
        <legend className="font-display text-lg font-bold text-indigo">The gift</legend>
        <DateField name="date" label="Date it came in" required defaultValue={today} />
        <TextField name="amount" label="Amount (R)" required inputMode="decimal" hint="For example 1250 or 1250.00" maxLength={20} />
        <SelectField name="method" label="How it came in" required options={methods} defaultValue="eft" />
        {campaigns.length ? <SelectField name="campaign_id" label="Campaign" options={[{ value: "", label: "No campaign" }, ...campaigns]} defaultValue="" /> : null}
        <TextField name="reference" label="Reference" hint="The bank reference or your own. It stops the same gift being recorded twice." maxLength={100} />
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="font-display text-lg font-bold text-indigo">Who gave it</legend>
        <div className="space-y-1">
          <label htmlFor="donor_type" className="block text-sm font-semibold">Donor</label>
          <select id="donor_type" name="donor_type" value={donorType} onChange={(e) => setDonorType(e.currentTarget.value)} className={`${field} w-full`}>
            <option value="individual">A person</option>
            <option value="company">A company</option>
            <option value="trust">A trust</option>
          </select>
        </div>
        {donorType === "individual" ? (
          <>
            <TextField name="first_name" label="First name" required maxLength={80} autoDirection />
            <TextField name="last_name" label="Surname" required maxLength={80} autoDirection />
          </>
        ) : (
          <>
            <TextField name="organisation_name" label="Registered name" required maxLength={200} autoDirection />
            <TextField name="registration_number" label="Registration number" required={wants} maxLength={40}
              hint={donorType === "trust" ? "The trust number, for example IT1234/2015." : "The CIPC number, for example 2015/123456/07."} />
          </>
        )}
        <TextField name="email" label="Email" type="email" required={wants} maxLength={254}
          hint={wants ? "Their s18A receipt is emailed here." : "Needed only if they want an s18A receipt."} />
        <TextField name="phone" label="Phone" type="tel" maxLength={20} />
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="font-display text-lg font-bold text-indigo">s18A receipt</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="wants_18a" checked={wants} onChange={(e) => setWants(e.currentTarget.checked)} className="mt-1" />
          <span>They want an s18A receipt for this gift. It goes on their one receipt for the tax year, with their other gifts to you.</span>
        </label>
        {wants && !canReceipt ? (
          <p className="rounded-card bg-warning-soft p-3 text-sm text-warning">Your charity can&apos;t issue s18A receipts through Givezy yet (it needs confirmed s18A approval and a signed receipting mandate). The gift is kept with this choice for when it can.</p>
        ) : null}
        {wants ? (
          <>
            {donorType === "individual" ? (
              <TextField name="id_number" label="SA ID number" required inputMode="numeric" hint="13 digits. SARS needs it to report the s18A receipt." maxLength={20} />
            ) : null}
            <TextField name="tax_reference" label="Income tax number" required inputMode="numeric" maxLength={20} hint="10 digits. It has to be on the s18A receipt, so a gift without it can't go on one." />
            <TextField name="address_line1" label="Street address" required maxLength={200} />
            <TextField name="address_line2" label="Address line 2" maxLength={200} />
            <TextField name="suburb" label="Suburb" maxLength={80} />
            <TextField name="city" label="City or town" required maxLength={80} />
            <TextField name="postal_code" label="Postal code" required inputMode="numeric" maxLength={4} />
          </>
        ) : null}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="font-display text-lg font-bold text-indigo">Proof</legend>
        {proofNote ? (
          <p className="text-sm text-muted">{proofNote}</p>
        ) : (
          <>
            <p className="text-sm text-muted">
              {wants
                ? "A gift recorded by hand goes on an s18A receipt only once you add proof that the money came in."
                : "Proof is needed only for gifts that go on an s18A receipt, but you can keep it here for your records."}
            </p>
            <ProofFileField optional />
          </>
        )}
      </fieldset>
    </ActionForm>
  );
}

/**
 * Import a CSV file: choose it, check it (nothing is written), see what would be recorded and what is wrong,
 * then confirm and import. The file never leaves the browser until "Check the file".
 */
export function ImportGiftsForm({
  check,
  importAction,
  proofNote = null,
}: {
  check: (s: ImportPreview, f: FormData) => Promise<ImportPreview>;
  importAction: (s: FormState, f: FormData) => Promise<FormState>;
  /** Set when this person doesn't add proof (a Givezy admin, decision 8): shown instead of the proof part. */
  proofNote?: string | null;
}) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [method, setMethod] = useState("eft");
  const [readError, setReadError] = useState<string | null>(null);
  const safeCheck = async (prev: ImportPreview, f: FormData): Promise<ImportPreview> => {
    try {
      return await check(prev, f);
    } catch {
      return { state: "refused", message: typeof navigator !== "undefined" && !navigator.onLine ? "You're offline, so the file wasn't checked. Your file is still chosen: try again when you're back online." : "We couldn't reach Givezy to check the file. Nothing was imported. Please try again in a moment." };
    }
  };
  const [preview, runCheck, checking] = useActionState(safeCheck, { state: "idle" } as ImportPreview);

  const choose = (file: File | undefined) => {
    setReadError(null);
    setText("");
    if (!file) return;
    if (file.size === 0) return setReadError("This file is empty. Choose the CSV you saved from your spreadsheet.");
    if (file.size > MAX_IMPORT_BYTES) return setReadError("This file is over 1 MB. Split it into smaller files and import them one at a time.");
    if (!/\.(csv|txt)$/i.test(file.name)) return setReadError("Choose a CSV file. In Excel: File, Save as, CSV (comma delimited).");
    setFileName(file.name);
    const reader = new FileReader();
    // Read as bytes: a CSV from Excel on Windows is often Windows-1252, not UTF-8 (André, Zoë). decodeCsvBytes picks.
    reader.onload = () => {
      const text = reader.result instanceof ArrayBuffer ? decodeCsvBytes(reader.result) : "";
      // An empty sheet saved as "CSV UTF-8" is 3 invisible bytes, not 0: say so the same way.
      if (!text.replace(/^\uFEFF/, "").trim()) return setReadError("This file is empty. Choose the CSV you saved from your spreadsheet.");
      setText(text);
    };
    reader.onerror = () => setReadError("We couldn't read this file. Save it again as CSV and choose it again.");
    reader.readAsArrayBuffer(file);
  };

  return (
    <div className="space-y-4">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData();
          f.set("text", text);
          f.set("method", method);
          startTransition(() => runCheck(f));
        }}
      >
        <div className="space-y-1">
          <label htmlFor="file" className="block text-sm font-semibold">CSV file</label>
          <input id="file" type="file" accept=".csv,text/csv,.txt" onChange={(e) => choose(e.currentTarget.files?.[0])} className="block w-full text-sm file:mr-3 file:rounded-control file:border-0 file:bg-brand-soft file:px-3 file:py-2 file:text-indigo" />
          {readError ? <p role="alert" className="text-sm text-danger">{readError}</p> : null}
        </div>
        <div className="space-y-1">
          <label htmlFor="method" className="block text-sm font-semibold">How these gifts came in</label>
          <select id="method" value={method} onChange={(e) => setMethod(e.currentTarget.value)} className={`${field} w-full`}>
            {methods.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
          <p className="text-xs text-muted">Used where a row has no Method column of its own.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={!text || checking} className={`${blueAction} disabled:opacity-60`}>
            {checking ? "Checking…" : "Check the file"}
          </button>
          {checking ? <p role="status" className="text-sm text-muted">Checking, please wait… Nothing is recorded yet.</p> : null}
        </div>
      </form>

      {preview.state === "refused" ? <p role="alert" className="rounded-card bg-danger-soft p-3 text-sm text-danger">{preview.message}</p> : null}

      {preview.state === "checked" ? (
        <section aria-label="What would be recorded" className="space-y-3 rounded-card border-2 border-border bg-honey-soft/40 p-4 text-sm sm:p-5">
          <p className="font-display text-lg font-bold text-indigo">
            {preview.good ? `${preview.good} ${preview.good === 1 ? "gift" : "gifts"} ready to record, ${formatRand(preview.totalCents)} in all.` : "No gift in this file can be recorded yet."}
            {preview.bad ? ` ${preview.bad} ${preview.bad === 1 ? "row needs" : "rows need"} fixing and will be left out.` : ""}
          </p>
          {preview.warnings.map((w, i) => <p key={i} className="rounded-card bg-warning-soft p-3 text-warning">{w}</p>)}
          {preview.unknownColumns.length ? <p className="text-muted">Columns we didn&apos;t use: {preview.unknownColumns.join(", ")}.</p> : null}
          {preview.problems.length ? (
            <details open={preview.good === 0}>
              <summary className="cursor-pointer font-semibold text-brand hover:underline">Rows to fix ({preview.bad})</summary>
              <ul className="mt-2 space-y-1">
                {preview.problems.map((p) => (
                  <li key={p.line}><span className="font-medium">Row {p.line}:</span> {p.messages.map((m) => m.replace(/\.$/, "")).join(". ")}.</li>
                ))}
              </ul>
              {preview.bad > preview.problems.length ? <p className="mt-1 text-muted">And {preview.bad - preview.problems.length} more.</p> : null}
            </details>
          ) : null}
          {preview.good ? (
            <ActionForm action={importAction} submitLabel={`Import ${preview.good} ${preview.good === 1 ? "gift" : "gifts"}`} pendingLabel="Importing…">
              <input type="hidden" name="text" value={text} />
              <input type="hidden" name="fingerprint" value={preview.fingerprint} />
              <input type="hidden" name="method" value={method} />
              <input type="hidden" name="file_name" value={fileName} />
              <label className="flex items-start gap-2">
                <input type="checkbox" name="confirm" className="mt-1" />
                <span>
                  These gifts came in to our charity. Our donors gave us these details, and we may share them with Givezy to record the gifts and send their s18A receipts.
                  We won&apos;t issue our own s18A receipt for these gifts.
                </span>
              </label>
              <ConfirmError />
              {proofNote ? <p className="text-muted">{proofNote}</p> : (
              <details className="rounded-control border-2 border-border bg-surface p-3">
                <summary className="cursor-pointer font-semibold text-brand">Add one proof document for all of these (optional)</summary>
                <div className="mt-3 space-y-2">
                  <p className="text-muted">
                    For example the bank statement these gifts are on. Gifts for s18A receipts go on them only once they have proof. You can also add proof
                    afterwards, one document for any of your gifts. If your files are large, import first and add proof afterwards.
                  </p>
                  <ProofFileField label="Proof for these gifts" optional />
                </div>
              </details>
              )}
            </ActionForm>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function ConfirmError() {
  const error = useFieldError("confirm");
  return error ? <p role="alert" className="text-xs text-danger">{error}</p> : null;
}

/**
 * What "Remove" asks first. A gift from a donor recorded without an email takes their record with it, and with it the
 * charity's notes, tags and follow-ups about them; recorded again, they start as a new donor (review 04/12/2026).
 */
export function removeGiftsQuestion(gifts: number, noEmail = 0): string {
  const what = `Remove ${gifts === 1 ? "this gift" : `all ${gifts} gifts from this file`}? ${gifts === 1 ? "It" : "They"} will no longer count in your totals or on any s18A receipt.`;
  if (noEmail <= 0) return `${what} This can't be undone, but you can record or import ${gifts === 1 ? "it" : "them"} again.`;
  const whose =
    gifts === 1
      ? "This donor has no email, so their record goes too, with your notes, tags and follow-ups about them."
      : noEmail === 1
        ? "One of these donors has no email, so their record goes too, with your notes, tags and follow-ups about them."
        : `${noEmail} of these donors have no email, so their records go too, with your notes, tags and follow-ups about them.`;
  const again = gifts === 1 ? "If you record the gift again, they start as a new donor." : `If you import them again, ${noEmail === 1 ? "that donor starts" : "those donors start"} as new.`;
  return `${what} ${whose} This can't be undone. ${again}`;
}

/** Remove one recorded gift, or a whole import. Asked first on the page: it can't be undone. */
export function RemoveImportForm({ action, gifts, noEmail = 0 }: { action: (s: FormState, f: FormData) => Promise<FormState>; gifts: number; noEmail?: number }) {
  return (
    <ActionForm
      action={action}
      submitLabel={gifts === 1 ? "Remove this gift" : `Remove these ${gifts} gifts`}
      pendingLabel="Removing…"
      confirm={removeGiftsQuestion(gifts, noEmail)}
      confirmLabel="Yes, remove"
    />
  );
}
