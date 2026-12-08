import { petalSize, petalSrc } from "./petals";

/** One factor for this moment, so the shrug and the point are the same petal at the same size (about 80px tall). */
const FACTOR = 4;
const SHRUG = petalSize("shrug", FACTOR);
const POINT = petalSize("point", FACTOR);
const BOX = { width: Math.max(SHRUG.width, POINT.width), height: Math.max(SHRUG.height, POINT.height) };
const SHADOW = Math.round(BOX.width * 0.55);

/**
 * A search on Find a charity that finds nothing (petal moments, 07/12/2026): an orange petal shrugs, then after about
 * 3 seconds turns to point down and right, at the button just after it: "Ask us to add it" (the card shows it only for a
 * typed search, while charity requests are open; otherwise the card keeps its lilac drop).
 * Both pictures sit in one box of fixed size, so nothing moves around them. For anyone who asks their device for less
 * motion it just points (.nothing-* in globals.css). It stands on a soft shadow, like the waiting card's petals.
 * Decoration only. Both pictures are asked for at low priority (speed check, 08/12/2026): the page-not-found card is
 * part of every page's build, and React fetched these two ahead of every page's own pictures; at "low" React leaves them
 * out, and the not-found card still gets them straight away (loading="lazy" made that card 0.6 seconds slower).
 */
export function NothingFoundPetal() {
  return (
    <span aria-hidden className="pointer-events-none relative block shrink-0" style={{ width: BOX.width, height: BOX.height }}>
      {/* A soft shadow under the feet (both pictures stand in the same place), so the petal stands on the card. */}
      <span className="contact-shadow" style={{ left: Math.round(BOX.width * 0.42 - SHADOW / 2), bottom: -4, width: SHADOW }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc("shrug")} alt="" fetchPriority="low" width={SHRUG.width} height={SHRUG.height} className="nothing-shrug absolute bottom-0 left-0" style={{ width: SHRUG.width, height: SHRUG.height }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc("point")} alt="" fetchPriority="low" width={POINT.width} height={POINT.height} className="nothing-point absolute bottom-0 right-0" style={{ width: POINT.width, height: POINT.height }} />
    </span>
  );
}
