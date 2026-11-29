"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef } from "react";
import { Drop, DropDefs } from "@/components/landing/drop";
import { Screen } from "@/components/landing/gift-story";
import { appLinks } from "@/config/app-links";
import { legalConfig } from "@/config/legal";
import { platformConfig } from "@/config/platform";
import "./story.css";

/**
 * The scroll story (29/11/2026, refined 30/11/2026: "make it amazing"). One small engine:
 * - every element marked data-p gets --p (0 to 1) for how far its scene has scrolled, eased toward the real scroll
 *   position each frame so motion glides instead of jumping, and the loop sleeps once everything has settled;
 * - the hero's glow follows the pointer; cards marked data-tilt lean toward it.
 * The stylesheet (story.css) does the rest. No animation library. With "reduce motion" on, nothing moves and every
 * scene shows in turn.
 */

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** A heading whose words rise in one after another, driven by --v on the nearest scene or beat. */
function Words({ text, em }: { text: string; em?: string }) {
  const parts = text.split(" ");
  const emWords = new Set((em ?? "").split(" ").filter(Boolean));
  return (
    <>
      {parts.map((w, i) => (
        <Fragment key={i}>
          <span className="pg-w" style={{ "--i": i } as React.CSSProperties}>
            <span className={emWords.has(w) ? "em" : undefined}>{w}</span>
          </span>
          {i < parts.length - 1 ? " " : null}
        </Fragment>
      ))}
    </>
  );
}

/** A 3D coin with a rim and an embossed R. Gradients come from <CoinDefs />. */
function Coin({ className = "" }: { className?: string }) {
  return (
    <svg className={`pg-coin ${className}`} viewBox="0 0 100 100" aria-hidden>
      <circle cx="50" cy="53" r="46" fill="url(#cnEdge)" />
      <circle cx="50" cy="48" r="46" fill="url(#cnFace)" />
      <circle cx="50" cy="48" r="37" fill="none" stroke="url(#cnRim)" strokeWidth="4" />
      <text x="50" y="64" textAnchor="middle" className="pg-coin-r" fill="url(#cnRim)">R</text>
      <text x="50" y="62" textAnchor="middle" className="pg-coin-r" style={{ fill: "#fff", opacity: 0.92 }}>R</text>
      <ellipse cx="34" cy="28" rx="14" ry="7" fill="#fff" opacity=".45" transform="rotate(-28 34 28)" />
    </svg>
  );
}

function CoinDefs() {
  const s = (o: number, c: string) => <stop offset={o} style={{ stopColor: c }} />;
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden focusable="false">
      <defs>
        <radialGradient id="cnFace" cx="36%" cy="30%" r="78%">
          {s(0, "color-mix(in srgb, var(--coral) 35%, #fff)")}{s(0.45, "var(--coral)")}{s(1, "color-mix(in srgb, var(--coral) 72%, #7a2e00)")}
        </radialGradient>
        <linearGradient id="cnEdge" x1="0" y1="0" x2="0" y2="1">
          {s(0, "color-mix(in srgb, var(--coral) 70%, #7a2e00)")}{s(1, "color-mix(in srgb, var(--coral) 45%, #4a1a00)")}
        </linearGradient>
        <linearGradient id="cnRim" x1="0" y1="0" x2="1" y2="1">
          {s(0, "color-mix(in srgb, var(--coral) 75%, #7a2e00)")}{s(1, "color-mix(in srgb, var(--coral) 60%, #5a1f00)")}
        </linearGradient>
      </defs>
    </svg>
  );
}

const COINS: { x: string; o: number; s: number; z: string; r: number }[] = [
  { x: "4%", o: -40, s: 1.0, z: "5rem", r: 540 }, { x: "15%", o: -95, s: 1.15, z: "3.2rem", r: -420 },
  { x: "26%", o: -20, s: 0.85, z: "6rem", r: 380 }, { x: "39%", o: -75, s: 1.05, z: "3.6rem", r: -600 },
  { x: "56%", o: -115, s: 1.2, z: "5.4rem", r: 480 }, { x: "68%", o: -35, s: 0.9, z: "3.4rem", r: -360 },
  { x: "79%", o: -85, s: 1.1, z: "6.2rem", r: 620 }, { x: "90%", o: -50, s: 0.95, z: "4rem", r: -520 },
  { x: "9%", o: -160, s: 1.1, z: "4.2rem", r: 400 }, { x: "47%", o: -180, s: 1.25, z: "3rem", r: -460 },
  { x: "72%", o: -150, s: 1.0, z: "4.6rem", r: 560 }, { x: "95%", o: -125, s: 1.15, z: "3.2rem", r: -400 },
];

const NODES: { x: number; y: number; label: string; note: string; d: number }[] = [
  { x: 130, y: 110, label: "Gifts", note: "Paid and recorded", d: 0.1 },
  { x: 870, y: 110, label: "Donors", note: "Every one kept", d: 0.14 },
  { x: 90, y: 300, label: "s18A receipts", note: "Done with you", d: 0.18 },
  { x: 910, y: 300, label: "Thank-yous", note: "In your words", d: 0.22 },
  { x: 150, y: 490, label: "Monthly donations", note: "Looked after", d: 0.26 },
  { x: 850, y: 490, label: "Your team", note: "The right access", d: 0.3 },
];
const curve = (x: number, y: number) => `M500 300 C ${(500 + x) / 2} 300, ${(500 + x) / 2} ${y}, ${x} ${y}`;

export function Story() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.classList.add("pg-rm");
      return;
    }
    el.classList.add("pg-live");
    const scenes = [...el.querySelectorAll<HTMLElement>("[data-p]")].map((node) => ({ node, now: 0, target: 0 }));
    let raf = 0;
    const measure = () => {
      const vh = window.innerHeight;
      for (const s of scenes) {
        const r = s.node.getBoundingClientRect();
        const mode = s.node.dataset.p;
        s.target = mode === "pin" ? clamp(-r.top / Math.max(1, r.height - vh)) : mode === "out" ? clamp(-r.top / Math.max(1, r.height)) : clamp((vh - r.top) / (vh + r.height));
      }
    };
    const frame = () => {
      raf = 0;
      measure();
      let moving = false;
      for (const s of scenes) {
        const d = s.target - s.now;
        // Ease toward the scroll position: quick enough to feel direct, soft enough to glide.
        s.now = Math.abs(d) < 0.0004 ? s.target : s.now + d * 0.16;
        if (s.now !== s.target) moving = true;
        s.node.style.setProperty("--p", s.now.toFixed(4));
      }
      if (moving) raf = requestAnimationFrame(frame);
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    // Start where the page already is (a reload halfway down), without gliding in from the top.
    measure();
    for (const s of scenes) {
      s.now = s.target;
      s.node.style.setProperty("--p", s.now.toFixed(4));
    }

    // The hero's light follows the pointer; cards lean toward it. Fine pointers only (not phones).
    const fine = window.matchMedia("(pointer: fine)").matches;
    const hero = el.querySelector<HTMLElement>(".pg-hero");
    const onMove = (e: PointerEvent) => {
      if (hero) {
        const r = hero.getBoundingClientRect();
        hero.style.setProperty("--mx", `${((e.clientX - r.left) / r.width) * 100}%`);
        hero.style.setProperty("--my", `${((e.clientY - r.top) / r.height) * 100}%`);
      }
      const card = (e.target as HTMLElement).closest<HTMLElement>("[data-tilt]");
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--ty", `${((e.clientX - r.left) / r.width - 0.5) * 10}deg`);
        card.style.setProperty("--tx", `${(0.5 - (e.clientY - r.top) / r.height) * 10}deg`);
      }
    };
    const onLeave = (e: PointerEvent) => {
      const card = (e.target as HTMLElement).closest?.<HTMLElement>("[data-tilt]");
      if (card) {
        card.style.setProperty("--tx", "0deg");
        card.style.setProperty("--ty", "0deg");
      }
    };
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", wake);
    if (fine) {
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerout", onLeave);
    }
    return () => {
      window.removeEventListener("scroll", wake);
      window.removeEventListener("resize", wake);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerout", onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const email = legalConfig.supportEmail;
  return (
    <div ref={root} className="pg full-bleed">
      <DropDefs />
      <CoinDefs />

      <nav className="pg-nav" aria-label="Main">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt={platformConfig.appName} width={97} height={32} />
        <a className="hide-sm" href="#how">How it works</a>
        <a className="hide-sm" href="#charities">For charities</a>
        <Link className="go" href="/charities">Find a charity</Link>
      </nav>

      {/* 1. Hero: the promise on the left, the drop on a lit platform with coins in orbit on the right. */}
      <header className="pg-hero pg-grain" data-p="out">
        <div className="pg-hero-light" aria-hidden />
        <svg className="pg-swirl" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
          <path d="M-120 820 C 260 560 460 900 820 640 S 1220 180 1600 300" fill="none" style={{ stroke: "var(--honey)" }} strokeWidth="150" strokeLinecap="round" opacity=".16" />
          <path d="M-120 900 C 300 700 500 980 860 740 S 1240 320 1600 460" fill="none" style={{ stroke: "var(--coral)" }} strokeWidth="3" strokeLinecap="round" opacity=".55" strokeDasharray="2 14" />
        </svg>
        <div className="pg-hero-grid pg-wrap">
          <div className="pg-hero-copy">
            {appLinks.launchMonth ? <p className="pg-pill"><i />Launching in South Africa, {appLinks.launchMonth}</p> : null}
            <h1 className="pg-rise"><Words text="Giving, made easy." em="made easy." /></h1>
            <p className="sub">Find a charity you trust, give in a few taps, and never chase an s18A receipt again.</p>
            <div className="btns">
              <Link href="/charities" className="pg-btn pg-orange">Find a charity<span aria-hidden className="arr">→</span></Link>
              <a href="#charities" className="pg-btn pg-glass">I run a charity</a>
            </div>
          </div>
          <div className="pg-hero-stage" aria-hidden>
            <div className="pg-platform" />
            <div className="pg-orbit">
              <span className="o1"><Coin /></span>
              <span className="o2"><span className="pg-sphere lav" /></span>
              <span className="o3"><span className="pg-sphere or" /></span>
              <span className="o4"><span className="pg-ring" /></span>
            </div>
            <Drop pose="wave" className="pg-hero-drop" />
          </div>
        </div>
        <a href="#how" className="pg-scrollcue" aria-label="Scroll to how it works"><span /></a>
      </header>

      {/* 2. Three beats, pinned: coins fall and flip, the drop changes pose. */}
      <section id="how" className="pg-steps pg-sheet" data-p="pin" aria-label="How giving works">
        <div className="pg-steps-stick pg-grain">
          <div className="pg-coinfall" aria-hidden>
            {COINS.map((c, i) => (
              <span key={i} className="pg-fall" style={{ "--x": c.x, "--o": c.o, "--s": c.s, "--z": c.z, "--r": c.r } as React.CSSProperties}>
                <Coin />
              </span>
            ))}
          </div>
          <div className="pg-beat pg-b1"><p className="num">01</p><h2><Words text="Find a charity." em="charity." /></h2><p className="lead">Every one is checked by a person before it can take a gift.</p></div>
          <div className="pg-beat pg-b2"><p className="num">02</p><h2><Words text="Give in a few taps." em="few taps." /></h2><p className="lead">Once, or every month. Pause whenever you like.</p></div>
          <div className="pg-beat pg-b3"><p className="num">03</p><h2><Words text="Watch it grow." em="grow." /></h2><p className="lead">Goals, streaks, and every s18A receipt in one place.</p></div>
          <div className="pg-stage-drop" aria-hidden>
            <div className="pg-platform small" />
            <Drop pose="think" className="pg-fade pg-b1" />
            <Drop pose="cheer" className="pg-fade pg-b2" />
            <Drop pose="trophy" className="pg-fade pg-b3" />
          </div>
          <div className="pg-progress" aria-hidden><span /></div>
        </div>
      </section>

      {/* 3. For charities: a card grows until it fills the screen, and the real dashboard rises into it. */}
      <section id="charities" className="pg-open" data-p="pin" aria-label="For charities">
        <div className="pg-open-stick">
          <div className="pg-panel pg-grain">
            <p className="eyebrow">For charities</p>
            <h2>Every gift, every donor, <span className="em">every receipt.</span></h2>
            <p className="lead">The real dashboard, with a made-up charity. It is what you use from launch day.</p>
            <div className="pg-win">
              <div className="bar" aria-hidden><i /><i /><i /><span>givezy.co.za/charity-admin</span></div>
              <Screen name="overview" alt="The charity dashboard's overview, with made-up sample data." />
            </div>
          </div>
        </div>
      </section>

      {/* 4. Three reasons */}
      <section className="pg-reasons pg-sheet" data-p="view">
        <div className="pg-wrap">
          <p className="pg-kicker">Why Givezy</p>
          <h2 className="pg-rise"><Words text="Three reasons to give." em="give." /></h2>
          <ul className="pg-cards">
            <li className="pg-card" data-tilt style={{ "--d": 0.22 } as React.CSSProperties}>
              <span className="obj" aria-hidden>
                <svg viewBox="0 0 120 120"><defs><radialGradient id="rBadge" cx="36%" cy="30%" r="80%"><stop offset="0" style={{ stopColor: "color-mix(in srgb, var(--brand) 55%, #fff)" }} /><stop offset=".55" style={{ stopColor: "var(--brand)" }} /><stop offset="1" style={{ stopColor: "var(--brand-deep)" }} /></radialGradient></defs>
                  <path d="M60 8l12 10 16-3 6 15 15 7-4 16 8 14-12 11-1 16-16 2-9 14-13-8-13 8-9-14-16-2-1-16L-3 70l8-14-4-16 15-7 6-15 16 3z" transform="translate(7 3) scale(.88)" fill="url(#rBadge)" />
                  <ellipse cx="42" cy="34" rx="16" ry="8" fill="#fff" opacity=".35" transform="rotate(-30 42 34)" />
                  <path d="M38 62l15 15 30-32" fill="none" stroke="#fff" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </span>
              <h3>Trusted</h3><p>Every charity is checked by a person before it can take a gift.</p>
            </li>
            <li className="pg-card" data-tilt style={{ "--d": 0.28 } as React.CSSProperties}>
              <span className="obj" aria-hidden>
                <svg viewBox="0 0 120 120"><defs><linearGradient id="rPaper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" /><stop offset="1" style={{ stopColor: "var(--honey-soft)" }} /></linearGradient></defs>
                  <g transform="rotate(-8 60 60)"><path d="M26 10h68v92l-11-8-12 8-11-8-11 8-12-8-11 8z" fill="url(#rPaper)" style={{ filter: "drop-shadow(0 14px 14px rgb(23 73 181 / .28))" }} />
                    <rect x="40" y="26" width="40" height="8" rx="4" style={{ fill: "var(--honey)" }} /><rect x="40" y="44" width="28" height="7" rx="3.5" style={{ fill: "var(--honey)" }} />
                    <circle cx="74" cy="72" r="16" style={{ fill: "var(--sage)" }} /><path d="M66 72l6 6 11-12" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /></g></svg>
              </span>
              <h3>Sorted</h3><p>One s18A receipt a year from each charity that issues them, ready for your tax return.</p>
            </li>
            <li className="pg-card" data-tilt style={{ "--d": 0.34 } as React.CSSProperties}>
              <span className="obj" aria-hidden>
                <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="44" fill="none" style={{ stroke: "var(--border)" }} strokeWidth="18" />
                  <circle className="pg-ring-fill" cx="60" cy="60" r="44" fill="none" style={{ stroke: "var(--coral)" }} strokeWidth="18" strokeLinecap="round" strokeDasharray="276.5" transform="rotate(-90 60 60)" />
                  <circle cx="60" cy="60" r="22" style={{ fill: "var(--brand)" }} /><path d="M60 48l4 8 9 1-6.5 6 1.7 9L60 68l-8.2 4 1.7-9-6.5-6 9-1z" style={{ fill: "var(--honey)" }} /></svg>
              </span>
              <h3>Rewarding</h3><p>Set a goal for the tax year, watch your ring fill and keep a streak of months you gave.</p>
            </li>
          </ul>
        </div>
      </section>

      {/* 5. Everything connected: light travels from the drop to each part of the dashboard. */}
      <section className="pg-net pg-sheet" data-p="view">
        <div className="pg-wrap">
          <p className="pg-kicker">For charities</p>
          <h2 className="pg-rise"><Words text="One place for everything a charity needs." em="One place" /></h2>
          <p className="lead">Gifts, donors, receipts and thank-yous, all connected.</p>
          <div className="pg-map">
            <svg className="lines" viewBox="0 0 1000 600" aria-hidden preserveAspectRatio="none">
              <defs>
                <linearGradient id="netLine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" style={{ stopColor: "var(--brand)" }} /><stop offset="1" style={{ stopColor: "var(--honey)" }} /></linearGradient>
              </defs>
              {NODES.map((n) => (
                <g key={n.label}>
                  <path className="pg-line-p" pathLength={1} d={curve(n.x, n.y)} style={{ "--d": n.d } as React.CSSProperties} />
                  <circle className="pg-spark-dot" r="5">
                    <animateMotion dur={`${2.6 + n.d * 4}s`} repeatCount="indefinite" path={curve(n.x, n.y)} />
                  </circle>
                </g>
              ))}
            </svg>
            <div className="pg-hub"><span className="pulse" /><Drop pose="wave" /></div>
            {NODES.map((n) => (
              <span key={n.label} className="pg-node" style={{ left: `${n.x / 10}%`, top: `${(n.y / 600) * 100}%`, "--d": n.d + 0.04 } as React.CSSProperties}>
                <strong>{n.label}</strong>
                <small>{n.note}</small>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Facts */}
      <section className="pg-facts pg-sheet pg-grain" data-p="view">
        <div className="pg-wrap">
          <p className="pg-kicker light">Built to be trusted with money</p>
          <ul>
            {([
              ["1", "s18A receipt a year from each charity that issues them, checked by the charity before it goes out.", 0.2],
              ["0", "rand of a charity's gift held by Givezy. Your gift is paid to the charity, not to us.", 0.26],
              ["100%", "of charities are looked at by a person: registration documents and bank details are checked first.", 0.32],
            ] as [string, string, number][]).map(([big, text, d]) => (
              <li key={big} style={{ "--d": d } as React.CSSProperties}><span className="big">{big}</span><p>{text}</p></li>
            ))}
          </ul>
        </div>
      </section>

      {/* 7. Close, with the giant wordmark. */}
      <section className="pg-close pg-sheet pg-grain" data-p="view">
        <div className="pg-wrap">
          <Drop pose="trophy" className="pg-close-drop" />
          <h2 className="pg-rise"><Words text="What you give can go further." em="further." /></h2>
          <div className="btns">
            <Link href="/charities" className="pg-btn pg-orange">Find a charity<span aria-hidden className="arr">→</span></Link>
            <Link href="/apply" className="pg-btn pg-glass">Apply to list your charity</Link>
          </div>
          <nav className="links" aria-label="More">
            <Link href="/for-donors">For donors</Link>
            <Link href="/for-charities">For charities</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            {email ? <a href={`mailto:${email}`}>{email}</a> : null}
          </nav>
        </div>
        <div className="pg-mark" aria-hidden>Givezy</div>
      </section>
    </div>
  );
}
