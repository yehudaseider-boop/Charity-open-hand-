import { forgetDetails } from "./donor-details";
import { forgetGivingCache, givingCacheOwner } from "./giving-cache";

/**
 * When a sign-in ends (shared phone, 06/12/2026). Signing out on purpose and a sign-in that simply ends (it ran out, or
 * was revoked, and the phone could not renew it) take the same things off the phone: the offline copy of the person's
 * giving and the name and email remembered for the give form. Kept, under the person's own id and shown to nobody
 * else: their goals and income log ("stay on this phone", as before), gifts still waiting for an answer (so they can
 * check them once signed in again, and a saved-card charge is never sent twice), which gifts still need s18A details,
 * and which gifts they have already been thanked for (ids only). Device-level answers (welcome seen, causes, kind of
 * giver, the payday reminder) belong to the phone, not a person, and stay too.
 *
 * Only an ending nobody asked for is said on screen: someone who pressed Sign out knows.
 */
export type SessionEnd = { forget: boolean; notice: boolean };

/**
 * What the app does with a sign-in event. `deliberate`: the person pressed Sign out. `whoWas`: who was signed in
 * (in this run of the app, or, after a restart, whose giving the phone holds), null when nobody was.
 */
export function sessionEnd(event: string, o: { deliberate: boolean; whoWas: string | null }): SessionEnd {
  if (event !== "SIGNED_OUT") return { forget: false, notice: false };
  return { forget: true, notice: !o.deliberate && o.whoWas !== null };
}

/**
 * At start-up with no session. Sign-in events sent while the app was still loading are not heard (they come before the
 * app listens), so a sign-in that ended while the app was closed is found here: the phone's note says someone's giving
 * is kept, and the stored sign-in is really gone. A stored sign-in that only couldn't be renewed (offline) is not an
 * ending: it comes back once the phone is online.
 */
export function startupEnd(o: { storedSession: boolean; owner: string | null }): SessionEnd {
  if (o.storedSession || !o.owner) return { forget: false, notice: false };
  return sessionEnd("SIGNED_OUT", { deliberate: false, whoWas: o.owner });
}

/**
 * A renewed sign-in. Normally the same person carrying on; but after a start-up with no connection the app shows
 * signed out until the phone renews the sign-in, and that renewal is then the moment to show them as signed in again.
 */
export function refreshSettles(status: string): boolean {
  return status === "signed-out" || status === "loading";
}

/** The words, plain: what happened, what was and wasn't lost, what to do now. */
export const SIGNED_OUT_NOTICE = {
  title: "You've been signed out on this phone",
  body: "Your gifts and s18A receipts are safe. Sign in again to see them.",
} as const;

/**
 * Take a person's giving copy and remembered details off the phone. `userId` may be unknown (null) after a restart:
 * then the phone's note of whose giving it holds names them.
 */
export async function forgetOnSignOut(userId: string | null): Promise<void> {
  // Read once: forgetGivingCache is told whose it was, rather than reading the note again.
  const owner = await givingCacheOwner();
  await forgetGivingCache(userId, owner);
  for (const id of new Set([userId, owner])) if (id) await forgetDetails(id);
}
