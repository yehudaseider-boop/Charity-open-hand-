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

/** The longest valid email address; kept whole up to this everywhere, so a long address still gets the code box. */
export const TYPED_EMAIL_MAX = 254;

/** Keep what was typed for the page the action sends the person back to. Only from a server action. */
export async function keepTypedEmail(email: string): Promise<void> {
  (await cookies()).set(TYPED_EMAIL_COOKIE, email.slice(0, TYPED_EMAIL_MAX), { ...authCookieOptions(), maxAge: SENT_PROOF_MINUTES * 60 });
}

/**
 * Signed in (a right code, or the emailed link) or signed out: the address is no longer needed, and on a shared device
 * the next person must not see it (code review 02/12/2026). From a server action or a route handler.
 */
export async function forgetTypedEmail(): Promise<void> {
  (await cookies()).delete(TYPED_EMAIL_COOKIE);
}

/** What was typed, or "" (none, or run out). */
export async function typedEmail(): Promise<string> {
  const v = (await cookies()).get(TYPED_EMAIL_COOKIE)?.value;
  return typeof v === "string" ? v.slice(0, TYPED_EMAIL_MAX) : "";
}
