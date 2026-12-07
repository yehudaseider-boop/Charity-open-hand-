/**
 * The Give button's rules (components/hold-to-give.tsx), as pure steps so they are tested. A touch goes down, may slide
 * off or be cancelled ("out"), and may lift inside the button ("release"). Held long enough, the fill finishes and the
 * button gives on its own; that part is the animation's, not here. Dependency-free.
 */

/** A press shorter than this is a tap, which shows how to use the button instead of giving. */
export const TAP_MS = 300;
/** A release this long after the last touch went down is not a hold being let go early: a screen reader's double tap,
 * Enter and switch control arrive with no touch just before, and a full hold has already given by then. */
export const NO_TOUCH_MS = 1500;

export type PressState = {
  /** Disabled, busy or already confirmed. */
  off: boolean;
  /** No amount yet: a press only checks what is missing. */
  waiting: boolean;
  /** This press has already given. */
  done: boolean;
  /** The press came from a keyboard (Enter or Space), not a finger. */
  byKey: boolean;
  /** One tap gives (lib/one-tap.ts), as it was when the touch went down: turning it on mid-hold never makes letting go give. */
  oneTap: boolean;
  /** The fill is running. */
  holding: boolean;
  /** The "press and hold" hint is showing, so a second quick tap gives. */
  hint: boolean;
  /** Milliseconds since the touch went down. */
  sinceDownMs: number;
};

export type PressStep = "start-hold" | "stop-hold" | "give" | "check" | "show-hint" | "nothing";

/** A finger goes down: start the fill, unless one tap gives, the button is off, or a key did it. */
export function onDown(s: Pick<PressState, "off" | "waiting" | "done" | "byKey" | "oneTap">): PressStep {
  return s.byKey || s.oneTap || s.off || s.waiting || s.done ? "nothing" : "start-hold";
}

/** Lifting, sliding off or a cancelled touch: a running fill always stops, whatever else has changed. Never gives. */
export function onOut(s: Pick<PressState, "holding" | "done">): PressStep {
  return s.holding && !s.done ? "stop-hold" : "nothing";
}

/** A release inside the button. */
export function onRelease(s: PressState): PressStep {
  if (s.off || s.done) return "nothing";
  if (s.waiting) return "check";
  if (s.byKey || s.oneTap) return "give";
  if (s.sinceDownMs > NO_TOUCH_MS) return "give";
  // Let go mid-hold: nothing, the fill has already gone back.
  if (s.sinceDownMs >= TAP_MS) return "nothing";
  // A quick tap: the first explains, a second within the hint gives (for anyone who can't hold).
  return s.hint ? "give" : "show-hint";
}
