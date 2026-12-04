"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth";
import { DONOR_RECORD_REFUSED, ERASE_KEPT_TEXT, donorRecordErasure, eraseDonor, hasAccountFor } from "@/lib/privacy/erase";
import { createAdminClient } from "@/lib/supabase/admin";
import type { FormState } from "@/lib/form";

/** Close a privacy request with a short reply the person sees on their "Your information" page. */
export async function closeRequest(id: string, formData: FormData) {
  const admin = await requirePlatformAdmin();
  const status = formData.get("status") === "declined" ? "declined" : "done";
  const response = String(formData.get("response") ?? "").trim().slice(0, 2000) || null;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const { error } = await createAdminClient()
    .from("data_requests")
    .update({ status, response, closed_at: new Date().toISOString(), closed_by: admin.userId })
    .eq("id", id)
    .eq("status", "open");
  if (error) throw error;
  await logAudit({ actorUserId: admin.userId, action: `privacy.request_${status}`, entityType: "data_request", entityId: id });
  revalidatePath("/admin/requests");
}

/**
 * Carry out a person's request to delete their information, then close it. Only for a "delete"
 * request that is still open, and only after the admin ticks that they have checked who is asking.
 */
export async function eraseForRequest(id: string, formData: FormData) {
  const admin = await requirePlatformAdmin();
  if (!/^[0-9a-f-]{36}$/i.test(id) || formData.get("checked") !== "on") redirect("/admin/requests?erased=unchecked");
  const db = createAdminClient();
  const { data: request, error } = await db.from("data_requests").select("id, user_id, kind, status").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!request || request.kind !== "delete" || request.status !== "open") redirect("/admin/requests?erased=notfound");

  const summary = await eraseDonor({ userId: request.user_id as string, actorUserId: admin.userId });
  // If their sign-in account is gone, the request went with it. Otherwise close it with what was done.
  await db
    .from("data_requests")
    .update({
      status: "done",
      response: `Your information has been erased. ${ERASE_KEPT_TEXT}${summary.note ? ` (${summary.note})` : ""}`,
      closed_at: new Date().toISOString(),
      closed_by: admin.userId,
    })
    .eq("id", id);
  revalidatePath("/admin/requests");
  redirect(`/admin/requests?erased=${summary.accountDeleted ? "full" : "kept"}&donors=${summary.donors}`);
}

const emailSchema = z.object({ email: z.email(), again: z.email() });

const HAS_ACCOUNT_WITH_REQUEST = "Nothing was erased. That address has a sign-in account and a delete request open: erase it from that request above.";
const HAS_ACCOUNT_NO_REQUEST =
  "Nothing was erased. That address has a sign-in account, and it has no delete request open. Ask the person to sign in and delete it themselves: in the Givezy app under Account, Delete my account, or on the website under Account, Your information, Delete my account. A request from the website then shows on this page for you to erase.";

/** Whether the sign-in account with this address has a delete request still open (listed on this page). */
async function hasOpenDeleteRequest(email: string): Promise<boolean> {
  const db = createAdminClient();
  const { data: people, error } = await db.from("profiles").select("id").eq("email", email.trim().toLowerCase());
  if (error) throw error;
  const ids = (people ?? []).map((p) => p.id as string);
  if (!ids.length) return false;
  const { data: open, error: openError } = await db.from("data_requests").select("id").eq("kind", "delete").eq("status", "open").in("user_id", ids).limit(1);
  if (openError) throw openError;
  return (open ?? []).length > 0;
}

/**
 * Erase a donor who gave as a guest (no account) and asked by email. A mistake (the two addresses differ, the box isn't ticked, the
 * address has an account) is shown next to the form and what was typed stays. Success goes to the summary.
 */
export async function eraseByEmailForm(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  const email = String(formData.get("email") ?? "").trim();
  const again = String(formData.get("again") ?? "").trim();
  const parsed = emailSchema.safeParse({ email, again });
  if (!parsed.success) return { ok: false, message: "Nothing was erased. Check the email address.", fieldErrors: { email: "Enter a valid email address" } };
  if (parsed.data.email.toLowerCase() !== parsed.data.again.toLowerCase()) return { ok: false, message: "Nothing was erased.", fieldErrors: { again: "The two addresses are not the same" } };
  if (formData.get("checked") !== "on") return { ok: false, message: "Nothing was erased. Tick the box to confirm you have checked who is asking." };
  if (await hasAccountFor(parsed.data.email)) {
    // Say what is true (02/12/2026): point at their request only when one is open, otherwise the person's own way to delete.
    return { ok: false, message: (await hasOpenDeleteRequest(parsed.data.email)) ? HAS_ACCOUNT_WITH_REQUEST : HAS_ACCOUNT_NO_REQUEST };
  }
  const summary = await eraseDonor({ email: parsed.data.email, actorUserId: admin.userId });
  revalidatePath("/admin/requests");
  redirect(`/admin/requests?erased=guest&donors=${summary.donors}&other=${summary.other_records}`);
}

/**
 * Erase one donor record a charity recorded without an email (review 04/12/2026): there is no address or account to
 * find them by, so Admin erases them from the charity's donor page, by the record's id. The same erasure, audit entry
 * (counts only) and placeholders as every other erasure. Asked first on the page; the second sign-in step is checked.
 */
export async function eraseDonorRecordForm(charityId: string, donorId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (formData.get("checked") !== "on") return { ok: false, message: "Nothing was erased. Tick the box to confirm you have checked who is asking." };
  const state = await donorRecordErasure(donorId, charityId);
  if (state !== "recorded") return { ok: false, message: DONOR_RECORD_REFUSED[state] };
  const summary = await eraseDonor({ donorIds: [donorId], actorUserId: admin.userId });
  revalidatePath(`/charity-admin/${charityId}/donors`);
  revalidatePath(`/charity-admin/${charityId}/donors/${donorId}`);
  redirect(`/charity-admin/${charityId}/donors/${donorId}?erased=${summary.donors}`);
}
