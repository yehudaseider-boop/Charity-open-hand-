import { secureStorage } from "./secure-storage";

/**
 * The phone keeps a copy of the signed-in person's giving so it can show it
 * offline. It must not outlive the sign-in: it is removed when they sign out,
 * whether they chose to or the session simply ended. A pointer to whose copy
 * it is lets that happen even after the app has been restarted.
 */
export const cacheKey = (userId: string) => `nediv-lev.giving.${userId}`;
const OWNER_KEY = "nediv-lev.giving.owner";

/** Save the copy and note whose it is. */
export async function writeGivingCache(userId: string, value: string): Promise<void> {
  await secureStorage.setItem(cacheKey(userId), value);
  await secureStorage.setItem(OWNER_KEY, userId);
}

/** Whose copy the phone holds, if anyone's: after a restart, the only record of who was signed in last. */
export async function givingCacheOwner(): Promise<string | null> {
  return secureStorage.getItem(OWNER_KEY).catch(() => null);
}

/**
 * Remove the copy for this person, or for whoever last had one. `knownOwner`: the note, if the caller already read it.
 * The note itself goes only if it still names one of them: someone who signed in meanwhile keeps theirs.
 */
export async function forgetGivingCache(userId?: string | null, knownOwner?: string | null): Promise<void> {
  const owner = knownOwner !== undefined ? knownOwner : await givingCacheOwner();
  for (const id of new Set([userId, owner])) {
    if (id) await secureStorage.removeItem(cacheKey(id)).catch(() => undefined);
  }
  const now = await givingCacheOwner();
  if (now !== null && (now === userId || now === owner)) await secureStorage.removeItem(OWNER_KEY).catch(() => undefined);
}
