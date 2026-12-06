import { loadOwned, removeOwned, saveOwned } from "./owned-storage";
import { cleanRemembered, type RememberedDetails } from "./pay-api";

/**
 * "Remember my details on this phone": name, email and phone only, in the phone's secure
 * storage, per signed-in person. Off unless the donor turns it on. ID and tax numbers are never kept.
 *
 * Never for someone signed out (shared phone, 06/12/2026): nothing is kept, and nothing is shown, in the signed-out
 * slot, since whoever picks the phone up next would find the last person's name and email in the give form. A copy
 * left there by an older version is taken off the phone when it is next asked for. They go when the person signs out,
 * or when their sign-in simply ends (session-end.ts).
 */
const KEY = "nediv-lev.donor-details";

export async function loadDetails(userId: string | null): Promise<RememberedDetails | null> {
  if (!userId) {
    await removeOwned(KEY, null).catch(() => {});
    return null;
  }
  try {
    const raw = await loadOwned(KEY, userId, { adoptShared: false });
    return raw ? cleanRemembered(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export async function saveDetails(userId: string | null, d: RememberedDetails): Promise<void> {
  if (!userId) return;
  await saveOwned(KEY, userId, JSON.stringify(d)).catch(() => {});
}

export async function forgetDetails(userId: string | null): Promise<void> {
  await removeOwned(KEY, userId).catch(() => {});
}
