import { petalSize, petalSrc } from "./petals";

/**
 * The three petals waving (Yehuda, 08/12/2026, design review option A): the app's first-screen hello, once more at the
 * end of the home page under "February is close. Be there from day one." They stand on one soft shadow, arrive once
 * with the same rise and settle as the error card's petal (.petal-still), and are still for anyone who asks for less
 * motion. Nothing flies in (the logo hello stays off, 07/12/2026). Decoration only: hidden from screen readers and
 * never over the headline, text or buttons.
 */
/** `first`: at the top of the page (the holding page), where it is the biggest thing on a phone's first screen: asked
 *  for before anything else and shown at once, without the rise, so it is up within 2.5 seconds (speed check, 08/12/2026).
 *  Lower down (the home page's close) it loads only as it nears the screen, so it never slows the top of the page. */
export function HelloPetals({ className = "", first = false }: { className?: string; first?: boolean }) {
  const size = petalSize("hello", 3);
  return (
    <span aria-hidden className={`pointer-events-none relative block shrink-0 ${className}`} style={size}>
      <span className="contact-shadow contact-shadow-deep" style={{ left: Math.round(size.width * 0.08), bottom: -4, width: Math.round(size.width * 0.84), height: 12 }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={petalSrc("hello")} alt="" width={size.width} height={size.height} loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : "auto"} className={`${first ? "" : "petal-still "}absolute bottom-0 left-0`} style={size} />
    </span>
  );
}
