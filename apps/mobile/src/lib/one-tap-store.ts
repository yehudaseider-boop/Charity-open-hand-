import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { givesOnOneTap, oneTapFromPhone, type OneTapReasons } from "./one-tap";
import { secureStorage } from "./secure-storage";

/**
 * Whether the Give button gives on one tap (one-tap.ts), kept up to date while the app runs. The person's choice is
 * kept on this phone only, under a key named like the app's others ("nediv-lev.*"); it is a setting for whoever holds
 * the phone, so signing out or deleting an account leaves it. The web preview has no screen reader check (it always
 * says yes), so there only the choice counts.
 */
const KEY = "nediv-lev.give-one-tap";

let reasons: OneTapReasons = { chosen: false, screenReader: false };
const listeners = new Set<() => void>();
function update(patch: Partial<OneTapReasons>) {
  reasons = { ...reasons, ...patch };
  for (const l of listeners) l();
}

let started = false;
/** Switched on the Account tab before the stored choice was read: the fresh choice wins. */
let changedHere = false;
function start() {
  if (started) return;
  started = true;
  secureStorage
    .getItem(KEY)
    .then((v) => {
      if (!changedHere) update({ chosen: v === "1" });
    })
    .catch(() => undefined);
  if (Platform.OS === "web") return;
  AccessibilityInfo.isScreenReaderEnabled()
    .then((v) => update({ screenReader: v }))
    .catch(() => undefined);
  AccessibilityInfo.addEventListener("screenReaderChanged", (v) => update({ screenReader: v }));
}

function subscribe(l: () => void) {
  start();
  listeners.add(l);
  return () => void listeners.delete(l);
}
const snapshot = () => reasons;

/** Why Give is one tap on this phone right now, and whether it is. */
export function useOneTap(): OneTapReasons & { oneTap: boolean; fromPhone: boolean } {
  const r = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { ...r, oneTap: givesOnOneTap(r), fromPhone: oneTapFromPhone(r) };
}

/** Each change counts up, so an answer about an older change is never taken for the latest. */
let changes = 0;
/** Saves run one after another, in the order they were made, so the phone keeps the last choice. */
let saving: Promise<unknown> = Promise.resolve();

/**
 * Switch "Give with one tap" on or off. It applies at once. The answer is whether the phone kept it, or null when a
 * newer change has been made since: the caller ignores it. When it couldn't, the choice lasts only until the app is
 * closed: switched on, Give is held again next time; switched off, Give may be one tap again (the card says which).
 */
export async function chooseOneTap(on: boolean): Promise<boolean | null> {
  changedHere = true;
  const mine = ++changes;
  update({ chosen: on });
  const save = saving.then(() => (on ? secureStorage.setItem(KEY, "1") : secureStorage.removeItem(KEY)));
  saving = save.catch(() => undefined);
  const kept = await save.then(
    () => true,
    () => false,
  );
  return mine === changes ? kept : null;
}
