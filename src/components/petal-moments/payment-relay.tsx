import { petalSize, petalSrc } from "./petals";

/** One factor for the whole moment, so the two petals stay the same size next to each other (about 60px tall). */
const FACTOR = 6;
const BLUE = petalSize("catch-blue", FACTOR);
const LILAC = petalSize("catch-lilac", FACTOR);
/** The space between the two petals, and how high the heart arcs above their hands. */
const GAP = 40;
const ARC = 16;
const HEART = 20;
/** Room above the petals for the heart's arc. */
const TOP = ARC + 8;
/** The blue petal's raised right glove and the lilac petal's raised left glove, as parts of their pictures. */
const BLUE_HAND = { x: BLUE.width * 0.88, y: TOP + BLUE.height * 0.1 };
const LILAC_HAND = { x: BLUE.width + GAP + LILAC.width * 0.08, y: TOP + Math.max(BLUE.height, LILAC.height) - LILAC.height + LILAC.height * 0.1 };

/**
 * The waiting card's petals (petal moments, 07/12/2026): two petals pass a small orange heart from hand to hand and
 * back, for as long as the page is waiting on the payment provider. It is a status picture, so it keeps going only
 * while waiting; the words beside it say what is happening. With `moving` off (nothing is being checked on the page,
 * for example a payment a person must review), or for anyone who asks their device for less motion, the heart rests
 * between them and nothing moves (.relay-* in globals.css). Decoration only.
 */
export function PaymentRelay({ moving = true }: { moving?: boolean }) {
  const height = TOP + Math.max(BLUE.height, LILAC.height);
  const span = LILAC_HAND.x - BLUE_HAND.x;
  return (
    <div
      aria-hidden
      className={`pointer-events-none relative mb-4 flex items-end ${moving ? "relay-moving" : ""}`}
      style={{ width: BLUE.width + GAP + LILAC.width, height, gap: GAP, ["--relay-span" as string]: `${Math.round(span)}px`, ["--relay-arc" as string]: `-${ARC}px` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc("catch-blue")} alt="" width={BLUE.width} height={BLUE.height} className="shrink-0" style={{ width: BLUE.width, height: BLUE.height }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc("catch-lilac")} alt="" width={LILAC.width} height={LILAC.height} className="shrink-0" style={{ width: LILAC.width, height: LILAC.height }} />
      <span className="relay-x absolute" style={{ left: Math.round(BLUE_HAND.x - HEART / 2), top: Math.round(BLUE_HAND.y - HEART + 4) }}>
        <span className="relay-y block">
          <svg width={HEART} height={HEART} viewBox="0 0 24 24" className="block fill-coral">
            <path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.4 2.9 4.5 6.6 4.5c2.2 0 3.7 1.2 5.4 3.2 1.7-2 3.2-3.2 5.4-3.2 3.7 0 5.7 3.9 4.2 7.2C19.5 16.4 12 21 12 21z" />
          </svg>
        </span>
      </span>
    </div>
  );
}
