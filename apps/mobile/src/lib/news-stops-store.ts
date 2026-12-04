import { useSyncExternalStore } from "react";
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

export function subscribeStops(listener: () => void) {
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
  const next = new Map(shared.owner === owner ? shared.map : []);
  if (now) next.set(charityId, now);
  else next.delete(charityId);
  publish({ owner, map: next, changes: shared.changes + 1 });
}

/**
 * A change that may or may not have been saved (no reply, or only part saved): counts as a change, so open Undo bars
 * close and Home's news is asked for again; the caller then reads the stops again with refreshStops.
 */
export function unsureStops(owner: string | null) {
  publish({ owner, map: shared.owner === owner ? shared.map : new Map(), changes: shared.changes + 1 });
}

let loading: { owner: string; done: Promise<void> } | null = null;

/**
 * Reads the stops from our server once for every screen asking at the same moment (Home, Messages and Account all
 * coming to the front make one request). An answer that arrives after a change was saved is out of date and is not
 * used (code review 04/12/2026: it overwrote the change); the change itself is what shows.
 */
export function refreshStops(owner: string, fetch: () => Promise<ReadonlyMap<string, NewsStop> | null>): Promise<void> {
  if (loading?.owner === owner) return loading.done;
  const startedAt = shared.changes;
  const done = fetch()
    .then((map) => {
      if (map && shared.changes === startedAt) loadedStops(owner, map);
    }, () => undefined)
    .finally(() => {
      if (loading?.done === done) loading = null;
    });
  loading = { owner, done };
  return done;
}

export function useSharedStops(): SharedStops {
  return useSyncExternalStore(subscribeStops, read, read);
}

/** How many saved changes there have been, for screens that ask for news again after each one. */
export function useNewsStopChanges(): number {
  return useSharedStops().changes;
}
