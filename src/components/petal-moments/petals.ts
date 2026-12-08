/**
 * Petal moments (07/12/2026): the logo's petals, acting at one moment each on the website (waiting for a payment, and
 * a search on Find a charity that finds nothing). No imports, so the tests can read it as it is. The home page's logo
 * hello (three petals flying into the logo) came off the same day; the app's welcome hello and the offline and error
 * petals were added later that day (docs/givezy-characters.md).
 *
 * Every picture in public/petals is cut at the same scale and saved at three times its intended size. So a petal is
 * shown at its natural size divided by one factor (3, or one common factor for a whole moment), never stretched on
 * its own, and all petals stay the same size next to each other.
 */

/** Each picture's natural size in pixels (width, height), as saved in public/petals. */
export const PETAL_PICTURES = {
  "catch-lilac": [329, 358],
  "catch-blue": [318, 376],
  shrug: [360, 316],
  point: [323, 318],
  // Yehuda, 07/12/2026: offline (blue, holding an unplugged cable) and "that didn't open" (lilac, hand on head).
  offline: [422, 350],
  oops: [231, 340],
  // Yehuda, 08/12/2026: the three petals waving (the app's first-screen hello), once more at the end of the home page.
  hello: [900, 385],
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
