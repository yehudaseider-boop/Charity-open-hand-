/**
 * Keeps personal details out of the server's logs (POPIA; data audit, 10/12/2026).
 *
 * When the database refuses a write, its error carries the whole row in `details` ("Failing row contains (Lerato,
 * lerato@example.com, 082...)") or the clashing value ("Key (email)=(lerato@example.com) already exists"). Code that logs
 * the raw error would put a donor's name, email, phone or address into the hosting logs. Every console.error and
 * console.warn on the server goes through scrubLogArgs (installed in src/instrumentation.ts), so this holds for every
 * line, including ones written later: the error's code and message are kept, `details` and `hint` are dropped, and any
 * row or key value inside a piece of text is replaced.
 *
 * Dependency-free and safe on any value: it never throws, and never loops on an object that refers to itself.
 */

const ROW = /Failing row contains \([^\n]*\)\.?/g;
const KEY = /Key \(([^)]*)\)=\([\s\S]*?\)( already exists| is not present in table| conflicts with)/g;

/** A piece of text with any database row or key value taken out. */
export function scrubText(text: string): string {
  return text.replace(ROW, "Failing row contains (hidden).").replace(KEY, "Key ($1)=(hidden)$2");
}

const DROPPED = new Set(["details", "hint"]);
const MAX_DEPTH = 4;

function scrub(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "string") return scrubText(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value) || depth > MAX_DEPTH) {
    // Never the original: it may still carry the row in its details (review 10/12/2026). Its message only.
    if (value instanceof Error) {
      const bare = new Error(scrubText(value.message));
      bare.name = value.name;
      bare.stack = undefined;
      return bare;
    }
    return "[…]";
  }
  seen.add(value);
  if (value instanceof Error) {
    // A copy, so the error the code still holds (and may show or rethrow) isn't changed.
    const copy = new Error(scrubText(value.message));
    copy.name = value.name;
    if (value.stack) copy.stack = scrubText(value.stack);
    for (const [k, v] of Object.entries(value)) {
      if (!DROPPED.has(k)) (copy as unknown as Record<string, unknown>)[k] = scrub(v, depth + 1, seen);
    }
    if ("cause" in value && value.cause !== undefined) (copy as Error & { cause?: unknown }).cause = scrub(value.cause, depth + 1, seen);
    return copy;
  }
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1, seen));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value; // Dates, Maps, Requests and the like: left as they are
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (!DROPPED.has(k)) out[k] = scrub(v, depth + 1, seen);
  return out;
}

/** The same arguments with personal details taken out; never throws. */
export function scrubLogArgs(args: unknown[]): unknown[] {
  const seen = new WeakSet<object>();
  // One at a time, so one odd value hides only itself, never the rest of the line.
  return args.map((a) => {
    try {
      return scrub(a, 0, seen);
    } catch {
      return "[hidden: it couldn't be checked for personal details]";
    }
  });
}

const INSTALLED = Symbol.for("givezy.logScrub");

/** Wraps console.error and console.warn once per process. */
export function installLogScrub(target: Console = console): void {
  const t = target as Console & { [INSTALLED]?: boolean };
  if (t[INSTALLED]) return;
  t[INSTALLED] = true;
  for (const level of ["error", "warn"] as const) {
    const original = t[level].bind(t);
    t[level] = (...args: unknown[]) => original(...scrubLogArgs(args));
  }
}
