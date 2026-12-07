import { petalSize, petalSrc } from "./petals";

/** The same factor as the nothing-found petal, so every petal is the same size on every page. */
const FACTOR = 4;

/**
 * A petal that stands and says one thing (proposal, 07/12/2026), on the error card: the blue petal holding an unplugged
 * cable when the browser is offline, the lilac petal with a hand on its head when a page didn't open. It arrives once
 * with a soft rise and settle (.petal-still in globals.css), then stands still on its shadow. Decoration only.
 */
export function PetalStill({ name }: { name: "offline" | "oops" }) {
  const size = petalSize(name, FACTOR);
  const shadow = Math.round(Math.min(size.width, size.height * 0.75) * 0.8);
  return (
    <span aria-hidden className="pointer-events-none relative block shrink-0" style={size}>
      <span className="contact-shadow" style={{ left: Math.round(size.width / 2 - shadow / 2), bottom: -4, width: shadow }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc(name)} alt="" width={size.width} height={size.height} className="petal-still absolute bottom-0 left-0" style={size} />
    </span>
  );
}
