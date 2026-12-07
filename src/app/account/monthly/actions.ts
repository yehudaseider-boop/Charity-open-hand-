"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDisputeHoldRefusal, monthlyChangeFor } from "@/lib/donations/monthly-result";

const allowed = new Set(["paused", "active", "cancelled"]);

/** Pause, resume or cancel one of the signed-in donor's own monthly donations (the database checks it is theirs). */
export async function changeMonthly(formData: FormData) {
  await requireViewer("/account");
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !allowed.has(status)) redirect("/account?monthly=error");
  const { error } = await (await createClient()).rpc("set_my_recurring_status", { p_id: id, p_status: status });
  // Held by Givezy for a disputed payment (07/12/2026): the database refuses to resume it, and the page says why.
  if (error) redirect(status === "active" && isDisputeHoldRefusal(error.message) ? `/account?monthly=held&m=${id}` : "/account?monthly=error");
  revalidatePath("/account");
  // Back with what changed and which one, so the page can say what happened and offer to take it back.
  const change = monthlyChangeFor(status, String(formData.get("from") ?? "") === "failed");
  redirect(change ? `/account?monthly=${change}&m=${id}` : "/account?monthly=error");
}
