/**
 * Charity search, the same on the website and in the app (21/11/2026): capitals and accents don't matter either way
 * ("Cafe" finds "Café", "café" finds "Cafe"), and the typed words are found in order with anything between them
 * ("save a life" finds "Save-a-Life", "boys girls" finds "Boys & Girls").
 *
 * plainSearchText folds text the way the database's public.plain_search_text does (lower(), then unaccent), which
 * the website's search column (charities.search_text, migration 20261121000001) is built with. Shared with the app:
 * no imports.
 */

/** Letters unaccent spells out rather than just dropping a mark from (its rules file). */
const SPELLED_OUT: Record<string, string> = { "ß": "ss", "æ": "ae", "œ": "oe", "ø": "o", "ð": "d", "đ": "d", "þ": "th", "ı": "i", "ł": "l" };

/** Lower case without accents: "Café" is "cafe", "Straße" is "strasse". Other scripts are kept as they are. */
export function plainSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøðđþıł]/g, (c) => SPELLED_OUT[c] ?? c);
}

/** The words searched for, folded: letters, digits and apostrophes; everything else only separates words. */
export function searchWords(typed: string): string[] {
  return plainSearchText(typed)
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

/**
 * Whether a charity's text (its fields together, as the website's search column joins them) holds every typed word,
 * in order. Typed text with no words in it finds nothing.
 */
export function matchesSearch(typed: string, fields: readonly (string | null | undefined)[]): boolean {
  const words = searchWords(typed);
  if (words.length === 0) return false;
  const text = plainSearchText(fields.filter(Boolean).join(" "));
  let at = 0;
  for (const word of words) {
    const i = text.indexOf(word, at);
    if (i < 0) return false;
    at = i + word.length;
  }
  return true;
}

/**
 * Whether a cause's name is what the typed words name: each typed word begins a word of the name, in order ("food",
 * "welfare", "food welfare" and "child" find "Food and welfare" or "Children"). Only the start of a word counts, so
 * "men" never finds "Women" (code review 27/11/2026: a search for "men" listed every charity in the women's cause).
 * A charity's own text is still matched anywhere (matchesSearch); this is only for naming a cause.
 */
export function matchesCauseName(typed: string, name: string): boolean {
  const words = searchWords(typed);
  if (words.length === 0) return false;
  const nameWords = searchWords(name);
  let at = 0;
  for (const word of words) {
    while (at < nameWords.length && !nameWords[at].startsWith(word)) at++;
    if (at === nameWords.length) return false;
    at++;
  }
  return true;
}

/**
 * Whether two words are one typing slip apart (01/12/2026, Yehuda: "add typo forgiving everywhere"): one letter wrong
 * ("good" and "food"), one missing or extra ("welfre" and "welfare"), or two neighbours swapped ("fodo" and "food").
 */
export function oneSlipApart(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Typed words shorter than this are never forgiven: three letters are too easily one slip from another word. */
export const FORGIVE_FROM_LETTERS = 4;

/**
 * Whether forgiving slips could find anything the search as typed didn't (code review 02/12/2026): only a word of
 * FORGIVE_FROM_LETTERS letters or more is ever forgiven, and with none, the forgiving matches find only what the exact
 * search already did. Callers skip reading the whole list then.
 */
export function canForgive(typed: string): boolean {
  return searchWords(typed).some((w) => w.length >= FORGIVE_FROM_LETTERS);
}

/** A typed word begins this word of a cause's name, or would with one slip ("good" for "food", "welfre" for "welfare"). */
function beginsNearly(word: string, nameWord: string): boolean {
  if (nameWord.startsWith(word)) return true;
  if (word.length < FORGIVE_FROM_LETTERS) return false;
  for (const length of [word.length - 1, word.length, word.length + 1]) {
    if (length >= 1 && length <= nameWord.length && oneSlipApart(word, nameWord.slice(0, length))) return true;
  }
  return false;
}

/**
 * matchesCauseName, forgiving one typing slip in each typed word of four letters or more ("good" finds "Food and
 * welfare"). Only for when a search finds nothing as typed (see the callers): forgiving every search would let
 * "south" (a place) list "Children and youth".
 */
export function matchesCauseNameForgiving(typed: string, name: string): boolean {
  const words = searchWords(typed);
  if (words.length === 0) return false;
  const nameWords = searchWords(name);
  let at = 0;
  for (const word of words) {
    while (at < nameWords.length && !beginsNearly(word, nameWords[at])) at++;
    if (at === nameWords.length) return false;
    at++;
  }
  return true;
}

/**
 * A charity's name or area holds the typed words in order, forgiving one typing slip in each word of four letters or
 * more ("Nortcliff" finds "Northcliff Meals Fund", "Johanesburg" finds charities in Johannesburg; 02/12/2026, Yehuda:
 * typo forgiveness for charity names). Shorter words must be there as typed. Only for when a search finds nothing as
 * typed, like matchesCauseNameForgiving. The description is left out on purpose: its many ordinary words would let
 * almost any slip find something.
 */
export function matchesSearchForgiving(typed: string, fields: readonly (string | null | undefined)[]): boolean {
  const words = searchWords(typed);
  if (words.length === 0) return false;
  const textWords = searchWords(fields.filter(Boolean).join(" "));
  let at = 0;
  for (const word of words) {
    while (at < textWords.length && !textWords[at].includes(word) && !beginsNearly(word, textWords[at])) at++;
    if (at === textWords.length) return false;
    at++;
  }
  return true;
}

/** What a search says when it showed names one typing slip away (website and app). */
export function nearNamesLine(typed: string): string {
  return `Nothing matched “${typed.trim()}” exactly, so here are the closest names.`;
}

/** What a search says when it showed a near cause (website and app): "Nothing matched “good”, so here are charities in Food and welfare." */
export function nearCausesLine(typed: string, near: readonly string[]): string {
  const names = near.length <= 1 ? near.join("") : `${near.slice(0, -1).join(", ")} and ${near[near.length - 1]}`;
  return `Nothing matched “${typed.trim()}”, so here are charities in ${names}.`;
}
