"use client";

import { ActionForm } from "@/components/forms/action-form";
import { SelectField, TextArea, TextField } from "@/components/forms/fields";
import { VERSION_FIELD } from "@/lib/charity/submission-version-field";
import { bankNames } from "@/lib/charity/validation";
import { approvalStillToDo, SAME_NUMBER_FIELD, SAME_NUMBER_MAX, SAME_NUMBER_MIN, SPOKE_TO_FIELD, SPOKE_TO_MAX, vettingChecks, vettingField } from "@/lib/charity/vetting";
import type { FormState } from "@/lib/form";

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
      {hasS18a ? (
        <Check name="confirm_s18a">I have confirmed the s18A approval with SARS documents.</Check>
      ) : null}
      {hasMandate ? (
        <Check name="confirm_mandate">The receipting mandate is properly signed. (With s18A, gives the &quot;s18A&quot; badge.)</Check>
      ) : null}
    </ActionForm>
  );
}

export function ReasonForm({ action, label, submitLabel, confirm }: { action: Action; label: string; submitLabel: string; confirm?: string }) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} confirm={confirm}>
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
