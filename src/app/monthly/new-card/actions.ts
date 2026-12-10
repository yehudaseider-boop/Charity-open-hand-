"use server";

import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth";
import { newCardLinkValid, ownsMonthly, startNewCardPayment } from "@/lib/donations/new-card";
import { hitRateLimit } from "@/lib/rate-limit";

/**
 * Open the payment provider's page to pay this month's monthly donation with a new card. Allowed for the
 * signed-in donor it belongs to, or with the signed link from our email. Nothing is charged or changed here.
 */
export async function payWithNewCard(formData: FormData) {
  const m = String(formData.get("m") ?? "");
  const e = String(formData.get("e") ?? "");
  const s = String(formData.get("s") ?? "");
  // Asked for from the phone app: after paying, the return page offers "Back to the app" (sweep of 18/11/2026).
  const fromApp = String(formData.get("from") ?? "") === "app";
  // `u`: for "page_open", when the page already open can no longer be paid (seconds since 1970), for the message's time.
  const back = (x: string, until?: Date) =>
    `/monthly/new-card?${new URLSearchParams({ m, ...(e && s ? { e, s } : {}), ...(fromApp ? { from: "app" } : {}), x, ...(until ? { u: String(Math.floor(until.getTime() / 1000)) } : {}) })}`;
  const now = new Date();
  const linkValid = newCardLinkValid(m, e, s, now);
  // The sign-in service too busy to answer: "try again" on the page, not "this link doesn't work" (review 10/12/2026).
  const viewer = linkValid ? null : await getViewer().catch(() => "busy" as const);
  if (viewer === "busy") redirect(back("error"));
  const allowed = linkValid || (viewer ? await ownsMonthly(viewer.userId, m) : false);
  if (!allowed) redirect(back("link"));
  // A few tries per monthly donation in ten minutes: each one opens a payment page.
  // A check that fails counts as limited (never as a free pass): the donor is told plainly to try again.
  const limited = await hitRateLimit("monthly-new-card", [`m:${m}`], 5, 10).catch((err) => (console.error(err), null));
  if (limited === null) redirect(back("error"));
  if (limited) redirect(back("limit"));
  let target: string;
  try {
    const r = await startNewCardPayment(m, now, { fromApp });
    if (!r.ok) redirect(back(r.reason, r.reason === "page_open" ? r.until : undefined));
    target = r.redirectUrl;
  } catch (err) {
    if (err instanceof Error && err.message === "NEXT_REDIRECT") throw err;
    if (typeof err === "object" && err !== null && "digest" in err) throw err;
    console.error(err);
    redirect(back("error"));
  }
  redirect(target);
}
