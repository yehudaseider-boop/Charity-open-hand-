/**
 * The optional contribution to Givezy on the give form (Yehuda, 09/11/2026): amount buttons (the presets in
 * `platformConfig.contributionPresetsCents`), "Other" for an amount the donor types, and "No thanks" for R0.
 * The website and the phone app both use this file, so it is kept free of other packages: the presets and the
 * default come in as arguments (from the config on the website, from the server's ready reply in the app).
 */
import { COMMA_THOUSANDS_MESSAGE, formatRand, parseRandToCents, usesCommaThousands } from "../money";

/** A preset amount in cents, an amount the donor types ("other"), or no contribution ("none"). */
export type ContributionChoice = number | "other" | "none";

/** The one line under the heading, the same on the website and in the app. */
// 25/11/2026, Yehuda: nothing about whether Givezy takes from a gift, either way (the 13/11/2026 line "Givezy takes
// nothing from your gift" is gone). Website and app.
export const CONTRIBUTION_EXPLAINER = "A contribution helps keep Givezy running and is separate from your gift.";

/** What the form shows after "No thanks", with the way back to an amount. */
export const NO_CONTRIBUTION_NOTE = "No contribution this time. Choose an amount above to add one.";
/** The same note when there are no amount buttons (an app talking to an older server): only Other is there. */
export const NO_CONTRIBUTION_NOTE_OTHER_ONLY = "No contribution this time. Choose Other above to add one.";

/** The choice the form starts with: the default when it is one of the presets, otherwise "No thanks" (never a made-up amount). */
export function startingChoice(presetsCents: readonly number[], defaultCents: number): ContributionChoice {
  return defaultCents > 0 && presetsCents.includes(defaultCents) ? defaultCents : "none";
}

/**
 * Whether a gift may carry a contribution to Givezy. Not when the phone app sent the donor to the website's give page
 * (Yehuda, 04/12/2026): the app may link out to a donation to a charity (Apple's guideline 3.2.2(iv)), but a payment
 * to Givezy itself, started from the app, could read to Apple as a purchase outside its own payments. The give page
 * doesn't offer one to app visitors, and the server refuses one sent anyway.
 */
export function contributionAllowed(cameFromApp: boolean, cents: number): boolean {
  return !cameFromApp || cents === 0;
}

/** Whether the give form offers a contribution: not to someone the app sent, and not while contributions are off. */
export function offersContribution(cameFromApp: boolean, contributionsOpen: boolean): boolean {
  return contributionsOpen && !cameFromApp;
}

/** The server's answer to a contribution sent while contributions are off (only an old open page or a changed form). */
export const CONTRIBUTIONS_CLOSED_MESSAGE = "Givezy isn't taking contributions at the moment, so nothing was charged. Please refresh the page and press Give again.";

/** The server's answer to a contribution sent with a gift the app started (only a changed form can do it). */
export const NO_CONTRIBUTION_FROM_APP_MESSAGE = "A contribution to Givezy can't be added to a gift started from the app, so nothing was charged. Please refresh the page and press Give again.";

/**
 * The server's answer when the phone app itself sends a contribution to Givezy (Yehuda, 04/12/2026: "Yes only to
 * cover processing fees. And on the website we'll offer a tip."). The app offers only the card charge cover; only an
 * older app build could send one.
 */
export const NO_CONTRIBUTION_IN_APP_MESSAGE = "A contribution to Givezy can't be added in the app, so nothing was charged. Please update the app and try again.";

/** "R20", or "R20 a month" when the gift is monthly (the contribution repeats with it). */
export function contributionLabel(cents: number, monthly: boolean): string {
  return `${formatRand(cents)}${monthly ? " a month" : ""}`;
}

/**
 * The contribution in cents for a choice, or what to fix in plain words. "No thanks" is R0; an amount typed under
 * Other must be from the minimum to the maximum (0 typed there is under the minimum: "No thanks" is the way to give
 * nothing, so the summary never shows "Contribution to Givezy R0"), as the server refuses it.
 * `maxCents`: the most a donor can add (platform config, 22/11/2026), checked on presets too; absent, no cap here.
 */
export function contributionCents(
  choice: ContributionChoice,
  otherText: string,
  minCents: number,
  maxCents?: number,
): { ok: true; cents: number } | { ok: false; message: string } {
  const tooBig = (cents: number) => maxCents !== undefined && cents > maxCents;
  const tooBigMessage = () => contributionAboveMaximumMessage(maxCents ?? 0);
  if (choice === "none") return { ok: true, cents: 0 };
  if (typeof choice === "number") return tooBig(choice) ? { ok: false, message: tooBigMessage() } : { ok: true, cents: choice };
  const typed = otherText.trim();
  if (!typed) return { ok: false, message: "Enter your contribution in Rand, for example 15, or choose No thanks." };
  if (usesCommaThousands(typed)) return { ok: false, message: `${COMMA_THOUSANDS_MESSAGE}.` };
  const cents = parseRandToCents(typed);
  if (cents === null) return { ok: false, message: "Enter your contribution in Rand, for example 15 or 15.50, or choose No thanks." };
  if (cents < minCents) return { ok: false, message: `The minimum contribution to Givezy is ${formatRand(minCents)}. Choose a bigger amount, or No thanks.` };
  if (tooBig(cents)) return { ok: false, message: tooBigMessage() };
  return { ok: true, cents };
}

/** The words for a contribution over the maximum, the same on the give form, in the app and from the server. */
export function contributionAboveMaximumMessage(maxCents: number): string {
  return `The most you can add for Givezy is ${formatRand(maxCents)}. Choose a smaller amount, or No thanks.`;
}
