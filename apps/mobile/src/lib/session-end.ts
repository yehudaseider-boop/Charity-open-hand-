import { forgetDetails } from "./donor-details";
import { forgetGivingCache, givingCacheOwner } from "./giving-cache";
import { secureStorage } from "./secure-storage";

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
 * ending: it comes back once the phone is online. `leftOnPurpose`: the phone's note that this person pressed Sign out
 * (or deleted their account), whose forgetting didn't finish last time: it is finished now, with no notice.
 */
export function startupEnd(o: { storedSession: boolean; owner: string | null; leftOnPurpose?: string | null }): SessionEnd {
  if (o.storedSession || !o.owner) return { forget: false, notice: false };
  return sessionEnd("SIGNED_OUT", { deliberate: o.leftOnPurpose === o.owner, whoWas: o.owner });
}

/**
 * How long opening the app waits for the sign-in check before showing the person's saved giving (crash check of
 * 08/12/2026). Offline with a sign-in that needs renewing, the check keeps trying for about 30 seconds; until now that
 * meant a loading screen for 30 seconds and then the signed-out view. After this wait the app shows them as signed in,
 * from the phone's own copy, and the renewal takes over quietly when the phone is back online.
 */
export const STARTUP_SIGN_IN_WAIT_MS = 3000;

/**
 * How long the app may show someone from the phone's stored sign-in without reaching our server (Yehuda, 08/12/2026:
 * "let's do 55 days"). Their saved gifts and s18A receipts are personal money details: on a shared or lost phone they
 * are not shown offline for ever. Counted from the last time the phone renewed the sign-in (the stored copy's expiry,
 * which is about an hour after each renewal). Past it, offline, the app waits for the connection as for any sign-in.
 */
export const STORED_COPY_MAX_DAYS = 55;

/**
 * The person in the phone's stored sign-in, read from the phone alone (no network), or null when there is none, it
 * can't be read, or the phone last reached our server more than STORED_COPY_MAX_DAYS ago (or the copy doesn't say
 * when). Only a sign-in that can still be renewed counts (it has a renewal token and a person).
 */
export function storedSignIn(raw: string | null, now = Date.now()): { user: { id: string }; access_token: string; refresh_token: string } | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { user?: { id?: unknown }; access_token?: unknown; refresh_token?: unknown; expires_at?: unknown } | null;
    if (!v || typeof v.user?.id !== "string" || !v.user.id || typeof v.refresh_token !== "string" || !v.refresh_token) return null;
    if (typeof v.access_token !== "string") return null;
    // expires_at is in seconds. No date, or one more than 55 days back: not shown from the phone.
    if (typeof v.expires_at !== "number" || !Number.isFinite(v.expires_at)) return null;
    if (now - v.expires_at * 1000 > STORED_COPY_MAX_DAYS * 24 * 60 * 60 * 1000) return null;
    return v as { user: { id: string }; access_token: string; refresh_token: string };
  } catch {
    return null;
  }
}

/**
 * A renewed sign-in. Normally the same person carrying on; but after a start-up with no connection the app shows
 * signed out until the phone renews the sign-in, and that renewal is then the moment to show them as signed in again.
 * Only then (`offlineStart`: start-up found a stored sign-in but no session, and nobody has signed out since): a renewal
 * that arrives after the person pressed Sign out never signs them back in (review 06/12/2026).
 */
export function refreshSettles(status: string, offlineStart: boolean): boolean {
  return offlineStart && (status === "signed-out" || status === "loading");
}

/** The words, plain: what happened, what was and wasn't lost, what to do now. */
export const SIGNED_OUT_NOTICE = {
  title: "You've been signed out on this phone",
  body: "Your gifts and s18A receipts are safe. Sign in again to see them.",
} as const;

/**
 * Take a person's giving copy and remembered details off the phone. `userId` may be unknown (null) after a restart:
 * then the phone's note of whose giving it holds names them (`knownOwner`, when the caller has already read it).
 * The details go first, then the giving copy, and the note last: if anything fails part way, the note is still there,
 * so the rest is finished next time (review 06/12/2026).
 */
export async function forgetOnSignOut(userId: string | null, knownOwner?: string | null): Promise<void> {
  const owner = knownOwner !== undefined ? knownOwner : await givingCacheOwner();
  for (const id of new Set([userId, owner])) if (id) await forgetDetails(id);
  await forgetGivingCache(userId, owner);
}

/**
 * The phone's note that this person chose to leave (Sign out, or deleting their account), kept until the next sign-in.
 * If forgetting their things fails part way, the next start finishes it without saying "You've been signed out".
 * The key name follows the app's others ("nediv-lev.*", unchanged on purpose).
 */
const LEFT_KEY = "nediv-lev.left-on-purpose";
export async function markLeftOnPurpose(userId: string | null): Promise<void> {
  if (userId) await secureStorage.setItem(LEFT_KEY, userId).catch(() => undefined);
}
export function leftOnPurpose(): Promise<string | null> {
  return secureStorage.getItem(LEFT_KEY).catch(() => null);
}
export async function clearLeftOnPurpose(): Promise<void> {
  await secureStorage.removeItem(LEFT_KEY).catch(() => undefined);
}
