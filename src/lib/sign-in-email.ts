import "server-only";
import { cookies } from "next/headers";
import { authCookieOptions } from "@/lib/supabase/auth-cookies";
import { SENT_PROOF_MINUTES } from "@/lib/sign-in";

/**
 * The address someone typed to sign in, carried back to Sign in (or the apply page) in a short-lived httpOnly cookie,
 * never in the page address (review 02/12/2026: an address in a URL ends up in browser history, server logs and the
 * Referer sent to other sites). It lasts as long as the emailed code works. "Check your email" still names it only
 * with the signed proof in the page address (lib/sign-in.ts).
 */
export const TYPED_EMAIL_COOKIE = "gz-sign-in-email";

/** Keep what was typed for the page the action sends the person back to. Only from a server action. */
export async function keepTypedEmail(email: string): Promise<void> {
  (await cookies()).set(TYPED_EMAIL_COOKIE, email.slice(0, 254), { ...authCookieOptions(), maxAge: SENT_PROOF_MINUTES * 60 });
}

/** Signed in: the address is no longer needed. Only from a server action. */
export async function forgetTypedEmail(): Promise<void> {
  (await cookies()).delete(TYPED_EMAIL_COOKIE);
}

/** What was typed, or "" (none, or run out). */
export async function typedEmail(): Promise<string> {
  const v = (await cookies()).get(TYPED_EMAIL_COOKIE)?.value;
  return typeof v === "string" ? v.slice(0, 254) : "";
}
