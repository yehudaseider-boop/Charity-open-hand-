"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { agreeToNewCardCharge, stopCoveringCardCharge, undoAgreedCardCharge, type ChoiceOutcome } from "@/lib/donations/card-charge-choice";

/**
 * The account page's answers when the card charge on a monthly donation has changed (Yehuda, 07/12/2026): agree to the
 * new amount, stop covering the card charge (the page asks first), or undo an agreement just made. Each sends the page
 * back with what happened (`?charge=`) and which monthly donation (`&m=`), so it can say so and offer Undo.
 */

const ID = /^[0-9a-f-]{36}$/i;

function read(formData: FormData): { id: string; seen: number } | null {
  const id = String(formData.get("id") ?? "");
  const seenText = String(formData.get("seen") ?? "");
  const seen = /^\d{1,12}$/.test(seenText) ? Number(seenText) : NaN;
  return ID.test(id) ? { id, seen } : null;
}

function back(outcome: ChoiceOutcome, id: string): never {
  revalidatePath("/account");
  // An agreement Undo can't take back (its record wasn't written) comes back without the Undo button (`u=0`).
  const noUndo = outcome.ok && outcome.kind === "agreed" && !outcome.undoable ? "&u=0" : "";
  redirect(`/account?charge=${outcome.ok ? outcome.kind : outcome.reason}&m=${id}${noUndo}`);
}

export async function agreeCardCharge(formData: FormData) {
  const viewer = await requireViewer("/account");
  const f = read(formData);
  if (!f || !Number.isSafeInteger(f.seen)) redirect("/account?charge=error");
  back(await agreeToNewCardCharge(viewer.userId, f.id, f.seen, "website"), f.id);
}

export async function stopCardCharge(formData: FormData) {
  const viewer = await requireViewer("/account");
  const f = read(formData);
  if (!f || !Number.isSafeInteger(f.seen)) redirect("/account?charge=error");
  back(await stopCoveringCardCharge(viewer.userId, f.id, f.seen, "website"), f.id);
}

export async function undoCardCharge(formData: FormData) {
  const viewer = await requireViewer("/account");
  const f = read(formData);
  if (!f) redirect("/account?charge=error");
  back(await undoAgreedCardCharge(viewer.userId, f.id, "website"), f.id);
}
