"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { logAudit } from "@/lib/audit";
import { signedInWithPassword } from "@/lib/auth";
import { safeNextPath } from "@/lib/mfa";
import { SET_UP_EXPIRED, WRONG_SETUP_CODE } from "@/lib/mfa-messages";
import { clientIp } from "@/lib/client-ip";
import { codeTryAllowed, codeWasRight, recordWrongCode } from "@/lib/mfa-guard";
import { createClient } from "@/lib/supabase/server";

export type EnrolState = { factorId?: string; qr?: string; secret?: string; error?: string };

/**
 * Starts setting up an authenticator app with a new key. Only when the person asks (Set up, or Get a new key): it clears
 * any half-finished attempt first, so the key from that attempt stops working.
 */
export async function startEnrol(): Promise<EnrolState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // A session started with a password may not set up a second step: it could belong to someone who
  // registered this email before its owner ever signed in (see auth.ts).
  if (!user || (await signedInWithPassword(supabase))) return { error: "Please sign in again." };
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Givezy ${Date.now()}` });
  if (error || !data) return { error: "We couldn't start the set-up. Please try again." };
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/** What a mistyped (or out-of-date) code says while setting up: the same key stays, so they can simply try again. */
const TOO_MANY_TRIES = "Too many tries. Please wait 15 minutes and try again.";
const LOCKED_FOR_THE_DAY =
  "Too many wrong codes, so this sign-in is paused to keep the account safe. You can try again 24 hours after the first of those tries. If that wasn't you, email hello@givezy.co.za.";

/**
 * Finishes setting up a new authenticator (02/12/2026, real-person test). A wrong code answers in words on the same
 * page, keeping the same half-set-up authenticator: the QR code and key the person already scanned still work. Only when
 * that authenticator is gone does it ask for a new key (`expired`). The right code goes on to `next`.
 */
export async function confirmEnrol(formData: FormData): Promise<{ error?: string; expired?: boolean }> {
  const factorId = String(formData.get("factorId") ?? "");
  const code = String(formData.get("code") ?? "").replace(/\s/g, "");
  const next = safeNextPath(formData.get("next"));
  if (!/^[0-9a-f-]{36}$/i.test(factorId) || !/^\d{6}$/.test(code)) return { error: WRONG_SETUP_CODE };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || (await signedInWithPassword(supabase))) redirect(`/login?next=${encodeURIComponent(next)}`);
  const press: string[] = [];
  const allowed = await codeTryAllowed(user.id, clientIp(await headers()), press);
  if (allowed === "day") return { error: LOCKED_FOR_THE_DAY };
  if (allowed === "wait") return { error: TOO_MANY_TRIES };
  const unverified = async () => {
    const { data: factors } = await supabase.auth.mfa.listFactors();
    return (factors?.all ?? []).find((f) => f.id === factorId);
  };
  const factor = await unverified();
  if (!factor) return { expired: true, error: SET_UP_EXPIRED };
  // Already finished (a second press, or another tab): nothing to check again.
  if (factor.status === "verified") redirect(next);
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) {
    if (!(await unverified())) return { expired: true, error: SET_UP_EXPIRED };
    await recordWrongCode(user.id, "set_up");
    return { error: WRONG_SETUP_CODE };
  }
  // A right code doesn't count towards the limits: the daily cap is for wrong codes.
  await codeWasRight(press);
  await logAudit({ actorUserId: user.id, action: "user.mfa_enrolled", entityType: "user", entityId: user.id }).catch((e) => console.error("[mfa] audit not written", e));
  redirect(next);
}

/** Checks the 6-digit code from an authenticator already set up, and lifts this sign-in to the second step. */
export async function verifyCode(formData: FormData) {
  const factorId = String(formData.get("factorId") ?? "");
  const code = String(formData.get("code") ?? "").replace(/\s/g, "");
  const next = safeNextPath(formData.get("next"));
  const back = (error: string) => redirect(`/mfa?error=${error}&next=${encodeURIComponent(next)}`);
  if (!/^[0-9a-f-]{36}$/i.test(factorId) || !/^\d{6}$/.test(code)) back("code");

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || (await signedInWithPassword(supabase))) redirect(`/login?next=${encodeURIComponent(next)}`);
  // A code is six digits: a slow guess is still a guess. Ten tries a quarter of an hour, 30 wrong codes a day, and a limit per
  // internet address (mfa-guard.ts).
  const press: string[] = [];
  const allowed = await codeTryAllowed(user.id, clientIp(await headers()), press);
  if (allowed === "day") back("locked");
  if (allowed === "wait") back("busy");
  // Whether this code finishes a new authenticator's set-up (an older page's form), or is a sign-in with an existing one.
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const enrolling = (factors?.all ?? []).some((f) => f.id === factorId && f.status === "unverified");
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) {
    await recordWrongCode(user.id, enrolling ? "set_up" : "sign_in");
    back("code");
  }
  // A right code doesn't count towards the limits: the daily cap is for wrong codes.
  await codeWasRight(press);
  if (enrolling) {
    await logAudit({ actorUserId: user.id, action: "user.mfa_enrolled", entityType: "user", entityId: user.id }).catch((e) => console.error("[mfa] audit not written", e));
  }
  redirect(next);
}
