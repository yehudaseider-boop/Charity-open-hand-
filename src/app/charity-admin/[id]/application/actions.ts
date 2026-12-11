"use server";

import { revalidateCharityPages } from "@/lib/charity/public-cache";
import { revalidatePath } from "next/cache";
import { checkCharityBank, savedAccountKey } from "@/lib/charity/bank-check";
import { redirect } from "next/navigation";
import { TYPED_DAY_MESSAGE, typedDay } from "@/lib/typed-date";
import { recordAction } from "@/lib/charity/charity-actions";
import { logAudit } from "@/lib/audit";
import { hitRateLimit } from "@/lib/rate-limit";
import { legalConfig } from "@/config/legal";
import { requireViewer } from "@/lib/auth";
import { applicationChecklist, isComplete } from "@/lib/charity/checklist";
import { applicationReceivedEmail, contactChangedEmail, contactPhoneChangedEmail, newApplicationEmail, notifyCharity } from "@/lib/charity/emails";
import { loadCharityForManager } from "@/lib/charity/queries";
import {
  addressSchema,
  bankSchema,
  contactSchema,
  DOCUMENT_MIME,
  documentTypes,
  MAX_UPLOAD_BYTES,
  normalisePhone,
  organisationSchema,
  type DocumentType,
} from "@/lib/charity/validation";
import { encrypt, last4 } from "@/lib/crypto";
import { isoDateInJhb } from "@/lib/dates";
import { formToObject, zodErrors, type FormState } from "@/lib/form";
import { createAdminClient } from "@/lib/supabase/admin";
import { isRealDocument } from "@/lib/charity/file-check";
import { createClient } from "@/lib/supabase/server";
import { isOwner, refusal as roleRefusal } from "@/lib/charity/team";

/** The values of these columns as they are now, for "Undo". */
function pick(row: unknown, cols: string[]): Record<string, unknown> {
  return Object.fromEntries(cols.map((c) => [c, (row as Record<string, unknown> | null)?.[c] ?? null]));
}

/** Contact detail saves per charity per day: plenty for fixing typos, too few to flood the old contact with emails. */
const CONTACT_SAVES_PER_DAY = 10;

const back = (charityId: string, step: string, done: string) => `/charity-admin/${charityId}/application?step=${step}&done=${done}`;

/** Turn a database refusal (from our guard triggers) into a readable message. */
function refusal(error: { message: string } | null, rows: unknown[] | null): FormState | null {
  if (error) {
    console.error("[application]", error.message);
    if (/locked|submitted/i.test(error.message)) return { ok: false, message: "Your application has been submitted, so your details are locked while we review them." };
    return { ok: false, message: "That didn't save, so nothing was changed. Please try again." };
  }
  if (!rows || rows.length === 0) return { ok: false, message: "You can't edit this charity." };
  return null;
}

function editable(status: string) {
  return status === "draft" || status === "rejected";
}

async function loadEditable(charityId: string) {
  const data = await loadCharityForManager(charityId);
  const refused = await roleRefusal(charityId, "application");
  if (refused) return { data, locked: { ok: false, message: refused } as FormState };
  if (!editable(data.charity.status)) {
    return { data, locked: { ok: false, message: "This application has been submitted and is locked." } as FormState };
  }
  return { data, locked: null };
}

export async function saveOrganisation(charityId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  const { data: loaded, locked } = await loadEditable(charityId);
  if (locked) return locked;
  const parsed = organisationSchema.safeParse(formToObject(formData));
  if (!parsed.success) return zodErrors(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  const after = {
    name_en: v.name_en,
    legal_name_en: v.legal_name_en,
    npo_number: v.npo_number ?? null,
    pbo_number: v.pbo_number ?? null,
    s18a_reference: v.s18a_reference ?? null,
  };
  const before = pick(loaded.charity, Object.keys(after));
  const { data, error } = await supabase.from("charities").update(after).eq("id", charityId).select("id");
  const fail = refusal(error, data);
  if (fail) return fail;
  const done = await recordAction(charityId, viewer.userId, "organisation_saved", {}, { type: "restore", table: "charities", before, after });
  revalidatePath(`/charity-admin/${charityId}/application`);
  await revalidateCharityPages(charityId); // names and numbers show on the charity's page (review 24/11/2026)
  redirect(back(charityId, "organisation", done));
}

export async function saveAddress(charityId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  const { data: loaded, locked } = await loadEditable(charityId);
  if (locked) return locked;
  const parsed = addressSchema.safeParse(formToObject(formData));
  if (!parsed.success) return zodErrors(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  const after = {
    address_line1: v.address_line1,
    address_line2: v.address_line2 ?? null,
    suburb: v.suburb ?? null,
    city: v.city,
    postal_code: v.postal_code,
  };
  const before = pick(loaded.charity, Object.keys(after));
  const { data, error } = await supabase.from("charities").update(after).eq("id", charityId).select("id");
  const fail = refusal(error, data);
  if (fail) return fail;
  const done = await recordAction(charityId, viewer.userId, "address_saved", {}, { type: "restore", table: "charities", before, after });
  revalidatePath(`/charity-admin/${charityId}/application`);
  await revalidateCharityPages(charityId); // suburb and city show on the charity's page (review 24/11/2026)
  redirect(back(charityId, "address", done));
}

export async function saveContact(charityId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  const { charity, priv: before } = await loadCharityForManager(charityId);
  // Givezy staff call this number and write to this address to check second-step resets and bank changes:
  // only the owner may change them, like the bank account.
  if (!(await isOwner(charityId))) return { ok: false, message: "Only your charity's owner can change the contact details. Nothing was changed." };
  const raw = formToObject(formData);
  raw.contact_phone = normalisePhone(raw.contact_phone);
  const parsed = contactSchema.safeParse(raw);
  if (!parsed.success) return zodErrors(parsed.error);
  const v = parsed.data;
  // Each save can email the old contact, and these are the details Givezy uses to check who someone is: a limit
  // per charity stops a flood of changes or emails (review 29/10/2026, built 11/12/2026). A refused try isn't counted.
  if (await hitRateLimit("contact-save", [`charity:${charityId}`], CONTACT_SAVES_PER_DAY, 24 * 60, { forgetRefused: true })) {
    return { ok: false, message: "The contact details have been changed many times today, so this change wasn't saved. Please try again in 24 hours, or contact Givezy if something is wrong." };
  }

  const supabase = await createClient();
  const after = { contact_name: v.contact_name, contact_email: v.contact_email, contact_phone: v.contact_phone ?? null };
  const contactBefore = pick(before, Object.keys(after));
  const { data, error } = await supabase.from("charity_private").update(after).eq("charity_id", charityId).select("charity_id");
  const fail = refusal(error, data);
  if (fail) return fail;
  // Our emails about bank changes and approval go to this address: tell the old one when it moves.
  const oldEmail = before?.contact_email ?? null;
  // Only once the application has been sent to Givezy (review 29/10/2026, built 11/12/2026): before that the details
  // are still being filled in, nothing depends on them, and a typo fixed in a draft shouldn't email anyone.
  const submitted = charity.status !== "draft";
  if (oldEmail && oldEmail.toLowerCase() !== v.contact_email.toLowerCase()) {
    await logAudit({ actorUserId: viewer.userId, action: "charity.contact_email_changed", entityType: "charity", entityId: charityId });
    if (submitted) await notifyCharity(contactChangedEmail(oldEmail, charity.name_en, v.contact_email));
  }
  // The number we call to check who someone is: tell the old address when it changes, too.
  const newPhone = v.contact_phone ?? null;
  if ((normalisePhone(before?.contact_phone ?? undefined) ?? "") !== (newPhone ?? "")) {
    await logAudit({ actorUserId: viewer.userId, action: "charity.contact_phone_changed", entityType: "charity", entityId: charityId });
    // Only a real change: the first number a charity types is not "changed" (walkthrough, 01/12/2026).
    if (submitted && oldEmail && before?.contact_phone) await notifyCharity(contactPhoneChangedEmail(oldEmail, charity.name_en, newPhone));
  }
  const done = await recordAction(charityId, viewer.userId, "contact_saved", { email: v.contact_email }, { type: "restore", table: "charity_private", before: contactBefore, after });
  revalidatePath(`/charity-admin/${charityId}/application`);
  redirect(back(charityId, "contact", done));
}

export async function saveBank(charityId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  const { locked } = await loadEditable(charityId);
  if (locked) return locked;
  // Donations are paid into this account: only the owner may set it (Yehuda, 21/10/2026).
  if (!(await isOwner(charityId))) return { ok: false, message: "Only your charity's owner can change the bank account. Nothing was changed." };
  const parsed = bankSchema.safeParse(formToObject(formData));
  if (!parsed.success) return zodErrors(parsed.error);
  const v = parsed.data;

  const after = {
    bank_name: v.bank_name,
    bank_account_holder: v.bank_account_holder,
    bank_account_number_encrypted: encrypt(v.bank_account_number),
    bank_account_last4: last4(v.bank_account_number),
    bank_branch_code: v.bank_branch_code,
  };
  // The details as they were (the account number stays encrypted), for "Undo". Never sent to the browser.
  const { data: was, error: readError } = await createAdminClient().from("charity_private").select(Object.keys(after).join(", ")).eq("charity_id", charityId).maybeSingle();
  if (readError) return { ok: false, message: "That didn't save. Please try again." };
  // Saved by the server, after the owner and open-application checks above (23/11/2026): a browser session can no
  // longer write the bank columns at all, so encryption, the audit log, the bank check and "Undo" always come with it.
  // The server's write skips the database's bank guard, so the "checked by Givezy" stamp is cleared here: a new
  // account is checked again before going live. (From a browser, sending it was refused once Givezy had stamped it.)
  const { data, error } = await createAdminClient()
    .from("charity_private")
    .update({ ...after, bank_verified_at: null })
    .eq("charity_id", charityId)
    .select("charity_id");
  const fail = refusal(error, data);
  if (fail) return fail;
  await logAudit({
    actorUserId: viewer.userId,
    action: "charity.bank_details_saved",
    entityType: "charity",
    entityId: charityId,
    details: { bank_name: v.bank_name, last4: last4(v.bank_account_number) },
  });
  // Ask the payment provider about the account, for Givezy's review. Information only; never holds anything up.
  // Each check costs money: not asked again for the same account, nor more than once a day from this side.
  const previous = pick(was, ["bank_name", "bank_account_number_encrypted"]);
  await checkCharityBank(charityId, viewer.userId, { charitySave: { previousKey: savedAccountKey(previous.bank_name, previous.bank_account_number_encrypted) } });
  // Taking it back puts the previous details back; they are checked again before going live either way.
  const done = await recordAction(charityId, viewer.userId, "bank_saved", { last4: last4(v.bank_account_number) }, {
    type: "restore", table: "charity_private", before: pick(was, Object.keys(after)), after,
  });
  revalidatePath(`/charity-admin/${charityId}/application`);
  redirect(back(charityId, "bank", done));
}

export async function uploadDocument(charityId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  const { locked } = await loadEditable(charityId);
  if (locked) return locked;

  const type = String(formData.get("document_type") ?? "") as DocumentType;
  const file = formData.get("file");
  const signedTyped = String(formData.get("signed_on") ?? "").trim();
  const signedOn = typedDay(signedTyped);

  if (!Object.hasOwn(documentTypes, type)) return { ok: false, fieldErrors: { document_type: "Choose a document type" } };
  // The bank confirmation letter shows the bank account: the owner's and finance's, like the account itself.
  if (type === "bank_confirmation") {
    const noBank = await roleRefusal(charityId, "bank_view");
    if (noBank) return { ok: false, message: noBank, fieldErrors: { document_type: "Your role can't add the bank confirmation letter. Ask your charity's owner to add it." } };
  }
  if (!(file instanceof File) || file.size === 0) return { ok: false, fieldErrors: { file: "Choose a file" } };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, fieldErrors: { file: "Files must be 4 MB or smaller" } };
  if (!(DOCUMENT_MIME as readonly string[]).includes(file.type)) {
    return { ok: false, fieldErrors: { file: "Upload a PDF, JPG or PNG" } };
  }
  if (!(await isRealDocument(file))) return { ok: false, fieldErrors: { file: "That file isn't a PDF, JPG or PNG" } };
  if (type === "receipting_mandate") {
    if (!signedOn) {
      return { ok: false, fieldErrors: { signed_on: signedTyped ? TYPED_DAY_MESSAGE : "Enter the date the mandate was signed" } };
    }
    if (signedOn > isoDateInJhb()) {
      return { ok: false, fieldErrors: { signed_on: "The signing date can't be in the future" } };
    }
  }

  const ext = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[file.type];
  const path = `${charityId}/${type}-${crypto.randomUUID()}.${ext}`;
  // Uploaded by the server, after who, role, open application and a real file have been checked above: a browser has no
  // direct write to storage (18/11/2026).
  const upload = await createAdminClient().storage
    .from("charity-documents")
    .upload(path, file, { contentType: file.type, upsert: false });
  if (upload.error) {
    console.error(upload.error);
    return { ok: false, message: "The upload didn't work. Please try again." };
  }

  // Written by the server too (22/11/2026): a browser can no longer add a document record, so every record points at
  // a file checked above, with a signing date checked above.
  const { data: made, error } = await createAdminClient().from("charity_documents").insert({
    charity_id: charityId,
    document_type: type,
    storage_path: path,
    file_name: file.name.slice(0, 200),
    signed_on: type === "receipting_mandate" ? signedOn : null,
    uploaded_by: viewer.userId,
  }).select("id").single();
  if (error) {
    await createAdminClient().storage.from("charity-documents").remove([path]);
    console.error(error);
    return { ok: false, message: /submitted/.test(error.message) ? "Documents can't be added once the application is submitted." : "That didn't save. Please try again." };
  }
  const done = await recordAction(charityId, viewer.userId, "document_uploaded", { fileName: file.name.slice(0, 200), label: documentTypes[type] }, {
    type: "delete", table: "charity_documents", id: made.id as string, file: { bucket: "charity-documents", path },
  });
  revalidatePath(`/charity-admin/${charityId}/application`);
  redirect(back(charityId, "documents", done));
}

export async function removeDocument(charityId: string, documentId: string): Promise<void> {
  const viewer = await requireViewer();
  const { data, locked } = await loadEditable(charityId);
  // Never a button that does nothing: back to the page with the plain reason (nothing was changed).
  const refusedTo = (why: "application" | "locked" | "gone") => {
    revalidatePath(`/charity-admin/${charityId}/application`);
    redirect(`/charity-admin/${charityId}/application?step=documents&refused=${why}`);
  };
  if (locked) return refusedTo(editable(data.charity.status) ? "application" : "locked");
  const doc = data.documents.find((d) => d.id === documentId);
  if (!doc) return refusedTo("gone");
  // The whole row, so "Undo" can put it back exactly; the file is kept for the same reason.
  const { data: row, error: readError } = await createAdminClient().from("charity_documents").select("*").eq("id", documentId).eq("charity_id", charityId).maybeSingle();
  if (readError) throw readError;
  if (!row) return refusedTo("gone");
  const supabase = await createClient();
  const { data: gone, error } = await supabase.from("charity_documents").delete().eq("id", documentId).select("id");
  if (error) throw error;
  if (!gone?.length) return refusedTo("gone");
  const done = await recordAction(charityId, viewer.userId, "document_removed", { fileName: doc.file_name }, { type: "reinsert", table: "charity_documents", row });
  revalidatePath(`/charity-admin/${charityId}/application`);
  redirect(back(charityId, "documents", done));
}

export async function submitApplication(charityId: string, _prev: FormState, formData?: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  const declarationNames = ["declare_authority", "declare_true", "declare_terms", "declare_donor_data"];
  if (!formData || declarationNames.some((n) => formData.get(n) !== "on")) {
    return { ok: false, message: "Tick all four declarations to submit. Nothing was sent." };
  }
  const { data, locked } = await loadEditable(charityId);
  if (locked) return locked;
  const checklist = applicationChecklist({
    charity: data.charity,
    priv: data.priv,
    documentTypes: data.documentTypes,
  });
  if (!isComplete(checklist)) {
    return { ok: false, message: "Some sections are still incomplete. See the checklist." };
  }
  // Only this server action can submit (the database no longer lets a browser change a charity's status). The
  // consent record for the four declarations is written first (23/11/2026), so a submission never stands without
  // one: if the status change below then fails, the extra record is harmless and a second try simply adds another.
  const consent = await createAdminClient()
    .from("consents")
    .insert({ kind: "charity_declarations", policy_version: legalConfig.policyVersion, user_id: viewer.userId, charity_id: charityId });
  if (consent.error) {
    console.error("[application] consent", consent.error.message);
    return { ok: false, message: "That didn't go through, so your application wasn't submitted. Your details are all kept. Please try again." };
  }
  const { data: rows, error } = await createAdminClient()
    .from("charities")
    .update({ status: "pending_review" })
    .eq("id", charityId)
    .in("status", ["draft", "rejected"])
    .select("id");
  const fail = refusal(error, rows);
  if (fail) return fail;
  await logAudit({
    actorUserId: viewer.userId,
    action: "charity.application_submitted",
    entityType: "charity",
    entityId: charityId,
  });
  // Tell the charity we have it, and tell us there is one to review.
  await notifyCharity(applicationReceivedEmail(data.priv?.contact_email ?? viewer.email ?? "", data.charity.name_en));
  if (process.env.ADMIN_NOTIFY_EMAIL) await notifyCharity(newApplicationEmail(process.env.ADMIN_NOTIFY_EMAIL, data.charity.name_en, charityId));
  // A submission can't be taken back (we've been told and are reviewing): the page asked first.
  const done = await recordAction(charityId, viewer.userId, "application_submitted", {}, null);
  revalidatePath(`/charity-admin/${charityId}/application`);
  redirect(`/charity-admin/${charityId}/application?done=${done}`);
}
