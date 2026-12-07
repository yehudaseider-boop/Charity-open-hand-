"use client";

import { useEffect, useState } from "react";
import { claimFirstVisit, notSeenYet, petalSize, petalSrc, type PetalName } from "./petals";

/** The three flying petals: where each comes from, and when it leaves (ms). Lilac from the left, orange from below, blue from the right. */
const FLIERS: { name: PetalName; from: "left" | "bottom" | "right"; delay: number }[] = [
  { name: "fly-lilac", from: "left", delay: 0 },
  { name: "fly-orange", from: "bottom", delay: 120 },
  { name: "fly-blue", from: "right", delay: 240 },
];

type Flight = { name: PetalName; width: number; height: number; delay: number; vars: Record<string, string> };

/** The header's logo picture, if it is on screen (the full header; other headers hide it). */
function headerLogo(): DOMRect | null {
  const img = document.querySelector<HTMLImageElement>('.site-header img[src="/brand/logo-400.png"]');
  const r = img?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 && r.bottom > 0 ? r : null;
}

/** Each petal's path, in pixels from the window's top left: off screen, just short of the logo, then into it. */
function flights(logo: DOMRect, vw: number, vh: number): Flight[] {
  const cx = logo.left + logo.width / 2;
  const cy = logo.top + logo.height / 2;
  return FLIERS.map(({ name, from, delay }) => {
    const { width, height } = petalSize(name);
    const start =
      from === "left" ? { x: -width, y: cy + vh * 0.4 } : from === "right" ? { x: vw + width, y: cy + vh * 0.3 } : { x: vw * 0.45, y: vh + height };
    // Just short of the logo, on the side it came from, before shrinking into it.
    const dx = start.x - cx;
    const dy = start.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    const near = { x: cx + (dx / len) * 56, y: cy + (dy / len) * 56 };
    const px = (n: number) => `${Math.round(n)}px`;
    return {
      name,
      width,
      height,
      delay,
      vars: {
        "--x0": px(start.x - width / 2),
        "--y0": px(start.y - height / 2),
        "--x1": px(near.x - width / 2),
        "--y1": px(near.y - height / 2),
        "--x2": px(cx - width / 2),
        "--y2": px(cy - height / 2),
      },
    };
  });
}

/**
 * The home page's first-visit moment (petal moments, 07/12/2026): the logo's three petals fly in from off screen,
 * meet at the header's logo, shrink into it and fade, so they become the logo. Once per browser (remembered under
 * "givezy.logo-hello"; if the browser can't remember, it is not shown at all), after the page has loaded, and never
 * for anyone who asks their device for less motion. Decoration only: nothing to click, nothing read aloud, and the
 * layer is fixed over the window, so nothing on the page moves.
 */
export function LogoAssembly() {
  const [flight, setFlight] = useState<Flight[] | null>(null);

  useEffect(() => {
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const begin = () => {
      timer = setTimeout(async () => {
        if (cancelled || !headerLogo()) return;
        if (!notSeenYet(() => window.localStorage)) return;
        // The pictures load only now, and the flight starts once all three are ready. The visit is remembered only
        // then: if a picture fails, nothing is shown and the next visit can try again.
        try {
          await Promise.all(
            FLIERS.map((f) => {
              const img = new Image();
              img.src = petalSrc(f.name);
              return img.decode();
            }),
          );
        } catch {
          return;
        }
        const logo = headerLogo();
        if (cancelled || !logo) return;
        if (!claimFirstVisit(() => window.localStorage)) return;
        setFlight(flights(logo, window.innerWidth, window.innerHeight));
        timer = setTimeout(() => setFlight(null), 2200);
      }, 250);
    };
    if (document.readyState === "complete") begin();
    else window.addEventListener("load", begin, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", begin);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!flight) return null;
  return (
    <div aria-hidden className="petal-assembly pointer-events-none fixed inset-0 z-[60] overflow-hidden print:hidden">
      {flight.map((f, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={f.name}
          src={petalSrc(f.name)}
          alt=""
          width={f.width}
          height={f.height}
          decoding="async"
          className="petal-assemble absolute left-0 top-0"
          style={{ ...f.vars, animationDelay: `${f.delay}ms`, width: f.width, height: f.height } as React.CSSProperties}
          onAnimationEnd={i === flight.length - 1 ? () => setFlight(null) : undefined}
        />
      ))}
    </div>
  );
}
