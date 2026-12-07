/**
 * Petal moments (07/12/2026): the logo's three petals, acting at three moments on the website (the home page's first
 * visit, waiting for a payment, and Find a charity's search). No imports, so the tests can read it as it is.
 *
 * Every picture in public/petals is cut at the same scale and saved at three times its intended size. So a petal is
 * shown at its natural size divided by one factor (3, or one common factor for a whole moment), never stretched on
 * its own, and all petals stay the same size next to each other.
 */

/** Each picture's natural size in pixels (width, height), as saved in public/petals. */
export const PETAL_PICTURES = {
  "fly-lilac": [346, 338],
  "fly-orange": [346, 296],
  "fly-blue": [426, 353],
  "catch-lilac": [329, 358],
  "catch-blue": [318, 376],
  peek: [296, 214],
  shrug: [360, 316],
  point: [323, 318],
} as const satisfies Record<string, readonly [number, number]>;

export type PetalName = keyof typeof PETAL_PICTURES;

/** Where a petal's picture is. */
export function petalSrc(name: PetalName): string {
  return `/petals/${name}.webp`;
}

/** A petal's shown size: its natural size divided by the moment's one factor (3 unless the moment needs it smaller). */
export function petalSize(name: PetalName, factor = 3): { width: number; height: number } {
  const [w, h] = PETAL_PICTURES[name];
  return { width: Math.round(w / factor), height: Math.round(h / factor) };
}

/** The key that remembers a browser has seen the home page's logo assembly. */
export const LOGO_HELLO_KEY = "givezy.logo-hello";

/**
 * True when this browser hasn't seen the moment yet and its storage can be read: worth loading the pictures for. It
 * remembers nothing; claimFirstVisit does, once the pictures are ready.
 */
export function notSeenYet(storage: () => Pick<Storage, "getItem"> | null | undefined, key = LOGO_HELLO_KEY): boolean {
  try {
    const s = storage();
    return Boolean(s) && s!.getItem(key) === null;
  } catch {
    return false;
  }
}

/**
 * True the first time this browser asks, and never again: it remembers the visit and reads it back. If the browser's
 * storage can't be read or written (a private window, blocked site data), it says false, so the moment is not shown
 * rather than shown on every visit.
 */
export function claimFirstVisit(storage: () => Pick<Storage, "getItem" | "setItem"> | null | undefined, key = LOGO_HELLO_KEY): boolean {
  try {
    const s = storage();
    if (!s) return false;
    if (s.getItem(key) !== null) return false;
    s.setItem(key, "1");
    return s.getItem(key) === "1";
  } catch {
    return false;
  }
}
