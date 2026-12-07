import { petalSize, petalSrc } from "./petals";

/** One factor for the whole moment, so the two petals stay the same size next to each other (about 55px tall). */
const FACTOR = 6.6;
const BLUE = petalSize("catch-blue", FACTOR);
const LILAC = petalSize("catch-lilac", FACTOR);
/** The space between the two pictures: close, with their raised hands about 45px apart. */
const GAP = 34;
/** The heart, and how high it lifts on its way across (a low arc, at hand height). */
const HEART = 16;
const ARC = 9;
/** Room above the petals for the heart in its arc, and below them for their shadows. */
const TOP = 16;
const FLOOR = 4;
const TALLEST = Math.max(BLUE.height, LILAC.height);
/**
 * The blue petal's raised right glove and the lilac petal's raised left glove, and the middle of each one's feet, as
 * parts of their pictures (measured on the pictures in public/petals).
 */
const BLUE_TOP = TOP + TALLEST - BLUE.height;
const LILAC_LEFT = BLUE.width + GAP;
const LILAC_TOP = TOP + TALLEST - LILAC.height;
const BLUE_HAND = { x: BLUE.width * 0.9, y: BLUE_TOP + BLUE.height * 0.15 };
const LILAC_HAND = { x: LILAC_LEFT + LILAC.width * 0.1, y: LILAC_TOP + LILAC.height * 0.24 };
const FEET = 0.6;

/**
 * The waiting card's petals (petal moments, 07/12/2026; made calmer after Yehuda's design review the same day): two
 * petals stand close, and a small orange heart passes from one's raised hand to the other's, in a low arc at hand
 * height, and back; the one that catches it gives a tiny squash and settles. It is a status picture, so it moves only
 * while the page is checking; the words beside it say what is happening. With `moving` off (nothing is being checked
 * on the page, for example a payment a person must review), once the page stops checking by itself, or for anyone
 * who asks their device for less motion, the heart rests between their hands and nothing moves (.relay-* in
 * globals.css). Each petal stands on a soft shadow. Decoration only.
 */
export function PaymentRelay({ moving = true }: { moving?: boolean }) {
  const width = LILAC_LEFT + LILAC.width;
  const height = TOP + TALLEST + FLOOR;
  const vars = {
    "--relay-span": `${Math.round(LILAC_HAND.x - BLUE_HAND.x)}px`,
    "--relay-drop": `${Math.round(LILAC_HAND.y - BLUE_HAND.y)}px`,
    "--relay-arc": `-${ARC}px`,
  } as React.CSSProperties;
  return (
    <div aria-hidden className={`pointer-events-none relative mb-4 ${moving ? "relay-moving" : ""}`} style={{ width, height, ...vars }}>
      <Petal name="catch-blue" size={BLUE} left={0} top={BLUE_TOP} catchClass="relay-catch-blue" />
      <Petal name="catch-lilac" size={LILAC} left={LILAC_LEFT} top={LILAC_TOP} catchClass="relay-catch-lilac" />
      {/* The heart sits in the blue petal's palm; .relay-x carries it across (and rests it halfway when still). */}
      <span className="relay-x absolute" style={{ left: Math.round(BLUE_HAND.x - HEART / 2), top: Math.round(BLUE_HAND.y - HEART * 0.8) }}>
        <span className="relay-y block">
          <svg width={HEART} height={HEART} viewBox="0 0 24 24" className="block fill-coral">
            <path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.4 2.9 4.5 6.6 4.5c2.2 0 3.7 1.2 5.4 3.2 1.7-2 3.2-3.2 5.4-3.2 3.7 0 5.7 3.9 4.2 7.2C19.5 16.4 12 21 12 21z" />
          </svg>
        </span>
      </span>
    </div>
  );
}

/** One petal on its shadow. The shadow stays put while the petal squashes on a catch. */
function Petal({ name, size, left, top, catchClass }: { name: "catch-blue" | "catch-lilac"; size: { width: number; height: number }; left: number; top: number; catchClass: string }) {
  const shadow = Math.round(size.width * 0.62);
  return (
    <>
      <span className="contact-shadow" style={{ left: Math.round(left + size.width * FEET - shadow / 2), top: top + size.height - 5, width: shadow }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc(name)} alt="" width={size.width} height={size.height} className={`${catchClass} absolute`} style={{ left, top, width: size.width, height: size.height }} />
    </>
  );
}
