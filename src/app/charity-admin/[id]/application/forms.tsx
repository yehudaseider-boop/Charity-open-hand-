"use client";

import { ActionForm } from "@/components/forms/action-form";
import { DateField, FileField, SelectField, TextField } from "@/components/forms/fields";
import { bankNames, documentTypes } from "@/lib/charity/validation";
import { DETAILS_HIDDEN } from "@/lib/charity/permissions";
import type { FormState } from "@/lib/form";

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

export function OrganisationForm({ action, charity }: {
  action: Action;
  charity: {
    name_en: string; legal_name_en: string;
    npo_number: string | null; pbo_number: string | null; s18a_reference: string | null;
  };
}) {
  return (
    <ActionForm action={action} submitLabel="Save">
      <TextField name="name_en" label="Name donors will see" required autoDirection defaultValue={charity.name_en} />
      <TextField name="legal_name_en" label="Registered legal name" required defaultValue={charity.legal_name_en}
        hint="Exactly as on your NPO or PBO documents. This appears on s18A receipts." />
      <TextField name="npo_number" label="NPO number" defaultValue={charity.npo_number} hint="For example 123-456 NPO" />
      <TextField name="pbo_number" label="PBO reference number" required defaultValue={charity.pbo_number}
        hint="From your PBO approval letter from SARS." />
      <TextField name="s18a_reference" label="s18A reference number" required defaultValue={charity.s18a_reference}
        hint="From the SARS letter that approves you to issue s18A receipts. Givezy lists only organisations with s18A approval." />
    </ActionForm>
  );
}

export function AddressForm({ action, charity }: {
  action: Action;
  charity: { address_line1: string | null; address_line2: string | null; suburb: string | null; city: string | null; postal_code: string | null };
}) {
  return (
    <ActionForm action={action} submitLabel="Save">
      <TextField name="address_line1" label="Street address" required defaultValue={charity.address_line1} autoComplete="address-line1" />
      <TextField name="address_line2" label="Unit or building" defaultValue={charity.address_line2} autoComplete="address-line2" />
      <TextField name="suburb" label="Suburb" defaultValue={charity.suburb} />
      <TextField name="city" label="City" required defaultValue={charity.city} autoComplete="address-level2" />
      <TextField name="postal_code" label="Postal code" required inputMode="numeric" defaultValue={charity.postal_code} autoComplete="postal-code" />
    </ActionForm>
  );
}

export function ContactForm({ action, priv }: {
  action: Action;
  priv: { contact_name: string | null; contact_email: string | null; contact_phone: string | null } | null;
}) {
  return (
    <ActionForm action={action} submitLabel="Save">
      <TextField name="contact_name" label="Full name" required autoDirection defaultValue={priv?.contact_name} autoComplete="name" />
      <TextField name="contact_email" label="Email" type="email" required defaultValue={priv?.contact_email} autoComplete="email" />
      <TextField name="contact_phone" label="Phone" type="tel" defaultValue={priv?.contact_phone} autoComplete="tel" />
    </ActionForm>
  );
}

/**
 * The contact details for an admin who isn't the owner: shown, not editable (only the owner can change them). A viewer
 * doesn't see them at all (Yehuda, 07/12/2026): `hidden` shows the plain line instead.
 */
export function ContactReadOnly({ priv, hidden = false }: {
  priv: { contact_name: string | null; contact_email: string | null; contact_phone: string | null } | null;
  hidden?: boolean;
}) {
  if (hidden) return <p className="text-sm text-muted">{DETAILS_HIDDEN}</p>;
  const rows: [string, string | null | undefined][] = [
    ["Full name", priv?.contact_name],
    ["Email", priv?.contact_email],
    ["Phone", priv?.contact_phone],
  ];
  return (
    <div className="space-y-3">
      <dl className="divide-y divide-border text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-3 sm:gap-3">
            <dt className="text-muted">{label}</dt>
            <dd dir="auto" className="break-words sm:col-span-2">{value || <span className="text-muted">Not provided</span>}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted">
        Only your charity&apos;s owner can change the contact details. We use them to check who is asking before we reset
        a sign-in or change the bank account. Ask the owner if they need updating.
      </p>
    </div>
  );
}

export function BankForm({ action, priv }: {
  action: Action;
  priv: { bank_name: string | null; bank_account_holder: string | null; bank_account_last4: string | null; bank_branch_code: string | null } | null;
}) {
  return (
    <ActionForm action={action} submitLabel="Save bank details">
      <SelectField name="bank_name" label="Bank" required defaultValue={priv?.bank_name} hint="A Capitec business account? Choose Capitec Business."
        options={bankNames.map((b) => ({ value: b, label: b }))} />
      <TextField name="bank_account_holder" label="Account holder" required defaultValue={priv?.bank_account_holder}
        hint="Must be the organisation itself, not a person." />
      <TextField name="bank_account_number" label="Account number" required inputMode="numeric"
        hint={priv?.bank_account_last4 ? `Saved account ends in ${priv.bank_account_last4}. Re-enter it to save changes.` : "Digits only."} />
      <TextField name="bank_branch_code" label="Branch code" required inputMode="numeric" defaultValue={priv?.bank_branch_code} />
    </ActionForm>
  );
}

export function UploadForm({ action, showMandateDate, canBank = true }: { action: Action; showMandateDate: boolean; canBank?: boolean }) {
  return (
    <ActionForm action={action} submitLabel="Upload" pendingLabel="Uploading…" resetOnSuccess>
      {/* The bank confirmation letter is the owner's and finance's, like the account itself. */}
      <SelectField name="document_type" label="Document" required
        hint={canBank ? undefined : "Your charity's owner adds the bank confirmation letter."}
        options={Object.entries(documentTypes).filter(([value]) => canBank || value !== "bank_confirmation").map(([value, label]) => ({ value, label }))} />
      <FileField name="file" label="File" required accept="application/pdf,image/jpeg,image/png" hint="PDF, JPG or PNG, up to 4 MB." />
      {showMandateDate ? (
        <DateField name="signed_on" label="Date the mandate was signed"
          hint="Only needed for the receipting mandate." />
      ) : null}
    </ActionForm>
  );
}

/** The declarations a charity makes when it submits (stored with the policy version). */
export const charityDeclarations = [
  ["declare_authority", "I am authorised to act for this organisation."],
  ["declare_true", "The information and documents we have given are true and correct."],
  ["declare_terms", "We agree to the Terms and Privacy policy, including the section for charities."],
  ["declare_donor_data", "We will use donors' information only to record donations and thank donors, keep it secure under POPIA, and never sell or share it."],
] as const;

export function SubmitForm({ action }: { action: (state: FormState, formData: FormData) => Promise<FormState> }) {
  return (
    <ActionForm action={action} submitLabel="Submit for review" pendingLabel="Submitting…" confirmLabel="Yes, submit"
      confirm="Submit now? Once submitted it can't be taken back, and you won't be able to change your details or bank account while we review them.">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Declarations</legend>
        {charityDeclarations.map(([name, text]) => (
          <label key={name} className="flex items-start gap-2 text-sm">
            {/* Not "required": the browser's own message isn't Givezy's words; the server says which to tick (01/12/2026). */}
            <input type="checkbox" name={name} className="mt-1" />
            <span>
              {text}
              {name === "declare_terms" ? (
                <>
                  {" "}
                  <a href="/terms" target="_blank" className="text-brand underline">Read the Terms</a>
                </>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>
    </ActionForm>
  );
}
