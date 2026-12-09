/** "1 donor", "3 donors"; give the plural when it isn't just an added "s" ("1 is", "2 are" style words go outside). */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A name someone typed, set apart inside a sentence shown on a page: the Unicode isolates (FSI ... PDI) do in a plain
 * string what <bdi> does in JSX, so a right-to-left name (Hebrew, Arabic) can't reorder the words or the full stop
 * around it. For words on a page only: plain-text emails get the name as typed.
 */
export const isolate = (name: string): string => `⁨${name}⁩`;

/**
 * Line breaks as one character each. A browser counts a line break in a text box as 1 towards its maxLength but
 * sends it as \r\n (2), so a full box would be refused by a server limit of the same number. Use before checking
 * the length of anything typed in a text box (as checkThankYou does).
 */
export const normaliseLineBreaks = (s: string): string => s.replace(/\r\n?/g, "\n");

/**
 * A message shown as a sentence ends with a full stop (review 04/12/2026: on the give form some had one and some
 * didn't, because they come from several shared rule files). Anything already ending in . ? or a closing quote stays.
 * A trailing colon, semicolon or comma becomes the full stop, so "Check these:" reads "Check these." and never
 * "Check these:." (review 05/12/2026).
 */
export const asSentence = (s: string): string => {
  const t = s.trimEnd().replace(/\s*[:;,]+$/, "");
  return !t || /[.?!…”"')]$/.test(t) ? t : `${t}.`;
};

/** The words for an email box, the same on Sign in and the give form (review 04/12/2026). */
export const EMAIL_MESSAGES = {
  empty: "Enter your email address.",
  invalid: "Enter a valid email address.",
} as const;

/**
 * A label inside a sentence: its first word in lower case ("Enter the city"), but a short form kept as written ("the
 * PBO reference number", "the s18A reference number"; 09/12/2026 a form message read "pbo" and "s18a").
 */
export const lowerFirst = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);
