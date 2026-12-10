/**
 * Taking a new version of the app when it opens (10/12/2026). By default the app opens the version it already has and
 * downloads a newer one in the background, which only shows the time after: Yehuda went back to the app after paying
 * on the website and found the version from before. Now, while the opening screen is still up, the app asks for a
 * newer version and, if one comes in quickly, starts again on it before anything is shown. A slow or missing network,
 * or any error, never holds the app up for longer than the time allowed: it opens on what it has, and the download
 * carries on for next time. Opened by a link (the website's "back to the app" after paying, or a shared charity link),
 * it never starts again, so the link isn't lost; it only downloads.
 *
 * No Expo imports here, so the website's tests can check it: the app passes in the real calls (fresh-update.ts).
 */
export type UpdateCalls = {
  check(): Promise<{ isAvailable: boolean }>;
  fetch(): Promise<{ isNew: boolean }>;
  reload(): Promise<void>;
};

export type OpenOutcome = "started-again" | "up-to-date" | "next-time" | "kept-for-link";

/** How long the opening screen may wait for a newer version, at most, before the app opens on what it has. */
export const OPEN_WAIT_MS = 4_000;

/** Resolves to the work's answer, or to "late" once the time is up (the work itself carries on). */
export function within<T>(work: Promise<T>, ms: number): Promise<T | "late"> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve("late"), Math.max(0, ms));
    work.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export async function updateOnOpen(calls: UpdateCalls, o: { openedByLink: boolean; waitMs?: number; now?: () => number }): Promise<OpenOutcome> {
  const now = o.now ?? Date.now;
  const deadline = now() + (o.waitMs ?? OPEN_WAIT_MS);
  try {
    const checked = await within(calls.check(), deadline - now());
    if (checked === "late") return "next-time";
    if (!checked.isAvailable) return "up-to-date";
    const download = calls.fetch();
    // A failed download in the background must not surface as an unhandled error.
    download.catch(() => undefined);
    if (o.openedByLink) return "kept-for-link";
    const fetched = await within(download, deadline - now());
    if (fetched === "late") return "next-time";
    if (!fetched.isNew) return "up-to-date";
    await calls.reload();
    return "started-again";
  } catch {
    // No network, the update service down, or a reload refused: open on what the phone has.
    return "next-time";
  }
}

/**
 * The opening screen's hard limit: whatever happens (a stalled question to the phone, a start-again that never comes
 * back), the app is shown after this long (review 10/12/2026).
 */
export const OPEN_HARD_LIMIT_MS = 6_000;

/** How long asking the phone "was the app opened by a link?" may take; no answer counts as no link. */
export const LINK_ASK_MS = 500;

/** Back from the background: look for a newer version and download it for next time, at most once in this long. */
export const FOREGROUND_CHECK_EVERY_MS = 10 * 60_000;

export async function downloadForNextTime(calls: Pick<UpdateCalls, "check" | "fetch">): Promise<void> {
  try {
    if ((await calls.check()).isAvailable) await calls.fetch();
  } catch {
    // Quietly: the next open tries again.
  }
}
