"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { logAudit } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth";
import type { FormState } from "@/lib/form";
import { formatRand } from "@/lib/money";
import { remainingText } from "@/lib/receipts/issue";
import { allowReceiptEmailAgain, cancelRun, finishRun, getRun, markReceiptEmailArrived, markRunStopped, REQUEST_MS, sendBackListsForProof, signOffRun, type SignOffResult } from "@/lib/receipts/runs";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyReceiptWithdrawn, sendWithdrawalNoticeAgain, withdrawalNotices, type NoticeResult } from "@/lib/receipts/withdrawal-notice";
import { checkNotAcceptedNote } from "@/lib/charity/gift-proof";
import { markProofNotAccepted, proofBeforeReview } from "@/lib/charity/gift-proof-store";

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

  // The donor is told (02/12/2026). Never throws; what happened is said here and kept on the Withdrawn tab. Straight
  // after the withdrawal, before the audit write, so a failed audit write can't lose it (code review 02/12/2026).
  const told = await notifyReceiptWithdrawn(id, "by_hand");
  await logAudit({
    actorUserId: admin.userId,
    action: "receipt.voided",
    entityType: "s18a_receipt",
    entityId: id,
    details: { reason, reference: (data[0].details as { receipt_reference?: string }).receipt_reference },
  });
  revalidatePath("/admin/receipts");
  const next = "The charity's receipts page now lists this donor again: a replacement goes out once the charity approves it and you check and send the list.";
  const ok = told === "sent" || told === "skipped";
  return { ok, message: `Withdrawn. ${withdrawalNoticeText(told)} ${next}` };
}

/** What happened to the email telling the donor, for the page (the same words on the Withdrawn tab). */
function withdrawalNoticeText(r: NoticeResult): string {
  switch (r) {
    case "sent":
      return "The donor was emailed to say so.";
    case "skipped":
      return "The donor wasn't emailed: there is no address to send to, or email is off here for this address. The Withdrawn tab says which.";
    case "already":
      return "The donor has already been emailed about it.";
    case "unknown":
      return "The email telling the donor was cut off part-way, so it may or may not have gone. Ask the donor before sending it again (Withdrawn tab).";
    case "not_set_up":
      return "The donor wasn't emailed: withdrawal emails aren't set up on this database yet (migration 20261202000001). Tell the donor yourself.";
    default:
      return "The email telling the donor didn't go, and nothing else was sent. Use “Send the email again” on the Withdrawn tab.";
  }
}

/** Send the email telling the donor their s18A receipt was withdrawn again: only one that failed or may not have arrived. */
export async function resendWithdrawalNotice(receiptId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  await requirePlatformAdmin();
  if (!isId(receiptId)) return { ok: false, message: "Receipt not found." };
  const r = await sendWithdrawalNoticeAgain(receiptId);
  revalidatePath("/admin/receipts");
  if (r === "already") {
    // Say what is really there (review 05/12/2026): a skipped notice never went, so "already gone" would be untrue.
    const notice = (await withdrawalNotices([receiptId]).catch(() => null))?.get(receiptId);
    if (notice?.status === "skipped") return { ok: false, message: `The donor can't be emailed: ${notice.lastError ?? "there is no address to send to"}. Nothing more was sent.` };
    return { ok: false, message: "This email has already gone, or is being sent right now. Nothing more was sent." };
  }
  return { ok: r === "sent" || r === "skipped", message: withdrawalNoticeText(r) };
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

/**
 * Givezy doesn't accept a proof document for gifts the charity recorded by hand (02/12/2026): those gifts wait for proof
 * again, so the list the charity approved has changed. It goes back to the charity with the note, which the charity
 * also sees beside the document on its proof page.
 *
 * Checked first, with nothing changed until all pass (review 03/12/2026): the document is this list's charity's; none
 * of its gifts is on an issued s18A receipt already (a document can cover gifts on other lists, and marking it would not
 * take that receipt back); and the list is still waiting (sent back before the document is marked, so a list sent in
 * another tab meanwhile is never left issued on a document marked not accepted).
 *
 * Every other list of the charity waiting for this check with gifts the document covers (another tax year on the same
 * bank statement) goes back with it, in one update and with the same note (decision 10, 07/12/2026). Lists being
 * issued or already issued are never touched. The page then says how many lists went back.
 */
export async function notAcceptProof(runId: string, proofId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requirePlatformAdmin();
  if (!isId(runId) || !isId(proofId)) return { ok: false, message: "Not found. Refresh the page." };
  const checked = checkNotAcceptedNote(String(formData.get("note") ?? ""));
  if (!checked.ok) return { ok: false, fieldErrors: { note: checked.message } };
  const [proof, run] = await Promise.all([proofBeforeReview(proofId), getRun(runId)]);
  if (!proof || !run || proof.charityId !== run.charity_id) {
    revalidatePath("/admin/receipts");
    return { ok: false, message: "This document has been removed, or isn't one of this list's. Nothing was changed. Refresh the page." };
  }
  if (proof.status !== "submitted") return { ok: false, message: "This document is already marked not accepted. Nothing was changed." };
  if (proof.onIssuedReceipt) {
    return {
      ok: false,
      message: "A gift this document covers is already on an issued s18A receipt, and marking it not accepted wouldn't take that receipt back. Nothing was changed. If the proof is wrong, withdraw that receipt first, then mark the document.",
    };
  }
  const reason = `Givezy didn't accept a proof document: ${checked.note.replace(/[.\s]+$/, "")}. Add other proof for the gifts it covered, then approve the list again.`.slice(0, 300);
  const sentBack = await cancelRun({ runId, userId: admin.userId, reason });
  if (!sentBack) {
    revalidatePath("/admin/receipts");
    return { ok: false, message: "This list is no longer waiting for your check (it may have been sent already). Nothing was changed. If the proof is wrong, withdraw the receipt it's on." };
  }
  // The other lists with gifts on this document. If they can't be sent back now, the document is still marked: none of
  // them can be issued on it (the database refuses a gift recorded by hand without accepted proof), and each goes back
  // to the charity as changed when it is signed off. The page says so.
  let others: number | null = null;
  try {
    others = (await sendBackListsForProof({ charityId: proof.charityId, taxYears: proof.taxYears, exceptRunId: runId, proofId, userId: admin.userId, reason })).length;
  } catch (e) {
    console.error("[receipts] the other lists on this document were not sent back", proofId, e instanceof Error ? e.message : e);
  }
  const r = await markProofNotAccepted({ proofId, userId: admin.userId, note: checked.note });
  revalidatePath("/admin/receipts");
  // Marked by someone else, or removed, in the moment between: the list has gone back all the same, with the note.
  if (!r.ok) console.error("[receipts] list sent back, but the document could not be marked", proofId, r.why);
  // The list left this page: the run's own record says what happened, with the note (as "Send it back" does), and how
  // many lists went back with it.
  redirect(`/admin/receipts?run=${runId}&lists=${others === null ? "failed" : others + 1}`);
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
