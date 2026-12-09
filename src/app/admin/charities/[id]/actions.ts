"use server";

import { readSameNumberNote, readVetting } from "@/lib/charity/vetting";
import { charitiesWithSameNumber } from "@/lib/charity/same-number";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { decisionKey } from "@/lib/admin/charity-decision-notice";
import { logAudit } from "@/lib/audit";
import { checkCharityBank } from "@/lib/charity/bank-check";
import { requirePlatformAdmin } from "@/lib/auth";
import { applicationChecklist, isComplete } from "@/lib/charity/checklist";
import { adminRemovedEmail, approvedEmail, ownerChangedEmail, bankChangedEmail, connectedEmail, notifyCharity, receiptDetailsCorrectedEmail, receiptsReadyEmail, reinstatedEmail, secondStepResetEmail, sentBackEmail, suspendedEmail } from "@/lib/charity/emails";
import {
  auditNotWrittenMessage,
  changeLine,
  changesForAudit,
  CHECKED_AGAINST_FIELD,
  RECEIPT_DETAIL_FIELDS,
  RUN_ISSUING,
  RUN_REMAINING,
  type CorrectedKey,
  type ReceiptDetailValues,
  receiptDetailChanges,
  receiptDetailsSchema,
  receiptDetailValues,
  S18A_REFERENCE_NEEDED,
  SEEN_FIELD,
  seenDetails,
} from "@/lib/charity/receipt-details";
import { loadCharityForManager } from "@/lib/charity/queries";
import { CHANGED_SINCE_OPENED, readSubmissionVersion, VERSION_FIELD } from "@/lib/charity/submission-version";
import { decrypt, encrypt, last4 } from "@/lib/crypto";
import { bankSchema, DOCUMENT_MIME, documentTypes, MAX_UPLOAD_BYTES, type DocumentType } from "@/lib/charity/validation";
import { isRealDocument } from "@/lib/charity/file-check";
import { formatDate, isoDateInJhb } from "@/lib/dates";
import { getEmailTransport } from "@/lib/email";
import { formToObject, zodErrors } from "@/lib/form";
import { getGateway, GatewayError } from "@/lib/gateway";
import type { FormState } from "@/lib/form";
import { isUuid } from "@/lib/ids";
import type { PostgrestError } from "@supabase/supabase-js";
import { isMissingFunction } from "@/lib/charity/keeping-donors-queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { charityRunUnderway } from "@/lib/receipts/runs";
import { revalidateCharityPages } from "@/lib/charity/public-cache";
import { canIssue18a } from "@/lib/charities";
import { cutColumnsReady } from "@/lib/donations/platform-fee";

/**
 * After any change here: the admin pages, the lists, and the charity's own page and give page (their cache is
 * refreshed at once, so a suspended charity stops showing straight away: src/lib/charity/public-cache.ts).
 */
async function refresh(id: string, slug?: string) {
  await revalidateCharityPages(id, slug);
  revalidatePath(`/admin/charities/${id}`);
  revalidatePath("/admin/charities");
  revalidatePath("/charities");
  revalidatePath("/browse-charities"); // the plain list is served from this cached twin (see src/proxy.ts)
  if (slug) revalidatePath(`/c/${slug}`);
}

/** A date the charity typed (yyyy-mm-dd), as midnight in Johannesburg. */
function saMidnight(date: string) {
  return `${date}T00:00:00+02:00`;
}


/** Log the real error for us; show the admin a plain message. */
function failed(error: unknown): FormState {
  console.error(error);
  return { ok: false, message: "That didn't save. Please try again." };
}

/** When a charity's email didn't go (it failed, or email isn't switched on here): the action itself still stands. */
const NOT_EMAILED = "We couldn't email the charity, so please let them know.";

export async function approveCharity(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const { charity, priv, documents } = await loadCharityForManager(id);
  if (charity.status !== "pending_review") return { ok: false, message: "Only applications waiting for review can be approved." };
  // What the admin looked at must still be what is saved: a changed application (or bank account) is checked again,
  // so approving never marks an account nobody looked at as checked (review 23/11/2026).
  const seen = await readSubmissionVersion(id);
  if (String(formData.get(VERSION_FIELD) ?? "") !== seen.version) return { ok: false, message: CHANGED_SINCE_OPENED };
  const contactEmail = priv?.contact_email ?? null;

  const checklist = applicationChecklist({ charity, priv, documentTypes: documents.map((d) => d.document_type) });
  if (!isComplete(checklist)) return { ok: false, message: "The application is incomplete." };
  // Every check ticked, and who was spoken to (18/11/2026): one blanket tick was too easy to give without looking.
  const vetting = readVetting(formData);
  if (!vetting.ok) return { ok: false, message: vetting.message };
  // Another charity with the same NPO or PBO number: approving needs a written reason (22/11/2026).
  const sameNumber = await charitiesWithSameNumber(charity);
  const shared = readSameNumberNote(formData, sameNumber.map((o) => o.name));
  if (!shared.ok) return { ok: false, message: shared.message };

  const now = new Date().toISOString();
  const update: Record<string, unknown> = {
    status: "approved",
    approved_at: now,
    is_verified: true,
    verified_at: now,
    rejection_reason: null,
  };

  // Givezy lists only charities that can issue s18A receipts (Yehuda, 08/12/2026): approving confirms both the s18A
  // approval and the signed mandate, in the same write.
  if (!charity.s18a_reference) return { ok: false, message: "This charity has no s18A reference number. Send the application back for it." };
  if (formData.get("confirm_s18a") !== "on" || formData.get("confirm_mandate") !== "on") {
    return { ok: false, message: "Tick both s18A boxes: Givezy lists only charities that can issue s18A receipts." };
  }
  const mandate = documents.filter((d) => d.document_type === "receipting_mandate").at(-1);
  if (!mandate?.signed_on) return { ok: false, message: "No signed mandate with a signing date has been uploaded." };
  update.is_s18a = true;
  update.s18a_confirmed_at = now;
  update.mandate_signed_at = saMidnight(mandate.signed_on);
  update.mandate_document_path = mandate.storage_path;

  // Only if nobody else decided in the meantime.
  const { data, error } = await createAdminClient().from("charities").update(update).eq("id", id).eq("status", "pending_review").eq("updated_at", seen.charityUpdatedAt).select("id");
  if (error) return failed(error);
  if (!data?.length) return { ok: false, message: "Someone else changed this charity just now. Refresh the page to see where it stands." };
  // The vetting tick covers the bank confirmation letter too: record it, so the charity can be connected. Only for the
  // private details that were seen: if the bank account changed in the meantime it stays unchecked.
  const { error: bankError } = await createAdminClient().from("charity_private").update({ bank_verified_at: now }).eq("charity_id", id).eq("updated_at", seen.privUpdatedAt).is("bank_verified_at", null);
  if (bankError) return failed(bankError);
  await logAudit({
    actorUserId: admin.userId,
    action: "charity.approved",
    entityType: "charity",
    entityId: id,
    details: {
      s18a_confirmed: true,
      mandate_confirmed: true,
      vetting_checks: vetting.ticked,
      spoke_to: vetting.spokeTo,
      ...(shared.note ? { same_number_as: sameNumber.map((o) => o.id), same_number_note: shared.note } : {}),
    },
  });
  const emailed = contactEmail ? await notifyCharity(approvedEmail(contactEmail, charity.name_en, id)) : false;
  await refresh(id, charity.slug);
  // If the bank details changed while approving, nothing was stamped: connecting then says to check them first.
  // The Decision box goes once the status changes, so the outcome travels in the address to the top of the page (02/12/2026).
  redirect(`/admin/charities/${id}?done=${decisionKey("approved", contactEmail, emailed)}`);
}

function reasonFrom(formData: FormData) {
  const reason = String(formData.get("reason") ?? "").trim();
  return reason.length >= 5 ? reason.slice(0, 2000) : null;
}

export async function rejectCharity(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const { charity, priv } = await loadCharityForManager(id);
  if (charity.status !== "pending_review") return { ok: false, message: "Only applications waiting for review can be sent back." };
  const reason = reasonFrom(formData);
  if (!reason) return { ok: false, fieldErrors: { reason: "Explain what the charity needs to fix, in at least 5 characters" } };

  const { data, error } = await createAdminClient()
    .from("charities")
    .update({ status: "rejected", rejection_reason: reason })
    .eq("id", id)
    .eq("status", "pending_review")
    .select("id");
  if (error) return failed(error);
  if (!data?.length) return { ok: false, message: "Someone else changed this charity just now. Refresh the page to see where it stands." };
  await logAudit({ actorUserId: admin.userId, action: "charity.rejected", entityType: "charity", entityId: id, details: { reason } });
  const emailed = priv?.contact_email ? await notifyCharity(sentBackEmail(priv.contact_email, charity.name_en, id, reason)) : false;
  await refresh(id);
  // As approving: the outcome shows at the top of the page, after the Decision box has gone (02/12/2026).
  redirect(`/admin/charities/${id}?done=${decisionKey("sent_back", priv?.contact_email, emailed)}`);
}

export async function suspendCharity(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const { charity, priv } = await loadCharityForManager(id);
  if (charity.status !== "approved") return { ok: false, message: "Only approved charities can be suspended." };
  const reason = reasonFrom(formData);
  if (!reason) return { ok: false, fieldErrors: { reason: "Give a reason for the record, at least 5 characters" } };

  const { data, error } = await createAdminClient()
    .from("charities")
    .update({ status: "suspended", rejection_reason: reason })
    .eq("id", id)
    .eq("status", "approved")
    .select("id");
  if (error) return failed(error);
  if (!data?.length) return { ok: false, message: "Someone else changed this charity just now. Refresh the page to see where it stands." };
  await logAudit({ actorUserId: admin.userId, action: "charity.suspended", entityType: "charity", entityId: id, details: { reason } });
  const emailed = priv?.contact_email ? await notifyCharity(suspendedEmail(priv.contact_email, charity.name_en, id, reason)) : false;
  await refresh(id, charity.slug);
  return {
    ok: true,
    message: `Suspended. The charity is hidden and can't receive donations.${!priv?.contact_email ? "" : emailed ? " Its contact has been emailed the reason." : " We couldn't email its contact, so please let them know the reason."}`,
  };
}

export async function reinstateCharity(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const { charity, priv } = await loadCharityForManager(id);
  if (charity.status !== "suspended") return { ok: false, message: "Only suspended charities can be reinstated." };
  // Listed means able to issue s18A receipts (Yehuda, 08/12/2026): set up s18A receipts again first.
  if (!canIssue18a(charity)) return { ok: false, message: "This charity can't issue s18A receipts, so it can't be listed. Confirm its s18A approval and signed mandate under s18A receipts first." };
  const { data, error } = await createAdminClient()
    .from("charities")
    .update({ status: "approved", rejection_reason: null })
    .eq("id", id)
    .eq("status", "suspended")
    // Still able to issue s18A receipts at the moment of the write, not only when the page read it (review 08/12/2026).
    .eq("is_s18a", true)
    .not("mandate_signed_at", "is", null)
    .select("id");
  if (error) return failed(error);
  if (!data?.length) return { ok: false, message: "Someone else changed this charity just now. Refresh the page to see where it stands." };
  await logAudit({ actorUserId: admin.userId, action: "charity.reinstated", entityType: "charity", entityId: id });
  const emailed = priv?.contact_email ? await notifyCharity(reinstatedEmail(priv.contact_email, charity.name_en, id, Boolean(charity.gateway_subaccount_ref))) : false;
  await refresh(id, charity.slug);
  return { ok: true, message: priv?.contact_email && !emailed ? `Reinstated. ${NOT_EMAILED}` : "Reinstated." };
}

export async function revokeS18a(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const { charity, priv } = await loadCharityForManager(id);
  if (!charity.is_s18a) return { ok: false, message: "This charity is not marked s18A." };
  const reason = reasonFrom(formData);
  if (!reason) return { ok: false, fieldErrors: { reason: "Give a reason for the record, at least 5 characters" } };
  // Closes the charity's s18A approval period (the charities_s18a_period trigger, in the same write): gifts paid from
  // now on never go on an s18A receipt, even if s18A is confirmed again later (Yehuda, 23/11/2026). Confirming it
  // again (setUpReceipts) opens a new period from then. Givezy lists only charities that can issue s18A receipts
  // (Yehuda, 08/12/2026: "hide them at once"): an approved charity is suspended in the same write, which hides its
  // page, stops new gifts and skips its monthly donations, exactly as Suspend does. Reinstate needs s18A again.
  const hide = charity.status === "approved";
  const { data: changed, error } = await createAdminClient()
    .from("charities")
    .update({ is_s18a: false, s18a_confirmed_at: null, ...(hide ? { status: "suspended", rejection_reason: reason } : {}) })
    .eq("id", id)
    // Only from the status the page read: a reinstate at the same moment can't leave it listed without s18A.
    .eq("status", charity.status)
    .select("id");
  if (error) return failed(error);
  if (!changed?.length) return { ok: false, message: "Someone else changed this charity just now. Refresh the page to see where it stands." };
  await logAudit({ actorUserId: admin.userId, action: "charity.s18a_revoked", entityType: "charity", entityId: id, details: { reason, suspended: hide } });
  if (hide) await logAudit({ actorUserId: admin.userId, action: "charity.suspended", entityType: "charity", entityId: id, details: { reason, because: "s18a_revoked" } });
  const emailed = hide && priv?.contact_email ? await notifyCharity(suspendedEmail(priv.contact_email, charity.name_en, id, reason)) : false;
  await refresh(id, charity.slug);
  const removed = "s18A status removed. No new receipts will be issued, and gifts paid from now on never get one, even if s18A is confirmed again.";
  if (!hide) return { ok: true, message: removed };
  return { ok: true, message: `${removed} The charity is now suspended: hidden, and it can't receive donations.${!priv?.contact_email ? "" : emailed ? " Its contact has been emailed the reason." : ` ${NOT_EMAILED}`}` };
}

export async function revealBankAccount(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id)) return { ok: false, message: "Unknown charity." };
  const { data, error } = await createAdminClient()
    .from("charity_private")
    .select("bank_account_number_encrypted")
    .eq("charity_id", id)
    .single();
  if (error || !data?.bank_account_number_encrypted) return { ok: false, message: "No bank account saved." };
  await logAudit({ actorUserId: admin.userId, action: "charity.bank_account_revealed", entityType: "charity", entityId: id });
  return { ok: true, message: `Account number: ${decrypt(data.bank_account_number_encrypted)}` };
}

export async function addCharityAdmin(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id)) return { ok: false, message: "Unknown charity." };
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, fieldErrors: { email: "Enter a valid email" } };

  const db = createAdminClient();
  let { data: profile } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
  if (profile) {
    // An account someone registered but never confirmed could belong to anyone who typed this email:
    // never give it a charity's access.
    const existing = await db.auth.admin.getUserById(profile.id);
    if (existing.error || !existing.data.user?.email_confirmed_at) {
      return { ok: false, message: "That email has an unconfirmed account. Ask them to sign in once with the emailed code first, then add them again." };
    }
  } else {
    const created = await db.auth.admin.createUser({ email, email_confirm: true });
    if (created.error) return { ok: false, message: created.error.message };
    profile = { id: created.data.user.id };
  }
  const { error } = await db
    .from("charity_admins")
    .upsert({ charity_id: id, user_id: profile.id, role: "admin" }, { onConflict: "charity_id,user_id", ignoreDuplicates: true });
  if (error) return failed(error);
  // The person's id, not their address: the audit log is append-only and outlives an erasure.
  await logAudit({ actorUserId: admin.userId, action: "charity.admin_added", entityType: "charity", entityId: id, details: { user_id: profile.id } });
  await refresh(id);
  return { ok: true, message: `${email} can now sign in and manage this charity.` };
}

export async function connectToGateway(id: string, _prev: FormState): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const { charity, priv: contact } = await loadCharityForManager(id);
  if (charity.status !== "approved") return { ok: false, message: "Approve the charity first." };

  const db = createAdminClient();
  const { data: priv } = await db
    .from("charity_private")
    .select("bank_name, bank_account_holder, bank_account_number_encrypted, bank_branch_code, bank_verified_at")
    .eq("charity_id", id)
    .single();
  if (!priv?.bank_account_number_encrypted || !priv.bank_name || !priv.bank_branch_code) {
    return { ok: false, message: "Bank details are incomplete." };
  }
  // Donations settle straight into this account, so it is never registered unchecked.
  if (!priv.bank_verified_at) return { ok: false, message: "Check the bank details first: approve the charity, or change the bank details with its confirmation letter." };

  const gateway = getGateway();
  try {
    const { accountRef } = await gateway.createCharityAccount({
      charityId: id,
      businessName: charity.legal_name_en,
      bankName: priv.bank_name,
      accountNumber: decrypt(priv.bank_account_number_encrypted),
      branchCode: priv.bank_branch_code,
      accountHolder: priv.bank_account_holder ?? charity.legal_name_en,
    });
    // Saved only if the bank account is still the one that was sent (the database holds the charity while it checks):
    // otherwise the reference belongs to an account that is no longer the charity's (review 23/11/2026).
    const refArgs = {
      p_charity_id: id,
      p_gateway: gateway.name,
      p_account_ref: accountRef,
      p_account_number_encrypted: priv.bank_account_number_encrypted,
      p_bank_verified_at: priv.bank_verified_at,
    };
    let { data: saved, error } = await db.rpc("set_charity_gateway_ref", refArgs);
    // Until database change 20261123000009 is in: check the account again, then save (not held, but checked).
    if (isMissingFunction(error)) ({ data: saved, error } = await saveRefChecked(refArgs));
    if (error) return failed(error);
    if (saved !== true) return { ok: false, message: "The bank details changed while connecting. Nothing was connected. Connect again." };
    await logAudit({
      actorUserId: admin.userId,
      action: "charity.gateway_connected",
      entityType: "charity",
      entityId: id,
      details: { gateway: gateway.name, account_ref: accountRef },
    });
  } catch (e) {
    if (e instanceof GatewayError) return { ok: false, message: connectProblem(e) };
    throw e;
  }
  const emailed = contact?.contact_email ? await notifyCharity(connectedEmail(contact.contact_email, charity.name_en, id)) : false;
  await refresh(id, charity.slug);
  return {
    ok: true,
    message: emailed
      ? "Connected. The charity can now take donations, and its contact has been emailed."
      : contact?.contact_email
        ? "Connected. The charity can now take donations. We couldn't email its contact, so please let them know."
        : "Connected. The charity can now take donations. (No contact email on file, so nobody was emailed.)",
  };
}

/**
 * Change a charity's bank details after its application was submitted. Only a platform admin can
 * (the charity cannot, by design). The charity is taken off the payment gateway until it is
 * connected again with the new account, and its contact is emailed, because changed bank
 * details are how payments get diverted.
 */
export async function changeBankDetails(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id)) return { ok: false, message: "Unknown charity." };
  const parsed = bankSchema.safeParse(formToObject(formData));
  if (!parsed.success) return zodErrors(parsed.error);
  if (formData.get("checked_letter") !== "on") {
    return { ok: false, fieldErrors: { checked_letter: "Tick to confirm you have checked the bank confirmation letter" } };
  }
  const v = parsed.data;

  const db = createAdminClient();
  const { data: charity, error: charityError } = await db.from("charities").select("id, slug, name_en").eq("id", id).maybeSingle();
  if (charityError || !charity) return { ok: false, message: "Unknown charity." };

  // One step (22/11/2026): the new account, "checked", and taking the charity off the payment provider (where the old
  // account is still registered) happen together or not at all, so a dropped connection can't leave payments going
  // to the old account under the new details.
  const { data: changed, error } = await db.rpc("change_charity_bank", {
    p_charity_id: id,
    p_bank_name: v.bank_name,
    p_account_holder: v.bank_account_holder,
    p_account_number_encrypted: encrypt(v.bank_account_number),
    p_account_last4: last4(v.bank_account_number),
    p_branch_code: v.bank_branch_code,
  });
  if (error) {
    console.error(error);
    return { ok: false, message: "That didn't save, so nothing was changed: the charity still has its old bank details. Please try again." };
  }
  const result = (Array.isArray(changed) ? changed[0] : changed) as { was_connected: boolean; before_bank_name: string | null; before_last4: string | null; contact_email: string | null } | undefined;
  const wasConnected = Boolean(result?.was_connected);
  const before = { bank_name: result?.before_bank_name ?? null, bank_account_last4: result?.before_last4 ?? null, contact_email: result?.contact_email ?? null };

  await logAudit({
    actorUserId: admin.userId,
    action: "charity.bank_details_changed",
    entityType: "charity",
    entityId: id,
    details: { from: { bank_name: before?.bank_name ?? null, last4: before?.bank_account_last4 ?? null }, to: { bank_name: v.bank_name, last4: last4(v.bank_account_number) }, gateway_disconnected: wasConnected },
  });
  // Ask the payment provider about the new account. Information only; the admin has checked the bank letter.
  await checkCharityBank(id, admin.userId);

  if (before?.contact_email) {
    try {
      await getEmailTransport().send(bankChangedEmail(before.contact_email as string, charity.name_en, formatDate(new Date()), last4(v.bank_account_number), wasConnected));
    } catch (e) {
      console.error("[admin] bank change email not sent", e);
    }
  }
  await refresh(id, charity.slug);
  return {
    ok: true,
    message: wasConnected
      ? "Saved and marked verified. The charity is off the payment gateway until you connect it again with the new account."
      : "Saved and marked verified.",
  };
}

/**
 * Take away someone's access to a charity (a volunteer who left, a lost account). Their sign-in
 * stays, as a donor; the charity's pages, exports and donor details close to them at once.
 */
export async function removeCharityAdmin(id: string, userId: string, _prev: FormState): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id) || !isUuid(userId)) return { ok: false, message: "Unknown admin." };
  const db = createAdminClient();
  const { data: charity } = await db.from("charities").select("name_en").eq("id", id).maybeSingle();
  const { data: profile } = await db.from("profiles").select("email").eq("id", userId).maybeSingle();
  // The database refuses to remove the last owner (22/11/2026), so a charity is never left with nobody in charge.
  const { data: outcome, error } = await db.rpc("remove_charity_member", { p_charity_id: id, p_user_id: userId });
  if (error) return failed(error);
  if (outcome === "gone") return { ok: false, message: "That person no longer manages this charity." };
  if (outcome === "last_owner") {
    return { ok: false, message: `${profile?.email ?? "This person"} is the charity's only owner, so they weren't removed. Make someone else on the team the owner first, then remove them.` };
  }
  await logAudit({ actorUserId: admin.userId, action: "charity.admin_removed", entityType: "charity", entityId: id, details: { user_id: userId, by: "platform" } });
  const emailed = profile?.email && charity ? await notifyCharity(adminRemovedEmail(profile.email as string, charity.name_en)) : false;
  await refresh(id);
  return { ok: true, message: `${profile?.email ?? "That person"} can no longer manage this charity.${profile?.email && !emailed ? " We couldn't email them, so please let them know." : ""}` };
}

/**
 * Hand a charity's ownership to someone already on its team (an owner who left, or asked to hand over). The owner
 * decides the bank account and the team, so only Givezy does this, after checking with the charity. The old owner
 * stays on as an admin (remove them separately if needed); both are emailed, so a handover nobody asked for is noticed.
 */
export async function makeCharityOwner(id: string, userId: string, _prev: FormState): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id) || !isUuid(userId)) return { ok: false, message: "Unknown admin." };
  const db = createAdminClient();
  const { data: charity } = await db.from("charities").select("name_en").eq("id", id).maybeSingle();
  const { data: team } = await db.from("charity_admins").select("user_id, role").eq("charity_id", id);
  const oldOwners = (team ?? []).filter((m) => m.role === "owner" && m.user_id !== userId).map((m) => m.user_id as string);
  const { data: people } = await db.from("profiles").select("id, email").in("id", [userId, ...oldOwners]);
  const emailOf = new Map((people ?? []).map((p) => [p.id as string, p.email as string]));
  const { data: outcome, error } = await db.rpc("make_charity_owner", { p_charity_id: id, p_user_id: userId });
  if (error) return failed(error);
  if (outcome === "gone") return { ok: false, message: "That person no longer manages this charity. Nothing was changed." };
  if (outcome === "already") return { ok: true, message: `${emailOf.get(userId) ?? "They"} already own this charity. Nothing was changed.` };
  await logAudit({ actorUserId: admin.userId, action: "charity.owner_changed", entityType: "charity", entityId: id, details: { to: userId, from: oldOwners } });
  // Everyone told of the handover who couldn't be emailed (no address, or the email didn't go).
  const notTold: string[] = [];
  for (const person of [userId, ...oldOwners]) {
    const email = emailOf.get(person);
    const told = email && charity ? await notifyCharity(ownerChangedEmail(email, charity.name_en, person === userId)) : false;
    if (!told) notTold.push(email ?? (person === userId ? "the new owner" : "the previous owner"));
  }
  await refresh(id);
  const emailWords = !notTold.length
    ? oldOwners.length ? " Both have been emailed." : " They've been emailed."
    : ` We couldn't email ${notTold.join(" or ")}, so please let ${notTold.length === 1 ? "them" : "them both"} know.`;
  return { ok: true, message: `${emailOf.get(userId) ?? "They"} now own this charity.${oldOwners.length ? " The previous owner stays on the team as an admin." : ""}${emailWords}` };
}

/**
 * Someone lost the phone with their authenticator app. After checking who they are (a call to a
 * number we already have, not one they give now), remove it so they can set up a new one. The
 * person is emailed, so the real owner hears about it if it wasn't them.
 */
export async function resetSecondStep(id: string, userId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id) || !isUuid(userId)) return { ok: false, message: "Unknown admin." };
  const how = String(formData.get("reason") ?? "").trim();
  if (how.length < 5) return { ok: false, fieldErrors: { reason: "Say how you checked it was really them, in at least 5 characters" } };
  if (userId === admin.userId) return { ok: false, message: "You can't reset your own second step here. Ask another platform admin." };
  const db = createAdminClient();
  const member = await db.from("charity_admins").select("user_id").eq("charity_id", id).eq("user_id", userId).maybeSingle();
  if (!member.data) return { ok: false, message: "That person doesn't manage this charity." };
  // A Givezy admin's second step is never reset from a charity's page (security review 18/11/2026).
  const target = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (target.error) return failed(target.error);
  if (target.data?.role === "platform_admin") return { ok: false, message: "That person is a Givezy admin. Their second step can't be reset here." };
  const factors = await db.auth.admin.mfa.listFactors({ userId });
  if (factors.error) return failed(factors.error);
  const list = factors.data.factors ?? [];
  if (!list.length) return { ok: false, message: "They have no authenticator set up, so there is nothing to reset." };
  for (const f of list) {
    const del = await db.auth.admin.mfa.deleteFactor({ userId, id: f.id });
    if (del.error) return failed(del.error);
  }
  const { data: profile } = await db.from("profiles").select("email").eq("id", userId).maybeSingle();
  await logAudit({ actorUserId: admin.userId, action: "charity.admin_second_step_reset", entityType: "charity", entityId: id, details: { user_id: userId, checked: how.slice(0, 500) } });
  const emailed = profile?.email ? await notifyCharity(secondStepResetEmail(profile.email as string)) : false;
  await refresh(id);
  return {
    ok: true,
    message: emailed
      ? "Reset. They'll set up a new authenticator app next time they sign in, and they've been emailed."
      : "Reset. They'll set up a new authenticator app next time they sign in. We couldn't email them, so please let them know.",
  };
}

/**
 * Add a document for the charity after it has applied (it can't, by design): a new SARS s18A
 * letter or a signed receipting mandate it emailed us. Kept with the others as the record.
 */
export async function adminUploadDocument(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id)) return { ok: false, message: "Unknown charity." };
  const type = String(formData.get("document_type") ?? "") as DocumentType;
  const file = formData.get("file");
  const signedOn = String(formData.get("signed_on") ?? "").trim() || null;
  if (!Object.hasOwn(documentTypes, type)) return { ok: false, fieldErrors: { document_type: "Choose a document type" } };
  if (!(file instanceof File) || file.size === 0) return { ok: false, fieldErrors: { file: "Choose a file" } };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, fieldErrors: { file: "Files must be 4 MB or smaller" } };
  if (!(DOCUMENT_MIME as readonly string[]).includes(file.type) || !(await isRealDocument(file))) {
    return { ok: false, fieldErrors: { file: "Upload a PDF, JPG or PNG" } };
  }
  if (type === "receipting_mandate") {
    if (!signedOn || !/^\d{4}-\d{2}-\d{2}$/.test(signedOn)) return { ok: false, fieldErrors: { signed_on: "Enter the date the mandate was signed" } };
    if (signedOn > isoDateInJhb()) return { ok: false, fieldErrors: { signed_on: "The signing date can't be in the future" } };
  }
  const db = createAdminClient();
  const ext = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[file.type];
  const path = `${id}/${type}-${crypto.randomUUID()}.${ext}`;
  const upload = await db.storage.from("charity-documents").upload(path, file, { contentType: file.type, upsert: false });
  if (upload.error) return failed(upload.error);
  const { error } = await db.from("charity_documents").insert({
    charity_id: id,
    document_type: type,
    storage_path: path,
    file_name: file.name.slice(0, 200),
    signed_on: type === "receipting_mandate" ? signedOn : null,
    uploaded_by: admin.userId,
  });
  if (error) {
    await db.storage.from("charity-documents").remove([path]);
    return failed(error);
  }
  await logAudit({ actorUserId: admin.userId, action: "charity.document_added", entityType: "charity", entityId: id, details: { document_type: type } });
  await refresh(id);
  return { ok: true, message: "Uploaded." };
}

/**
 * Set up s18A receipts for a charity that was approved without them (it got SARS approval later,
 * or the boxes weren't ticked at approval). Same checks as at approval.
 */
export async function setUpReceipts(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const { charity, priv, documents } = await loadCharityForManager(id);
  if (charity.status !== "approved" && charity.status !== "suspended") return { ok: false, message: "Use the approval form for applications." };
  const reference = String(formData.get("s18a_reference") ?? "").trim();
  if (!reference) return { ok: false, fieldErrors: { s18a_reference: "Enter the s18A reference number from the SARS letter" } };
  // The same limit as the database (charity_numbers_length) and the charity's own form: never cut silently.
  if (reference.length > 40) return { ok: false, fieldErrors: { s18a_reference: "The s18A reference number is at most 40 characters. Check it against the SARS letter" } };
  const confirmS18a = formData.get("confirm_s18a") === "on";
  const confirmMandate = formData.get("confirm_mandate") === "on";
  // Already set up, but the reference number is missing (or wrong): the s18A receipts box on this page shows again
  // for it, with nothing to tick (21/11/2026 review), so the reference alone is saved and nobody is emailed again.
  const alreadySetUp = charity.is_s18a && Boolean(charity.mandate_signed_at);
  if (alreadySetUp) {
    const { error } = await createAdminClient().from("charities").update({ s18a_reference: reference }).eq("id", id);
    if (error) return failed(error);
    await logAudit({ actorUserId: admin.userId, action: "charity.receipts_set_up", entityType: "charity", entityId: id, details: { s18a_reference: reference, reference_only: true } });
    await refresh(id, charity.slug);
    return { ok: true, message: "Saved the s18A reference number. Receipts were already set up, so the charity wasn't emailed." };
  }
  if (!confirmS18a && !confirmMandate) return { ok: false, message: "Tick what you have confirmed." };

  const now = new Date().toISOString();
  const update: Record<string, unknown> = { s18a_reference: reference };
  if (confirmS18a) {
    if (!documents.some((d) => d.document_type === "s18a_approval")) return { ok: false, message: "Upload the SARS s18A approval letter first." };
    update.is_s18a = true;
    update.s18a_confirmed_at = now;
  }
  if (confirmMandate) {
    const mandate = documents.filter((d) => d.document_type === "receipting_mandate").at(-1);
    if (!mandate?.signed_on) return { ok: false, message: "Upload the signed mandate, with its signing date, first." };
    update.mandate_signed_at = saMidnight(mandate.signed_on);
    update.mandate_document_path = mandate.storage_path;
  }
  // Once both are confirmed, the charities_s18a_period trigger opens an approval period in the same write: only gifts
  // paid from then on (or in an earlier period) go on s18A receipts (23/11/2026).
  const { error } = await createAdminClient().from("charities").update(update).eq("id", id);
  if (error) return failed(error);
  await logAudit({
    actorUserId: admin.userId,
    action: "charity.receipts_set_up",
    entityType: "charity",
    entityId: id,
    details: { s18a_reference: reference, s18a_confirmed: confirmS18a, mandate_confirmed: confirmMandate },
  });
  const ready = (confirmS18a || charity.is_s18a) && (confirmMandate || Boolean(charity.mandate_signed_at));
  const emailed = ready && priv?.contact_email ? await notifyCharity(receiptsReadyEmail(priv.contact_email, charity.name_en, id)) : false;
  await refresh(id, charity.slug);
  return {
    ok: true,
    message: !ready
      ? "Saved. Receipts start once both the s18A approval and the mandate are confirmed."
      : emailed
        ? "s18A receipts are set up, and the charity has been emailed."
        : `s18A receipts are set up. ${priv?.contact_email ? NOT_EMAILED : "(No contact email on file, so nobody was emailed.)"}`,
  };
}

/** Ask the payment provider about the charity's bank account again (for example after it couldn't be reached). */
export async function recheckBank(id: string): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id)) return { ok: false, message: "Unknown charity." };
  const r = await checkCharityBank(id, admin.userId);
  revalidatePath(`/admin/charities/${id}`);
  if (!r) return { ok: false, message: "There's no bank account to check, or the check couldn't be saved. Try again in a minute." };
  return { ok: true, message: r.outcome === "checked" ? "Checked. The answer is shown above." : "The payment provider couldn't be asked just now. Nothing is held up by it; try again later." };
}

/** Why connecting a charity to the gateway failed, in plain words: what happened, what was kept, what to do. */
function connectProblem(e: GatewayError): string {
  if (e.unreachable) return "The payment provider couldn't be reached, so the charity isn't connected yet. Nothing was changed. Try again in a minute.";
  if (e.refused) {
    const why = e.said ? ` It said: "${e.said}".` : "";
    return `The payment provider didn't accept this charity's bank details, so it isn't connected yet.${why} Check the details against the charity's bank confirmation letter, change them if needed, then try again.`;
  }
  // A wrong or changed key, or the provider failing: never its own message, which names the gateway.
  return "The payment provider answered with an error, so the charity isn't connected yet. Nothing was changed. Try again in a minute; if it keeps happening, check the payment settings on the Settings check page.";
}

/**
 * Before database change 20261123000009 (`set_charity_gateway_ref`): the bank account is read again and the reference is
 * saved only if it is still the one sent to the payment provider. The function, once in, does the same while holding the
 * charity, so nothing can change in between.
 */
async function saveRefChecked(a: { p_charity_id: string; p_gateway: string; p_account_ref: string; p_account_number_encrypted: string; p_bank_verified_at: string }): Promise<{ data: boolean | null; error: PostgrestError | null }> {
  const db = createAdminClient();
  const { data: now, error: readError } = await db.from("charity_private").select("bank_account_number_encrypted, bank_verified_at").eq("charity_id", a.p_charity_id).single();
  if (readError) return { data: null, error: readError };
  if (now.bank_account_number_encrypted !== a.p_account_number_encrypted || now.bank_verified_at !== a.p_bank_verified_at) return { data: false, error: null };
  const { error } = await db.from("charities").update({ gateway: a.p_gateway, gateway_subaccount_ref: a.p_account_ref }).eq("id", a.p_charity_id);
  return error ? { data: null, error } : { data: true, error: null };
}

/**
 * Correct the details that print on the charity's s18A receipts (06/12/2026): legal name, NPO, PBO and s18A reference
 * numbers, registered address. Only for an approved or suspended charity, which can no longer change them itself.
 * The page asks first. Receipts already issued keep their own snapshot (the database refuses to change one); new
 * receipts print the corrected details. Every change is in the audit trail with what it was and what it is now, and the
 * charity's contact is emailed the list.
 */
export async function correctReceiptDetails(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id)) return { ok: false, message: "Unknown charity." };
  const parsed = receiptDetailsSchema.safeParse(formToObject(formData));
  if (!parsed.success) return zodErrors(parsed.error);
  const v = parsed.data;

  const db = createAdminClient();
  const { data: row, error: readError } = await db
    .from("charities")
    .select(`id, slug, name_en, status, is_s18a, updated_at, ${RECEIPT_DETAIL_FIELDS.join(", ")}`)
    .eq("id", id)
    .maybeSingle();
  if (readError) return failed(readError);
  if (!row) return { ok: false, message: "Unknown charity." };
  const charity = row as unknown as { id: string; slug: string; name_en: string; status: string; is_s18a: boolean; updated_at: string } & ReceiptDetailValues;
  if (charity.status !== "approved" && charity.status !== "suspended") {
    return { ok: false, message: "Only an approved or suspended charity's details are corrected here. Nothing was changed. Before approval, send the application back for changes." };
  }
  // A receipt run being issued right now reads these details for each receipt: a correction part-way through would
  // leave one run printing two versions. Wait for it to finish (or be marked stopped) first.
  // The tiny gap between this check and the update below is accepted: each pass of a run reads the details once.
  let underway: Awaited<ReturnType<typeof charityRunUnderway>>;
  try {
    underway = await charityRunUnderway(id);
  } catch (e) {
    console.error(e);
    return { ok: false, message: "We couldn't check whether this charity's s18A receipts are being issued. Nothing was changed. Please try again." };
  }
  if (underway === "issuing") return { ok: false, message: RUN_ISSUING };
  if (underway === "remaining") return { ok: false, message: RUN_REMAINING };
  if (charity.is_s18a && !v.s18a_reference) return { ok: false, message: "Please fix the highlighted fields.", fieldErrors: { s18a_reference: S18A_REFERENCE_NEEDED } };

  const before = receiptDetailValues(charity);
  // What the form showed must still be what is saved: someone else's correction is never overwritten unseen.
  if (String(formData.get(SEEN_FIELD) ?? "") !== seenDetails(before)) {
    return { ok: false, message: "Someone changed these details while you had the page open, so nothing was saved. Refresh the page to see them, then correct them again." };
  }
  const after = receiptDetailValues(v);
  const changes = receiptDetailChanges(before, after);
  if (!changes.length) return { ok: false, message: "Nothing to save: these are the details already on record." };

  const patch = Object.fromEntries(changes.map((c) => [c.field, c.to]));
  // Only if nothing changed the charity between reading it and now.
  const { data: saved, error } = await db.from("charities").update(patch).eq("id", id).eq("updated_at", charity.updated_at).select("id");
  if (error) {
    console.error(error);
    return { ok: false, message: "That didn't save, so nothing was changed: the receipts still print the old details. Please try again." };
  }
  if (!saved?.length) return { ok: false, message: "Someone changed this charity just now, so nothing was saved. Refresh the page to see where it stands, then correct the details again." };

  const numbersChanged = changes.some((c) => c.field === "npo_number" || c.field === "pbo_number");
  const sameNumber = numbersChanged ? await charitiesWithSameNumber({ id, npo_number: after.npo_number, pbo_number: after.pbo_number }).catch(() => []) : [];
  // The details are saved by now: a failed audit write must not read as "not saved" (a retry would then be refused as
  // someone else's change). It is said plainly, and the charity is still told.
  let audited = true;
  try {
    await logAudit({
      actorUserId: admin.userId,
      action: "charity.receipt_details_corrected",
      entityType: "charity",
      entityId: id,
      details: {
        changes: changesForAudit(changes),
        checked_against: v[CHECKED_AGAINST_FIELD],
        ...(sameNumber.length ? { same_number_as: sameNumber.map((o) => o.id) } : {}),
      },
    });
  } catch (e) {
    console.error("[admin] receipt details corrected, audit entry not written", e);
    audited = false;
  }

  const { data: priv } = await db.from("charity_private").select("contact_email").eq("charity_id", id).maybeSingle();
  const contactEmail = (priv?.contact_email as string | null | undefined) ?? null;
  const emailed = contactEmail ? await notifyCharity(receiptDetailsCorrectedEmail(contactEmail, charity.name_en, formatDate(new Date()), changes.map(changeLine))) : false;
  // Saved by now: a failed page refresh must never read as "may not have gone through".
  await refresh(id, charity.slug).catch((e: unknown) => console.error("[admin] receipt details saved, page refresh failed", e));
  const key: CorrectedKey = !contactEmail ? "no-contact" : emailed ? "emailed" : "not-emailed";
  if (!audited) return { ok: false, message: auditNotWrittenMessage(changes.map(changeLine), key) };
  redirect(`/admin/charities/${id}?corrected=${key}#receipt-details`);
}

/**
 * Mark a charity as a founding charity, or take the mark off (Yehuda, 09/12/2026): a founding charity pays no cut of
 * its gifts, for life, once the platform fee is switched on. Audited each way. Only a gift started after the change
 * is affected: a gift already started keeps the cut it was set up with.
 */
export async function setFoundingCharity(id: string, founding: boolean, _prev: FormState): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isUuid(id)) return { ok: false, message: "That charity wasn't found." };
  if (!cutColumnsReady()) return { ok: false, message: "This isn't available until the platform fee's database change is applied." };
  const { data, error } = await createAdminClient().from("charities").update({ is_founding: founding }).eq("id", id).eq("is_founding", !founding).select("id, slug");
  if (error) return failed(error);
  if (!data?.length) return { ok: false, message: "Someone else changed this charity just now. Refresh the page to see where it stands." };
  await logAudit({ actorUserId: admin.userId, action: founding ? "charity.founding_set" : "charity.founding_removed", entityType: "charity", entityId: id });
  await refresh(id, data[0].slug as string);
  return { ok: true, message: founding ? "Marked as a founding charity." : "No longer a founding charity." };
}
