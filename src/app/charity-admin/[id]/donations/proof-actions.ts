"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { recordAction } from "@/lib/charity/charity-actions";
import { checkChosenGifts } from "@/lib/charity/gift-proof";
import { awaitingFinishMessage, checkProofFile, countWaitingForProof, ownRecordedIds, removeProof, saveProof } from "@/lib/charity/gift-proof-store";
import { loadCharityForManager } from "@/lib/charity/queries";
import { isUuid } from "@/lib/ids";
import { proofRefusal } from "@/lib/charity/team";
import type { FormState } from "@/lib/form";

/**
 * Proof for gifts the charity recorded by hand (02/12/2026): add one document for one or more of them, or remove one
 * while none of its gifts is on an s18A receipt. Only someone on the charity's own team in a role that may record gifts
 * (owner, admin, finance): a Givezy admin views proof and accepts or doesn't accept it, but never adds or removes it
 * (Yehuda 07/12/2026, decision 8).
 */
export async function addProof(charityId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  await loadCharityForManager(charityId);
  const refused = await proofRefusal(charityId);
  if (refused) return { ok: false, message: refused };
  const file = formData.get("proof");
  const fileProblem = file instanceof File ? await checkProofFile(file) : "Choose a file";
  const chosen = formData.getAll("gift").map(String);
  const own = await ownRecordedIds(charityId, chosen.filter(isUuid));
  const gifts = checkChosenGifts(chosen, own);
  if (fileProblem || !gifts.ok) {
    return {
      ok: false,
      message: "Some things need fixing. No proof was added yet.",
      fieldErrors: { ...(fileProblem ? { proof: `${fileProblem}${file instanceof File && file.size ? ". Choose another file" : ""}` } : {}), ...(gifts.ok ? {} : { gift: gifts.message }) },
    };
  }
  const saved = await saveProof({ charityId, userId: viewer.userId, file: file as File, donationIds: gifts.ids });
  // The file and the ticks stay on the form: Try again sends them again.
  if (!saved.ok) return { ok: false, message: saved.message };
  revalidatePath(`/charity-admin/${charityId}/donations`);
  revalidatePath(`/charity-admin/${charityId}/receipts`);
  const waiting = await countWaitingForProof(charityId);
  const done = await recordAction(
    charityId,
    viewer.userId,
    "proof_added",
    { fileName: (file as File).name.slice(0, 200), gifts: gifts.ids.length, waiting: waiting ?? 0 },
    { type: "remove_proof", proofId: saved.proofId },
  );
  redirect(`/charity-admin/${charityId}/donations/proof?done=${done}`);
}

/** Remove a document (the wrong file). Asked first on the page: it can't be undone, but it can be added again. */
export async function removeProofDocument(charityId: string, proofId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  const viewer = await requireViewer();
  await loadCharityForManager(charityId);
  const refused = await proofRefusal(charityId);
  if (refused) return { ok: false, message: refused };
  if (!isUuid(proofId)) return { ok: false, message: "Nothing to remove." };
  const r = await removeProof({ charityId, userId: viewer.userId, proofId });
  revalidatePath(`/charity-admin/${charityId}/donations`);
  if (!r.ok) {
    return {
      ok: false,
      message: r.why === "receipted"
        ? "A gift it covers is on an s18A receipt, so it's kept for as long as that receipt. Nothing was removed. If it's wrong, tell us."
        : r.why === "awaiting_sign_off"
          ? "A gift it covers is on the s18A receipt list you approved, and Givezy checks this proof before the receipts go out. Nothing was removed. To change it, take back your approval on the Receipts page first."
          : r.why === "awaiting_finish"
            ? awaitingFinishMessage()
            : "It has already been removed.",
    };
  }
  const done = await recordAction(charityId, viewer.userId, "proof_removed", { fileName: r.fileName }, null);
  redirect(`/charity-admin/${charityId}/donations/proof?done=${done}`);
}
