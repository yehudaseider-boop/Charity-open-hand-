/**
 * The Give button's rules (components/hold-to-give.tsx), as pure steps so they are tested. Each touch is a record made
 * when it goes down (`startPress`), noted when it ends (`endPress`: lifting, sliding off or a cancelled touch), and
 * judged when it is released inside the button (`onRelease`). Held long enough, the fill finishes and the button gives
 * on its own (`pressGave` notes that). Dependency-free.
 *
 * React Native calls "press in" again when a finger slides off the button and back on without lifting. That is the
 * same touch (review 07/12/2026): it keeps what it was at its first touch-down (busy then, or already given), so a
 * finger resting on the button through "Checking your payment…" can't slide out and back and give once it is ready.
 * The phone's own touch start and end (`fingerDown`, `touchStarted`) say which finger a press belongs to.
 *
 * A touch is judged by how the button was when it went down: one that went down while the button was busy, already
 * given or switched off never gives when it lifts, even if the button is ready by then (review 07/12/2026: a finger
 * resting on it during "Checking your payment…" must not give again). A touch that has already given never gives again.
 */

/** A press shorter than this is a tap, which shows how to use the button instead of giving. */
export const TAP_MS = 300;
/**
 * A release this long after the last touch ended belongs to no touch: a screen reader's double tap or switch control
 * can arrive as a press with no touch just before. Judged as the button is then: ready gives, as it always did.
 */
export const NO_TOUCH_MS = 1500;

/** The button as it is at a moment. */
export type ButtonNow = {
  /** Disabled, busy or already confirmed. */
  off: boolean;
  /** No amount yet: a press only checks what is missing. */
  waiting: boolean;
  /** A gift has started from the button and it hasn't come back yet. */
  done: boolean;
  /** One tap gives (lib/one-tap.ts). */
  oneTap: boolean;
};

/** One touch, as it was when it went down. */
export type Press = {
  downAt: number;
  /** From a keyboard (Enter or Space), not a finger: gives at once, like a screen reader. */
  byKey: boolean;
  /** One tap was on when it went down: turning it on mid-hold never makes letting go give. */
  oneTap: boolean;
  /** The button could give when it went down. */
  ready: boolean;
  /** It went down with no amount yet. */
  waiting: boolean;
  /** This touch started the fill. */
  fills: boolean;
  /** This touch has already given (its fill finished, or its release gave). */
  gave: boolean;
  /** When it lifted, slid off or was cancelled; null while it is down. */
  endedAt: number | null;
  /** Which physical touch it is (counted at each touch start on the button). */
  finger: number;
};

/** The physical finger on the button: counted at each touch start, down until that touch ends or is cancelled. */
export type Finger = { count: number; down: boolean };

export type PressStep = "give" | "check" | "show-hint" | "nothing";

/** The same finger, back on the button after sliding off without lifting (its record ended with no release). */
export function sameFinger(previous: Press | null, finger: Finger): previous is Press {
  return previous !== null && previous.endedAt !== null && finger.down && previous.finger === finger.count;
}

/**
 * A press goes down. The fill starts (`fills`) only when the button is ready, a finger did it and it must be held.
 * The same finger back on the button keeps its first touch-down: busy then, given already or one tap off then stay so,
 * and it fills again only if it could give then and the button can give now.
 */
export function startPress(now: ButtonNow, at: number, byKey: boolean, finger: Finger = { count: 0, down: false }, previous: Press | null = null): Press {
  const readyNow = !now.off && !now.waiting && !now.done;
  if (sameFinger(previous, finger)) {
    return { ...previous, fills: previous.ready && !previous.gave && readyNow && !previous.byKey && !previous.oneTap, endedAt: null };
  }
  return { downAt: at, byKey, oneTap: now.oneTap, ready: readyNow, waiting: !now.off && !now.done && now.waiting, fills: readyNow && !byKey && !now.oneTap, gave: false, endedAt: null, finger: finger.count };
}

/**
 * The phone says a touch started on the button. It may say so just before or just after "press in": a press made a
 * moment ago and still down is this touch, so it takes the new count.
 */
export function touchStarted(finger: Finger, current: Press | null): { finger: Finger; press: Press | null } {
  const next = { count: finger.count + 1, down: true };
  return { finger: next, press: current && current.endedAt === null ? { ...current, finger: next.count } : current };
}

/** The phone says the touch ended (lifted anywhere, or cancelled): the next press is a new touch. */
export function touchEnded(finger: Finger): Finger {
  return { ...finger, down: false };
}

/** The touch's fill finished and gave (or a release gave): it can never give again. */
export function pressGave(p: Press | null): Press | null {
  return p ? { ...p, gave: true } : p;
}

/**
 * Lifting, sliding off or a cancelled touch. A running fill always stops ("stop-hold"), whatever has changed since it
 * started (one tap switched on included). Never gives.
 */
export function endPress(p: Press | null, at: number, fillRunning: boolean): { press: Press | null; stopFill: boolean } {
  return { press: p && p.endedAt === null ? { ...p, endedAt: at } : p, stopFill: fillRunning };
}

/** A release inside the button. `p` is the last touch's record (null when there was none). */
export function onRelease(p: Press | null, now: ButtonNow & { hint: boolean }, at: number): PressStep {
  const ownTouch = p !== null && (p.endedAt === null || at - p.endedAt < NO_TOUCH_MS);
  if (!ownTouch) {
    // No touch just before: a screen reader or switch control pressing it. Judged as the button is now.
    if (now.off || now.done) return "nothing";
    return now.waiting ? "check" : "give";
  }
  if (p.gave || now.off || now.done) return "nothing";
  // Went down busy, given or with no amount: never gives on lifting. With no amount still, it only checks.
  if (!p.ready) return p.waiting && now.waiting ? "check" : "nothing";
  if (now.waiting) return "check";
  if (p.byKey || p.oneTap) return "give";
  // Let go mid-hold (or a long hold whose fill never finished): nothing, the fill has already gone back.
  if ((p.endedAt ?? at) - p.downAt >= TAP_MS) return "nothing";
  // A quick tap: the first explains, a second within the hint gives (for anyone who can't hold).
  return now.hint ? "give" : "show-hint";
}
