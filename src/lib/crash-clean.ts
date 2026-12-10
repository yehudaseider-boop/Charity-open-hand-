/**
 * Cleaning a crash report before it is kept (hardening weeks 3-4, 10/12/2026). Dependency-free and never throws.
 *
 * An error's words can carry what a person typed or what the database held: an email, a phone number, an ID, tax or
 * card number, a name inside a "Failing row". Those are taken out here, before anything is stored or emailed, and
 * long numbers and ids are replaced so the same error groups as one kind however many people hit it.
 */

export type CrashSource = "server" | "website" | "app";

export type RawCrash = {
  source: CrashSource;
  name?: unknown;
  message?: unknown;
  stack?: unknown;
  where?: unknown;
  release?: unknown;
};

export type CleanCrash = {
  source: CrashSource;
  name: string;
  message: string;
  stack: string | null;
  where: string | null;
  release: string | null;
};

const LIMITS = { name: 100, message: 500, stack: 4000, where: 300, release: 64 } as const;

/** Text with personal details and changing values taken out. */
export function cleanText(text: string): string {
  return (
    text
      // A database row or clashing value (see src/lib/log-scrub.ts).
      .replace(/Failing row contains \([^\n]*\)\.?/g, "Failing row contains (hidden).")
      .replace(/Key \(([^)]*)\)=\([^\n]*?\)( already exists| is not present in table| conflicts with)/g, "Key ($1)=(hidden)$2")
      // Any web address keeps only its path: a query string or fragment may hold a search, a name or a code.
      .replace(/(https?:\/\/[^\s?#"'<>)]*)[?#][^\s"'<>)]*/g, "$1")
      // What someone typed, quoted back by the database ('invalid input syntax for type uuid: "…"').
      .replace(/(invalid input (?:syntax|value) for (?:type |enum )?[\w ]*?: )"[^"\n]*"/g, '$1"(hidden)"')
      // Emails, then ids, then any run of 6 or more digits (phone, ID, tax, card and account numbers, amounts, times).
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
      .replace(/\+?\d[\d -]{4,}\d/g, (m) => (m.replace(/\D/g, "").length >= 6 ? "[number]" : m))
      // Bearer tokens and keys someone might have printed.
      .replace(/\b(Bearer|sk_live|sk_test|pk_live|pk_test)[ _][A-Za-z0-9._-]{8,}/g, "$1 [hidden]")
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "[token]")
  );
}

/**
 * A page's address without its query string or fragment (where a search, a name or a code may be), ids replaced, and
 * any part that looks like a token (a stop-emails or invite link's code) replaced too.
 */
export function cleanWhere(where: string): string {
  return cleanText(
    where
      .split(/[?#]/)[0]
      .split("/")
      .map((part) => (/^[A-Za-z0-9_-]{20,}$/.test(part) && /\d/.test(part) ? "[token]" : part))
      .join("/"),
  );
}

function text(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  if (!t) return null;
  return t.length > limit ? `${t.slice(0, limit - 1)}…` : t;
}

/** A report ready to keep: every field cleaned and cut to size. */
export function cleanCrash(raw: RawCrash): CleanCrash {
  const name = text(typeof raw.name === "string" ? raw.name.replace(/[^A-Za-z0-9_ .:-]/g, "") : null, LIMITS.name) ?? "Error";
  const message = text(cleanText(typeof raw.message === "string" ? raw.message : ""), LIMITS.message) ?? "(no message)";
  const stack = typeof raw.stack === "string" ? text(cleanText(raw.stack), LIMITS.stack) : null;
  const where = typeof raw.where === "string" ? text(cleanWhere(raw.where), LIMITS.where) : null;
  const release = typeof raw.release === "string" ? text(raw.release.replace(/[^A-Za-z0-9._-]/g, ""), LIMITS.release) : null;
  return { source: raw.source, name, message, stack, where, release };
}

/**
 * What makes two reports "the same error": where it came from, its kind, its message and the first line of its stack
 * that names a file, without line numbers (a new deploy moves them) or build hashes.
 */
export function crashKey(c: CleanCrash): string {
  const frame = (c.stack ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => /^at |@/.test(l) && /[/\\]/.test(l));
  const place = (frame ?? "")
    .replace(/:\d+(:\d+)?\)?$/, "")
    .replace(/[0-9a-f]{8,}/gi, "")
    .replace(/\?.*$/, "");
  return [c.source, c.name, c.message.replace(/\d+/g, "#"), place].join("|");
}
