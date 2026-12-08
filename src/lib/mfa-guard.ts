import "server-only";
import { logAudit } from "@/lib/audit";
import { alertGivezy } from "@/lib/ops/alert";
import { forgetAttempts, hitRateLimit, ipKeys } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Limits on second-step codes (security check of 08/12/2026). A code is six digits, so slow, steady guessing by someone
 * who already has the person's email would get in eventually if only the short limit applied: 10 tries every 15 minutes
 * is about 960 a day. Now there is also a daily cap per person and a limit per internet address, every wrong code is in
 * the audit log, and Givezy is emailed the first time an account reaches the daily cap.
 */
export const MFA_CODE_LIMITS = {
  /** Tries per person in 15 minutes (as before). */
  perQuarterHour: 10,
  /** Wrong codes per person in 24 hours (a right code gives its try back). Rows in the limits table are kept for about a day, which this window needs. */
  perDay: 30,
  /** Tries per internet address in 15 minutes, across every account tried from it. */
  perAddressQuarterHour: 30,
} as const;

export type CodeTry = "ok" | "wait" | "day";

/**
 * Whether this person may try a code now. The 15-minute limit comes first, so presses while waiting don't use up the
 * day. The daily cap and the per-address limit forget a refused press (review 08/12/2026): otherwise one press an hour
 * would keep a locked account locked for ever, and one noisy person would keep a school's or an office's shared
 * address closed for everyone there. A press the address limit refuses is taken off the day too, and a right code
 * gives its press back (`codeWasRight`), so the daily cap counts only wrong codes, as its message says (review
 * 08/12/2026). `press` collects the rows this press wrote, for `codeWasRight`.
 */
export async function codeTryAllowed(userId: string, ip: string, press: string[] = []): Promise<CodeTry> {
  const person = [`user:${userId}`];
  // A press the later checks refuse is given back to the 15-minute limit, so a person paused for the day keeps seeing
  // the daily message, not "wait 15 minutes" (review 08/12/2026).
  const quarterHour: string[] = [];
  const day: string[] = [];
  const address: string[] = [];
  if (await hitRateLimit("mfa-code", person, MFA_CODE_LIMITS.perQuarterHour, 15, { recorded: quarterHour })) return "wait";
  if (await hitRateLimit("mfa-code-day", person, MFA_CODE_LIMITS.perDay, 24 * 60, { forgetRefused: true, recorded: day })) {
    await forgetAttempts(quarterHour);
    await dayCapReached(userId);
    return "day";
  }
  if (await hitRateLimit("mfa-code-ip", ipKeys(ip), MFA_CODE_LIMITS.perAddressQuarterHour, 15, { forgetRefused: true, recorded: address })) {
    await forgetAttempts([...quarterHour, ...day]);
    return "wait";
  }
  press.push(...quarterHour, ...day, ...address);
  return "ok";
}

/** The code was right: this press stops counting towards any limit, so only wrong codes use up the day. Never throws. */
export async function codeWasRight(press: string[]): Promise<void> {
  await forgetAttempts(press);
}

/** A wrong code: one line in the audit log (no code, no address). Never throws. */
export async function recordWrongCode(userId: string, during: "sign_in" | "set_up"): Promise<void> {
  await logAudit({ actorUserId: userId, action: "user.mfa_wrong_code", entityType: "user", entityId: userId, details: { during } }).catch((e) =>
    console.error("[mfa] wrong code not written to the audit log", e),
  );
}

/** The daily cap was reached: logged, and Givezy emailed once per account per day. Never throws. */
async function dayCapReached(userId: string): Promise<void> {
  try {
    const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const { data, error } = await createAdminClient()
      .from("audit_log")
      .select("id")
      .eq("action", "user.mfa_day_limit")
      .eq("entity_id", userId)
      .gte("created_at", since)
      .limit(1);
    // A failed read sends nothing: otherwise every refused press would send another email.
    if (error) throw new Error(error.message);
    if ((data ?? []).length) return;
    await logAudit({ actorUserId: userId, action: "user.mfa_day_limit", entityType: "user", entityId: userId });
    await alertGivezy("an account's second step was locked for the day", [
      `An account reached ${MFA_CODE_LIMITS.perDay} wrong second-step codes in 24 hours, so its sign-in is paused until the earliest of those tries is a day old.`,
      `Account id: ${userId}`,
      "If the person didn't do this, someone may have their email: contact them, and check the audit log for user.mfa_wrong_code.",
    ]);
  } catch (e) {
    console.error("[mfa] daily cap not recorded", e);
  }
}
