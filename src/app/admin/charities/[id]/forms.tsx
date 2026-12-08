"use client";

import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextArea, TextField } from "@/components/forms/fields";
import { VERSION_FIELD } from "@/lib/charity/submission-version-field";
import { bankNames } from "@/lib/charity/validation";
import { approvalStillToDo, SAME_NUMBER_FIELD, SAME_NUMBER_MAX, SAME_NUMBER_MIN, SPOKE_TO_FIELD, SPOKE_TO_MAX, vettingChecks, vettingField } from "@/lib/charity/vetting";
import { formToObject, type FormState } from "@/lib/form";
import {
  changeLine,
  CHECKED_AGAINST_FIELD,
  CHECKED_AGAINST_MAX,
  CHECKED_AGAINST_MIN,
  issuedReceiptsLine,
  receiptDetailChanges,
  receiptDetailValues,
  SEEN_FIELD,
  seenDetails,
  type ReceiptDetailValues,
} from "@/lib/charity/receipt-details";

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

function Check({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name={name} className="mt-1" />
      <span>{children}</span>
    </label>
  );
}

export function ApproveForm({ action, hasS18a, hasMandate, sameNumber = false, version }: { action: Action; hasS18a: boolean; hasMandate: boolean; sameNumber?: boolean; version: string }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Approve"
      confirm="Approve this charity and make it public?"
      // Every tick and field first, on the page, then the question (02/12/2026).
      checkFirst={(f) => approvalStillToDo(f, sameNumber)}
    >
      <input type="hidden" name={VERSION_FIELD} value={version} />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Vetting: tick each one only when you have done it. All of them are needed to approve.</legend>
        {vettingChecks.map((c) => (
          <Check key={c.key} name={vettingField(c.key)}>{c.label}</Check>
        ))}
      </fieldset>
      <TextField
        name={SPOKE_TO_FIELD}
        label="Who you spoke to, and when"
        required
        maxLength={SPOKE_TO_MAX}
        hint="At least 5 characters. For example: Jo Smith, treasurer, by phone on 19/11/2026. Kept in the audit trail."
      />
      {sameNumber ? (
        <TextArea
          name={SAME_NUMBER_FIELD}
          label="Why is it fine that another charity has the same number?"
          required
          rows={2}
          minLength={SAME_NUMBER_MIN}
          maxLength={SAME_NUMBER_MAX}
          hint="At least 10 characters. For example: the other listing is their old, closed one; checked on the NPO register on 22/11/2026. Kept in the audit trail."
        />
      ) : null}
      {/* Givezy lists only charities that can issue s18A receipts (Yehuda, 08/12/2026): both are needed to approve. */}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">s18A receipts: both are needed to approve.</legend>
        {hasS18a ? (
          <Check name="confirm_s18a">I have confirmed the s18A approval with SARS documents.</Check>
        ) : (
          <p className="text-sm text-muted">No s18A reference number yet. Send the application back for it.</p>
        )}
        {hasMandate ? (
          <Check name="confirm_mandate">The receipting mandate is properly signed.</Check>
        ) : (
          <p className="text-sm text-muted">No signed receipting mandate uploaded yet. Approve once it is in.</p>
        )}
      </fieldset>
    </ActionForm>
  );
}

export function ReasonForm({ action, label, submitLabel, confirm, confirmLabel }: { action: Action; label: string; submitLabel: string; confirm?: string; confirmLabel?: string }) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} confirm={confirm} confirmLabel={confirmLabel}>
      <TextArea name="reason" label={label} required rows={3} minLength={5} maxLength={2000} hint="At least 5 characters." />
    </ActionForm>
  );
}

export function SimpleForm({ action, submitLabel, confirm }: { action: (s: FormState) => Promise<FormState>; submitLabel: string; confirm?: string }) {
  return <ActionForm action={action} submitLabel={submitLabel} confirm={confirm} />;
}

export function AddAdminForm({ action }: { action: Action }) {
  return (
    <ActionForm action={action} submitLabel="Add admin">
      <TextField name="email" label="Email" type="email" required />
    </ActionForm>
  );
}

export function ChangeBankForm({ action, current }: { action: Action; current: { bank_name: string | null; bank_account_holder: string | null; bank_branch_code: string | null } }) {
  return (
    <ActionForm
      action={action}
      submitLabel="Change bank details"
      confirm="Change this charity's bank details? It will come off the payment gateway until you connect it again, and its contact will be emailed."
    >
      <SelectField name="bank_name" label="Bank" required defaultValue={current.bank_name} hint="A Capitec business account? Choose Capitec Business." options={bankNames.map((b) => ({ value: b, label: b }))} />
      <TextField name="bank_account_holder" label="Account holder" required defaultValue={current.bank_account_holder ?? ""} />
      <TextField name="bank_account_number" label="Account number" required inputMode="numeric" autoComplete="off" hint="6 to 16 digits." />
      <TextField name="bank_branch_code" label="Branch code" required inputMode="numeric" defaultValue={current.bank_branch_code ?? ""} hint="6 digits." />
      <Check name="checked_letter">I have checked the bank confirmation letter for this account.</Check>
    </ActionForm>
  );
}

export function ReceiptsForm({ action, reference, s18aDone, mandateDone }: { action: Action; reference: string | null; s18aDone: boolean; mandateDone: boolean }) {
  return (
    <ActionForm action={action} submitLabel="Save" confirm={s18aDone && mandateDone ? "Save this s18A reference number?" : "Save these s18A details? Receipts start once both are confirmed."}>
      <TextField name="s18a_reference" label="s18A reference number" required maxLength={40} defaultValue={reference ?? ""} hint="From the SARS approval letter." />
      {s18aDone ? null : <Check name="confirm_s18a">I have confirmed the s18A approval with the SARS letter uploaded below.</Check>}
      {mandateDone ? null : <Check name="confirm_mandate">The receipting mandate uploaded below is properly signed.</Check>}
    </ActionForm>
  );
}

/**
 * Correct the details printed on the charity's s18A receipts (06/12/2026). Asks first on the page, listing each change
 * and what it does (issued receipts keep what they said; new ones print the corrected details).
 */
export function ReceiptDetailsForm({ action, current, issued, contactEmail }: { action: Action; current: ReceiptDetailValues; issued: number | null; contactEmail: boolean }) {
  const changesIn = (f: FormData) => receiptDetailChanges(current, receiptDetailValues(formToObject(f)));
  return (
    <ActionForm
      action={action}
      submitLabel="Save the corrected details"
      confirmLabel="Yes, save the corrections"
      // Nothing is asked about until something has changed and the reason is written (the server checks again).
      checkFirst={(f) => {
        if (!changesIn(f).length) return "You haven't corrected anything yet: change a detail first.";
        if (String(f.get(CHECKED_AGAINST_FIELD) ?? "").trim().length < CHECKED_AGAINST_MIN) return "Still to fill in: what you checked the corrected details against.";
        return null;
      }}
      confirm={(f) => {
        const changes = changesIn(f);
        return [
          `Save ${changes.length === 1 ? "this correction" : `these ${changes.length} corrections`} to the details on s18A receipts?`,
          ...changes.map((c) => `- ${changeLine(c)}`),
          "",
          `${issuedReceiptsLine(issued)} s18A receipts issued from now on print the corrected details.${contactEmail ? " The charity's contact is emailed this list." : ""}`,
          "",
          "This can't be taken back automatically: to undo it, correct the details again.",
        ].join("\n");
      }}
    >
      <input type="hidden" name={SEEN_FIELD} value={seenDetails(current)} />
      <TextField name="legal_name_en" label="Registered legal name" required autoDirection maxLength={200} defaultValue={current.legal_name_en} hint="Exactly as on the charity's registration documents." />
      <TextField name="npo_number" label="NPO number" maxLength={40} defaultValue={current.npo_number} hint="For example 123-456 NPO." />
      <TextField name="pbo_number" label="PBO reference number" maxLength={40} defaultValue={current.pbo_number} hint="From the charity's PBO approval letter from SARS." />
      <TextField name="s18a_reference" label="s18A reference number" maxLength={40} defaultValue={current.s18a_reference} hint="From the SARS approval letter." />
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold">Registered address</legend>
        <TextField name="address_line1" label="Street address" required maxLength={200} defaultValue={current.address_line1} />
        <TextField name="address_line2" label="Unit or building" maxLength={200} defaultValue={current.address_line2} />
        <TextField name="suburb" label="Suburb" maxLength={80} defaultValue={current.suburb} />
        <TextField name="city" label="City" required maxLength={80} defaultValue={current.city} />
        <TextField name="postal_code" label="Postal code" required inputMode="numeric" maxLength={4} defaultValue={current.postal_code} hint="4 digits." />
      </fieldset>
      <TextArea
        name={CHECKED_AGAINST_FIELD}
        label="What you checked the corrected details against"
        required
        rows={2}
        minLength={CHECKED_AGAINST_MIN}
        maxLength={CHECKED_AGAINST_MAX}
        hint="For example: the PBO approval letter from SARS dated 12/03/2024, and a call with the treasurer on 06/12/2026. Kept in the audit trail."
      />
    </ActionForm>
  );
}
