import { petalSize, petalSrc } from "./petals";

/** About 49px wide: one factor for the search's petals. */
const PEEK = petalSize("peek", 6);
/** How far the gloves come down over the box's top edge. */
const GRIP = 5;

/**
 * Find a charity's search box (petal moments, 07/12/2026): an orange petal peeks over the box's top edge at its
 * right end, gloves on the edge, and rises once from behind it as the page opens. It sits above the box, so it never
 * covers what is typed, the box's own buttons or a label. Put it inside the search box (which must be `relative`).
 * Still for anyone who asks their device for less motion (.peek-rise in globals.css). Decoration only.
 */
export function SearchPeek() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute right-5 overflow-hidden sm:right-7"
      style={{ bottom: `calc(100% - ${GRIP}px)`, width: PEEK.width, height: PEEK.height }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc("peek")} alt="" width={PEEK.width} height={PEEK.height} className="peek-rise block" style={{ width: PEEK.width, height: PEEK.height }} />
    </span>
  );
}
