"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { monthlyChangeFor } from "@/lib/donations/monthly-result";

const allowed = new Set(["paused", "active", "cancelled"]);

/** Pause, resume or cancel one of the signed-in donor's own monthly donations (the database checks it is theirs). */
export async function changeMonthly(formData: FormData) {
  await requireViewer("/account");
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !allowed.has(status)) redirect("/account?monthly=error");
  const db = await createClient();
  // Held by Givezy for a disputed payment (07/12/2026): the database refuses to resume it, and the page says why. The
  // hold is read from the monthly donation itself (before, and again if the database refuses), never from the wording
  // of the refusal, so rewording it can't turn "held" into "try again".
  if (status === "active" && (await heldByGivezy(db, id))) redirect(`/account?monthly=held&m=${id}`);
  const { error } = await db.rpc("set_my_recurring_status", { p_id: id, p_status: status });
  if (error) redirect(status === "active" && (await heldByGivezy(db, id)) ? `/account?monthly=held&m=${id}` : "/account?monthly=error");
  revalidatePath("/account");
  // Back with what changed and which one, so the page can say what happened and offer to take it back.
  const change = monthlyChangeFor(status, String(formData.get("from") ?? "") === "failed");
  redirect(change ? `/account?monthly=${change}&m=${id}` : "/account?monthly=error");
}

type HoldReadDb = {
  from(table: "recurring_donations"): {
    select(columns: "held_reason"): { eq(column: "id", value: string): { maybeSingle(): PromiseLike<{ data: { held_reason?: string | null } | null; error: unknown }> } };
  };
};

/**
 * Givezy holds this monthly donation (held_reason is set), read as the donor (they may read their own). A failed read
 * counts as not held: the database's own check (set_my_recurring_status) still refuses, and the page says "try again".
 */
async function heldByGivezy(db: unknown, id: string): Promise<boolean> {
  const { data, error } = await (db as HoldReadDb).from("recurring_donations").select("held_reason").eq("id", id).maybeSingle();
  return !error && typeof data?.held_reason === "string" && data.held_reason !== "";
}
