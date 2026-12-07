import { AccessibilityInfo } from "react-native";

/** Whether the phone asks for less motion. Read once at start and kept up to date; animations skip straight to the end when it's on. */
let reduce = false;
/** Whether the phone has answered yet (on a cold start it may not have when the first screen draws). */
let known = false;
const answered: Promise<boolean> = AccessibilityInfo.isReduceMotionEnabled()
  .then((v) => (reduce = v))
  .catch(() => reduce)
  .finally(() => (known = true));
AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => {
  reduce = v;
  known = true;
});

export const reduceMotion = () => reduce;
export const reduceMotionKnown = () => known;
/** Resolves with the setting once the phone has answered: for a moment that must not start before it is known. */
export const whenReduceMotionKnown = () => answered.then(() => reduce);
