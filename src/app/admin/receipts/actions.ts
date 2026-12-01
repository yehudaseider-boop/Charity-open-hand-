"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { logAudit } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth";
import type { FormState } from "@/lib/form";
import { formatRand } from "@/lib/money";
import { remainingText } from "@/lib/receipts/issue";
import { allowReceiptEmailAgain, cancelRun, finishRun, markReceiptEmailArrived, markRunStopped, REQUEST_MS, signOffRun, type SignOffResult } from "@/lib/receipts/runs";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Withdraw an issued receipt (a wrong address, a refunded donation, and so on).
 * The receipt is kept, marked void with the reason; it is never deleted. Its
 * donations are then free to go on a new receipt: the charity's receipts page
 * lists the donor again, and a replacement is issued once it is approved and signed off.
 */
export async function voidReceipt(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "Receipt not found." };
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 5) return { ok: false, fieldErrors: { reason: "Give a reason for the record, at least 5 characters" } };

  const { data, error } = await createAdminClient()
    .from("s18a_receipts")
    .update({ status: "void", voided_at: new Date().toISOString(), void_reason: reason.slice(0, 2000) })
    .eq("id", id)
    .eq("status", "issued")
    .select("id, details");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "Only an issued receipt can be withdrawn." };

  await logAudit({
    actorUserId: admin.userId,
    action: "receipt.voided",
    entityType: "s18a_receipt",
    entityId: id,
    details: { reason, reference: (data[0].details as { receipt_reference?: string }).receipt_reference },
  });
  revalidatePath("/admin/receipts");
  return { ok: true, message: "Withdrawn. The charity's receipts page now lists this donor again: a replacement goes out once the charity approves it and you check and send the list." };
}

const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

function resultText(r: SignOffResult, what: "issued" | "finished"): FormState {
  if (!r.ok) {
    switch (r.why) {
      case "switched_off":
        return { ok: false, message: "Receipts are switched off (RECEIPTS_ENABLED and RECEIPT_WORDING_CONFIRMED, after the attorney confirms the wording). Nothing was issued." };
      case "changed":
        return { ok: false, message: "The list changed after the charity approved it (a refund or a late payment), so nothing was issued. It has gone back to the charity to check again." };
      case "gone":
        return { ok: false, message: "This run is no longer waiting: someone else may have sent it, or it was taken back. Nothing more was done." };
      default:
        return { ok: false, message: r.message ?? "Something went wrong. Nothing more was done." };
    }
  }
  const s = r.summary;
  const parts = [
    what === "issued" ? `${s.issued} of ${s.planned} receipts issued` : "Finished",
    `${s.pdfsMade} PDFs made`,
    r.emailed ? `${s.emailed} emailed` : "nothing emailed (SITE_URL is not set)",
  ];
  const problems = s.failed.length + s.emailFailed;
  return {
    ok: problems === 0 && !(s.remaining && s.remaining > 0),
    message: `${parts.join(", ")}.${remainingText(s) ? ` ${remainingText(s)}` : ""}${problems ? ` ${problems} ${problems === 1 ? "step" : "steps"} failed: ${s.failed.map((f) => f.message).slice(0, 3).join("; ")}${s.emailFailed ? `${s.failed.length ? "; " : ""}${s.emailFailed} emails` : ""}. Everything else is done. Use "Finish" to try those again.` : ""}`,
  };
}

/** Givezy's sign-off on a list a charity approved: issue, make the PDFs and email them. */
export async function signOffReceipts(runId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  // The request's 60 seconds started when it arrived: the job's time budget counts from here, not after the checks
  // below (review 30/11/2026), so the spare it keeps before the platform stops the request is never eaten.
  const deadline = Date.now() + REQUEST_MS;
  const admin = await requirePlatformAdmin();
  if (!isId(runId)) return { ok: false, message: "Run not found." };
  const r = await signOffRun({ runId, userId: admin.userId, deadline });
  revalidatePath("/admin/receipts");
  // Done, or sent back because the list changed: the page says what happened from the run's own
  // record, so it survives the refresh (the run leaves the waiting list either way).
  if (r.ok || r.why === "changed") redirect(`/admin/receipts?run=${runId}`);
  return resultText(r, "issued");
}

/** Make PDFs and send emails still missing for a finished run. Issues nothing new. */
export async function finishReceipts(runId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  const deadline = Date.now() + REQUEST_MS;
  const admin = await requirePlatformAdmin();
  if (!isId(runId)) return { ok: false, message: "Run not found." };
  const r = await finishRun({ runId, userId: admin.userId, deadline });
  revalidatePath("/admin/receipts");
  if (r.ok) redirect(`/admin/receipts?run=${runId}`);
  return resultText(r, "finished");
}

/**
 * A receipt email that may or may not have gone (a send cut off, or a run that stopped while sending): a person checks
 * with the donor, then says it arrived or that it can go again (23/11/2026). Givezy admins only, after the second step.
 */
export async function receiptEmailArrived(receiptId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isId(receiptId)) return { ok: false, message: "Receipt not found." };
  const r = await markReceiptEmailArrived({ receiptId, userId: admin.userId });
  revalidatePath("/admin/receipts");
  if (!r.ok) return { ok: false, message: "This receipt is no longer waiting on a check (someone already settled it, or it was withdrawn). Nothing was changed." };
  return { ok: true, message: "Recorded: the donor has this receipt. It is marked emailed and will not be sent again." };
}

export async function receiptEmailSendAgain(receiptId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isId(receiptId)) return { ok: false, message: "Receipt not found." };
  const r = await allowReceiptEmailAgain({ receiptId, userId: admin.userId });
  revalidatePath("/admin/receipts");
  if (!r.ok) return { ok: false, message: "This receipt is no longer waiting on a check (someone already settled it, or it was withdrawn). Nothing was changed." };
  return { ok: true, message: "Cleared. The receipt will be emailed again the next time Finish runs or the daily job does." };
}

/** Send a list back to the charity, with the reason it sees. */
export async function sendBackReceipts(runId: string, totalCents: number, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isId(runId)) return { ok: false, message: "Run not found." };
  const reason = String(formData.get("reason") ?? "").trim().replace(/\s+/g, " ");
  if (reason.length < 5) return { ok: false, fieldErrors: { reason: "Tell the charity why, in at least 5 characters" } };
  const ok = await cancelRun({ runId, userId: admin.userId, reason: reason.slice(0, 300) });
  revalidatePath("/admin/receipts");
  if (!ok) return { ok: false, message: "This list is no longer waiting for your check. Nothing was changed." };
  return { ok: true, message: `Sent back. The charity sees your reason and the list (${formatRand(totalCents)}) to approve again.` };
}

/** A sign-off that stopped part way: mark it done so Finish can make the rest. Never issues anything. */
export async function markReceiptsStopped(runId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isId(runId)) return { ok: false, message: "Run not found." };
  const ok = await markRunStopped({ runId, userId: admin.userId });
  revalidatePath("/admin/receipts");
  if (!ok) return { ok: false, message: "This run isn't stuck (it finished, or it's still within its first 15 minutes). Nothing was changed." };
  redirect(`/admin/receipts?run=${runId}`);
}
