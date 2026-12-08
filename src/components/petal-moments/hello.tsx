import { petalSize, petalSrc } from "./petals";

/**
 * The three petals waving (Yehuda, 08/12/2026, design review option A): the app's first-screen hello, once more at the
 * end of the home page under "February is close. Be there from day one." They stand on one soft shadow, arrive once
 * with the same rise and settle as the error card's petal (.petal-still), and are still for anyone who asks for less
 * motion. Nothing flies in (the logo hello stays off, 07/12/2026). Decoration only: hidden from screen readers and
 * never over the headline, text or buttons.
 */
export function HelloPetals({ className = "" }: { className?: string }) {
  const size = petalSize("hello", 3);
  return (
    <span aria-hidden className={`pointer-events-none relative block shrink-0 ${className}`} style={size}>
      <span className="contact-shadow contact-shadow-deep" style={{ left: Math.round(size.width * 0.08), bottom: -4, width: Math.round(size.width * 0.84), height: 12 }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc("hello")} alt="" width={size.width} height={size.height} className="petal-still absolute bottom-0 left-0" style={size} />
    </span>
  );
}
