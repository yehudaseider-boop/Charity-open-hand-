import { useSyncExternalStore } from "react";
import { withStop } from "./charity-messages";
import type { NewsStop } from "./pay-api";

/**
 * Which charities the signed-in donor stopped, and how, shared by every screen that shows charity messages (Home,
 * Messages, Account) so a Stop on one screen shows on the others at once (code review 04/12/2026: each screen held
 * its own, and Home kept showing that charity's news until the app next came to the front). `owner` is whose they
 * are (null in the preview), so another person on this phone never sees someone else's. `changes` counts saved
 * changes, so Home's news is asked for again after each one.
 */
export type SharedStops = { owner: string | null; map: ReadonlyMap<string, NewsStop>; changes: number };

let shared: SharedStops = { owner: null, map: new Map(), changes: 0 };
const listeners = new Set<() => void>();

function publish(next: SharedStops) {
  shared = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = () => shared;

/** The shared list as it is now (for tests and code outside React). */
export const currentStops = read;

/** What our server last said (loading the list): replaces the list, and is not a change of the donor's. */
export function loadedStops(owner: string | null, map: ReadonlyMap<string, NewsStop>) {
  publish({ owner, map, changes: shared.changes });
}

/** A Stop, Turn back on or Undo that our server saved: one charity's stop as it is now. */
export function changedStop(owner: string | null, charityId: string, now: NewsStop | null) {
  publish({ owner, map: withStop(shared.owner === owner ? shared.map : new Map(), charityId, now), changes: shared.changes + 1 });
}

export function useSharedStops(): SharedStops {
  return useSyncExternalStore(subscribe, read, read);
}

/** How many saved changes there have been, for screens that ask for news again after each one. */
export function useNewsStopChanges(): number {
  return useSharedStops().changes;
}
