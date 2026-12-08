/**
 * A charity's own thank-you paragraph (`charities.thank_you_en`): shown, in the charity's name, wherever a
 * donor is thanked for a gift: the confirmation email, the website's thank-you page and the app's thank-you
 * moment. DRAFT WORDING for Yehuda. Everything else in those places is Givezy's and can't be edited.
 * Plain text only. Pure and dependency-free (the editor's live preview runs it in the browser).
 */

/** The same limit as the column and the profile form. */
export const THANK_YOU_NOTE_MAX = 300;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠⁦-⁩﻿]/g;
/**
 * A plain email address standing on its own (after a space, a bracket or a quote, or at the start), with nothing like
 * a path after it: "info@kitchen.org.za". Only these are allowed through; "https://x.example/pay?r=a@b" is not one.
 */
const PLAIN_EMAIL = /(^|[\s(<"'])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?=$|[\s)>"',;:!?]|\.(?:$|\s))/g;
/**
 * A web address, however it is typed: any "scheme://", "www.", "word.word/" (a path), or a bare domain with a
 * letters-only ending of two or more ("donate.xyz", "t.co", "kitchen.org.za"). The ending is all lower case or all
 * capitals, so a missing space after a full stop ("thank you.We") isn't taken for one; "3.5 tonnes", "R1 250" and
 * "e.g. our team" and "4.5/5" aren't either.
 */
const BARE_DOMAIN = /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:[a-z]{2,}|[A-Z]{2,})(?![A-Za-z0-9])/;
/** Common endings in any capitals ("Donate.Com", "Kitchen.Org.Za"): mail apps still turn these into links. */
const COMMON_ENDING = /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|org|net|za|co|io|ly|me|info|biz|ngo|africa|xyz|app|online|site|link|click|top|shop|store|live|church|charity|foundation|fund|gives|donate)(?![A-Za-z0-9])/i;
const OTHER_ADDRESS = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*\//i;

/** Does the text hold a web address, however typed (a plain email address alone is fine). Also used for donor journey emails. */
export function hasWebAddress(text: string): boolean {
  const rest = text.replace(PLAIN_EMAIL, "$1");
  return OTHER_ADDRESS.test(rest) || BARE_DOMAIN.test(rest) || COMMON_ENDING.test(rest);
}

/**
 * Web addresses written so they slip past hasWebAddress but a reader (or some mail apps) still follows them: written
 * out or spaced ("kitchen dot org", "kitchen (dot) org", "kitchen . org . za") or a bare number address ("196.1.2.3").
 * A full stop then a space ("thank you. Me and the team") is a sentence, not one of these.
 */
const ENDINGS = "com|org|net|za|co|io|ly|me|info|biz|ngo|africa|xyz|app|online|site|link|click|top|shop|store|live|church|charity|foundation|fund|gives|donate";
const WRITTEN_OUT = new RegExp(`\\b[a-z0-9-]+(?:\\s*(?:\\(dot\\)|\\[dot\\])\\s*|\\s+dot\\s+|\\s+\\.\\s+)(?:${ENDINGS})\\b(?:\\s*\\.\\s*za\\b)?`, "gi");
/** A whole address with its dots written out or real ("www dot givezy dot co dot za"), to check whether it is ours. */
const SPELLED_HOST = /[a-z0-9-]+(?:(?:\s*(?:\(dot\)|\[dot\])\s*|\s+dot\s+|\s+\.\s+|\.)[a-z0-9-]+)+/gi;

/**
 * The written-out addresses in the text that aren't one of `ownHosts` ("givezy dot co dot za" is ours; "evil dot
 * givezy dot co dot za" and "givezy dot co dot za dot evil dot com" aren't).
 */
function writtenOutOutside(text: string, ownHosts: readonly string[]): string[] {
  const hosts = ownHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
  const spans = hosts.length ? [...text.matchAll(SPELLED_HOST)].map((m) => ({ from: m.index, to: m.index + m[0].length, text: m[0] })) : [];
  const own = (from: number) => {
    const span = spans.find((x) => x.from <= from && from < x.to);
    if (!span) return false;
    const dotted = span.text.toLowerCase().replace(/\s*(?:\(dot\)|\[dot\])\s*|\s+dot\s+|\s+\.\s+/g, ".");
    return hosts.some((h) => dotted === h || dotted === `www.${h}`);
  };
  return [...text.matchAll(new RegExp(WRITTEN_OUT.source, "gi"))].filter((m) => !own(m.index)).map((m) => m[0]);
}

// No lookbehind: this file also runs in the phone app.
const NUMBER_ADDRESS = /(?:^|[^\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g;

/**
 * Does the text hold a web address, or something that looks like one (Yehuda, 07/12/2026: in a charity's appeal,
 * thank-you or journey email, flagged for a look)? An address outside Givezy (hasOutsideWebAddress), plus written-out and
 * number addresses. Outside addresses are refused anyway where they are typed (review 02/12/2026, kept on 07/12/2026), so
 * in practice the flag is for what slips past those checks. A link to one of `ownHosts` (Givezy's own addresses, the
 * same rule that lets them through) isn't flagged, typed or written out ("givezy dot co dot za"): it is safe, and would
 * only fill Givezy's list. Number addresses are always flagged. A plain email address
 * alone is fine. With no hosts, any web address counts.
 */
export function mentionsWebAddress(text: string, ownHosts: readonly string[] = []): boolean {
  NUMBER_ADDRESS.lastIndex = 0;
  return hasOutsideWebAddress(text, ownHosts) || writtenOutOutside(text, ownHosts).length > 0 || NUMBER_ADDRESS.test(text);
}

/** What the charity sees before sending words that mentionsWebAddress flags. */
export const WEB_ADDRESS_FLAG = "Your message has a web address in it. Check it's one you mean to send.";

/**
 * The web addresses (or look-alikes) in the text, for Givezy to look at: at most `max`, each cut to 80 characters.
 * Links to `ownHosts` are left out, as mentionsWebAddress leaves them out.
 */
export function webAddressesIn(text: string, max = 5, ownHosts: readonly string[] = []): string[] {
  const found: string[] = [];
  const add = (s: string) => {
    const v = s.trim().slice(0, 80);
    if (v && !found.includes(v)) found.push(v);
  };
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^[("'<[]+/, "").replace(/[)"'>\],;:!?.]+$/, "");
    if (token && (hasOutsideWebAddress(token, ownHosts) || new RegExp(NUMBER_ADDRESS.source).test(token))) add(token);
  }
  for (const m of writtenOutOutside(text, ownHosts)) add(m.replace(/\s+/g, " "));
  return found.slice(0, max);
}

const escapeHost = (h: string) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Like hasWebAddress, but a link to one of the given hosts (the site's own addresses, "www." of them too) is let
 * through: for a charity's news, appeals and thank-yous, which may point donors to its page on Givezy (review
 * 02/12/2026). The own link must end at the host or carry a plain path: "givezy.co.za.evil.com",
 * "givezy.co.za@evil.com" and "?next=https://..." still count as outside addresses, and so does a path with "//" in it
 * ("givezy.co.za//evil.com", review 05/12/2026), which some apps and redirects read as another site. With no hosts, any
 * address does.
 */
export function hasOutsideWebAddress(text: string, ownHosts: readonly string[]): boolean {
  const hosts = ownHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (hosts.length === 0) return hasWebAddress(text);
  const own = new RegExp(
    `(^|[^A-Za-z0-9.@_-])(?:https?:\\/\\/)?(?:www\\.)?(?:${hosts.map(escapeHost).join("|")})(?::\\d+)?(?:\\/(?:[A-Za-z0-9\\-._~%]+\\/)*[A-Za-z0-9\\-._~%]*)?(?=$|[\\s)>"',;:!?]|\\.(?:$|\\s))`,
    "gi",
  );
  return hasWebAddress(text.replace(own, "$1 "));
}

/**
 * The note as it is kept and shown: no hidden or control characters, line breaks kept (at most one empty
 * line in a row), no spaces at the ends of lines, trimmed. Null when nothing is left.
 */
export function cleanThankYouNote(raw: string | null | undefined): string | null {
  const note = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .replace(/\t/g, " ")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return note || null;
}

/** What the editor accepts. An empty note is fine: it means "Givezy's wording", with no note. */
export function checkThankYouNote(raw: string | null | undefined): { ok: true; note: string | null } | { ok: false; message: string } {
  const note = cleanThankYouNote(raw);
  if (!note) return { ok: true, note: null };
  if (note.length > THANK_YOU_NOTE_MAX) {
    return { ok: false, message: `Please keep it to ${THANK_YOU_NOTE_MAX} characters or fewer. It is ${note.length} now. Nothing was saved.` };
  }
  if (hasWebAddress(note)) {
    return { ok: false, message: "Leave out web addresses: this note can't carry links. Donors find your page through Givezy. Nothing was saved." };
  }
  return { ok: true, note };
}

/** The note for showing to a donor, whatever was saved before these rules: cleaned and never longer than the limit. */
export function thankYouNoteToShow(stored: string | null | undefined): string | null {
  // A note saved before the no-links rule, or written another way, is never shown: it would go out in Givezy's emails.
  const note = cleanThankYouNote(stored);
  if (note && hasWebAddress(note)) return null;
  return note ? note.slice(0, THANK_YOU_NOTE_MAX).trimEnd() : null;
}

/** The label above the note, so it is never mistaken for Givezy's own words. */
export function noteHeading(charityName: string): string {
  return `A note from ${charityName.replace(/\s+/g, " ").trim()}`;
}
