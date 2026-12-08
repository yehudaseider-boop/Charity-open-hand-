/**
 * "Give with one tap" (Yehuda, 07/12/2026). The Give button is pressed and held for about a second, so a gift is never
 * an accident. A screen reader already gives on its own double tap, but someone with a tremor, switch access or voice
 * control can't always hold. So the button gives on one tap when any of these is true:
 * - the person chose "Give with one tap" on the Account tab (kept on this phone, off until they switch it on);
 * - a screen reader is on (VoiceOver or TalkBack).
 * Switch control and voice control need the setting: this version of React Native has no check for them on iPhone, and
 * Android's only check ("any accessibility service is on") is also on for password managers and automation apps,
 * which would make Give one tap for people who never asked and couldn't turn it off (review 07/12/2026).
 * The amount still shows on the button and under it before anyone gives. Pure and dependency-free, so it is tested.
 */
export type OneTapReasons = { chosen: boolean; screenReader: boolean };

export function givesOnOneTap(r: OneTapReasons): boolean {
  return r.chosen || r.screenReader;
}

/** The phone's screen reader makes it one tap, whatever the setting says. */
export function oneTapFromPhone(r: OneTapReasons): boolean {
  return r.screenReader;
}

/** The button's opening words: "Give" on one tap, "Hold to give" otherwise. Messages use them too ("Give again"). */
export function giveVerb(oneTap: boolean): "Give" | "Hold to give" {
  return oneTap ? "Give" : "Hold to give";
}

/**
 * What the Give button says, and a screen reader reads: "Hold to give R180 every month", or "Give R180 every month" on
 * one tap. Without a total that can be given, only the words ("Hold to give", "Give").
 */
export function giveButtonLabel(totalWords: string | null, monthly: boolean, oneTap: boolean): string {
  const verb = giveVerb(oneTap);
  return totalWords ? `${verb} ${totalWords}${monthly ? " every month" : ""}` : verb;
}

/**
 * The hint a screen reader reads after the label. With no amount yet (`ready` false) a press gives nothing: it only
 * says what is missing, so the hint says so, held or not.
 */
export function giveButtonHint(oneTap: boolean, ready = true): string {
  if (!ready) return "No amount to give yet. Tap to see what's needed.";
  return oneTap ? "Gives at once." : "Press and hold for a moment to give. With a screen reader, double tap to give at once.";
}

/**
 * A give screen message in the button's own words: "Hold to give again: we check first" reads "Give again: we check
 * first" on one tap, and "...: hold to give to try again" reads "...: give to try again", so the message never asks
 * for a hold the button doesn't need. The first letter keeps its case.
 */
export function inGiveWords(text: string, oneTap: boolean): string {
  return oneTap ? text.replace(/\bhold to give\b/gi, (m) => (m[0] === "H" ? "Give" : "give")) : text;
}
