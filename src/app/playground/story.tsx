"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Drop, DropDefs } from "@/components/landing/drop";
import { Screen } from "@/components/landing/gift-story";
import { appLinks } from "@/config/app-links";
import { legalConfig } from "@/config/legal";
import { platformConfig } from "@/config/platform";
import "./story.css";

/**
 * The scroll story. One small engine: every element marked data-p gets a --p between 0 and 1 for how far its scene has
 * scrolled, and the stylesheet does the rest (story.css), so there is no animation library and nothing runs when the
 * screen is still. With "reduce motion" on, nothing moves and every beat is shown in turn.
 */

const clamp = (n: number) => Math.min(1, Math.max(0, n));

const COINS: { x: string; o: number; s: number; z: string; r: number }[] = [
  { x: "6%", o: -40, s: 1.0, z: "4.2rem", r: 300 }, { x: "17%", o: -90, s: 1.15, z: "3rem", r: -240 },
  { x: "29%", o: -20, s: 0.85, z: "5rem", r: 200 }, { x: "41%", o: -70, s: 1.05, z: "3.4rem", r: -320 },
  { x: "55%", o: -110, s: 1.2, z: "4.6rem", r: 260 }, { x: "66%", o: -35, s: 0.9, z: "3.2rem", r: -180 },
  { x: "77%", o: -80, s: 1.1, z: "5.2rem", r: 340 }, { x: "88%", o: -50, s: 0.95, z: "3.6rem", r: -280 },
  { x: "12%", o: -150, s: 1.1, z: "3.8rem", r: 220 }, { x: "48%", o: -170, s: 1.25, z: "2.8rem", r: -260 },
  { x: "71%", o: -140, s: 1.0, z: "4rem", r: 300 }, { x: "93%", o: -120, s: 1.15, z: "2.9rem", r: -200 },
];

function Spark({ w, color }: { w: string; color: string }) {
  return (
    <span className="pg-spark" style={{ "--w": w } as React.CSSProperties}>
      <svg viewBox="0 0 40 40" aria-hidden><path d="M20 0c2 11 9 18 20 20-11 2-18 9-20 20-2-11-9-18-20-20C11 18 18 11 20 0Z" style={{ fill: color }} /></svg>
    </span>
  );
}


export function Story() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.classList.add("pg-rm");
      return;
    }
    const scenes = [...el.querySelectorAll<HTMLElement>("[data-p]")];
    let raf = 0;
    const update = () => {
      raf = 0;
      const vh = window.innerHeight;
      for (const s of scenes) {
        const r = s.getBoundingClientRect();
        const mode = s.dataset.p;
        const p = mode === "pin" ? clamp(-r.top / Math.max(1, r.height - vh)) : mode === "out" ? clamp(-r.top / Math.max(1, r.height)) : clamp((vh - r.top) / (vh + r.height));
        s.style.setProperty("--p", p.toFixed(4));
      }
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    update();
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const email = legalConfig.supportEmail;
  return (
    <div ref={root} className="pg full-bleed">
      <DropDefs />

      <nav className="pg-nav" aria-label="Main">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt={platformConfig.appName} width={97} height={32} />
        <a className="hide-sm" href="#how">How it works</a>
        <a className="hide-sm" href="#charities">For charities</a>
        <Link className="go" href="/charities">Find a charity</Link>
      </nav>

      {/* 1. Hero */}
      <header className="pg-hero" data-p="out">
        <svg className="pg-swirl" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
          <path d="M-80 760 C 280 520 420 880 760 600 S 1180 120 1560 280" fill="none" style={{ stroke: "var(--honey)" }} strokeWidth="120" strokeLinecap="round" opacity=".28" />
          <path d="M-80 860 C 300 640 460 940 800 700 S 1200 260 1560 420" fill="none" style={{ stroke: "var(--coral)" }} strokeWidth="26" strokeLinecap="round" opacity=".5" />
        </svg>
        <div className="pg-float hm" style={{ left: "7%", top: "26%", "--sp": -140, "--rt": 40 } as React.CSSProperties}><div className="pg-coin" style={{ width: "5.2rem", height: "5.2rem", fontSize: "2.2rem", animationDuration: "5s" }}>R</div></div>
        <div className="pg-float hm" style={{ right: "8%", top: "22%", "--sp": -90, "--rt": -30 } as React.CSSProperties}><div className="pg-ring" style={{ width: "7rem", height: "7rem" }} /></div>
        <div className="pg-float" style={{ left: "20%", top: "62%", "--sp": -200 } as React.CSSProperties}><div className="pg-sphere" style={{ width: "3rem", height: "3rem" }} /></div>
        <div className="pg-float" style={{ right: "18%", top: "58%", "--sp": -170, "--rt": 25 } as React.CSSProperties}><div className="pg-sphere or" style={{ width: "3.6rem", height: "3.6rem" }} /></div>
        <div className="pg-float hm" style={{ right: "30%", top: "14%", "--sp": -60 } as React.CSSProperties}><Spark w="2.2rem" color="var(--honey)" /></div>
        <div className="pg-float hm" style={{ left: "34%", top: "20%", "--sp": -110 } as React.CSSProperties}><Spark w="1.4rem" color="#fff" /></div>
        <div className="pg-float" style={{ left: "12%", top: "80%", "--sp": -120 } as React.CSSProperties}><Spark w="1.8rem" color="var(--coral)" /></div>

        <div className="pg-hero-in">
          {appLinks.launchMonth ? <p className="pg-pill"><i />Launching in South Africa, {appLinks.launchMonth}</p> : null}
          <h1>Giving, <em>made easy.</em></h1>
          <p className="sub">Find a charity you trust, give in a few taps, and never chase an s18A receipt again.</p>
          <div className="btns">
            <Link href="/charities" className="pg-btn pg-orange">Find a charity</Link>
            <a href="#charities" className="pg-btn pg-line">I run a charity</a>
          </div>
        </div>
        <Drop pose="wave" className="pg-hero-drop" />
      </header>

      {/* 2. Step through */}
      <section id="how" className="pg-steps" data-p="pin" aria-label="How giving works">
        <div className="pg-steps-stick">
          <div className="pg-coinfall" aria-hidden>
            {COINS.map((c, i) => (
              <span key={i} className="pg-fall" style={{ "--x": c.x, "--o": c.o, "--s": c.s, "--z": c.z, "--r": c.r } as React.CSSProperties}>
                <span className="pg-coin">R</span>
              </span>
            ))}
          </div>
          <div className="pg-beat pg-b1"><h2>Find a <em>charity.</em></h2><p>Every one is checked by a person before it can take a gift.</p></div>
          <div className="pg-beat pg-b2"><h2>Give in a <em>few taps.</em></h2><p>Once, or every month. Pause whenever you like.</p></div>
          <div className="pg-beat pg-b3"><h2>Watch it <em>grow.</em></h2><p>Goals, streaks, and every s18A receipt in one place.</p></div>
          <div className="pg-stage-drop" aria-hidden>
            <Drop pose="think" className="pg-fade pg-b1" />
            <Drop pose="cheer" className="pg-fade pg-b2" />
            <Drop pose="trophy" className="pg-fade pg-b3" />
          </div>
          <div className="pg-dots" aria-hidden><i /><i /><i /></div>
        </div>
      </section>

      {/* 3. For charities: a panel opens to fill the screen, the dashboard rises into it */}
      <section id="charities" className="pg-open" data-p="pin" aria-label="For charities">
        <div className="pg-open-stick">
          <div className="pg-panel">
            <p className="eyebrow">For charities</p>
            <h2>Every gift, every donor, <em>every receipt.</em></h2>
            <div className="pg-win">
              <div className="bar" aria-hidden><i /><i /><i /></div>
              <Screen name="overview" alt="The charity dashboard's overview, with made-up sample data." />
            </div>
          </div>
        </div>
      </section>

      {/* 4. Three reasons */}
      <section className="pg-reasons" data-p="view">
        <div className="pg-wrap">
          <h2>Three reasons to give.</h2>
          <ul className="pg-cards">
            <li className="pg-card" style={{ "--d": 0.3 } as React.CSSProperties}>
              <span className="obj" aria-hidden>
                <svg viewBox="0 0 120 120"><defs><radialGradient id="rBadge" cx="36%" cy="30%" r="80%"><stop offset="0" style={{ stopColor: "color-mix(in srgb, var(--brand) 55%, #fff)" }} /><stop offset=".55" style={{ stopColor: "var(--brand)" }} /><stop offset="1" style={{ stopColor: "var(--brand-deep)" }} /></radialGradient></defs>
                  <path d="M60 8l12 10 16-3 6 15 15 7-4 16 8 14-12 11-1 16-16 2-9 14-13-8-13 8-9-14-16-2-1-16L-3 70l8-14-4-16 15-7 6-15 16 3z" transform="translate(7 3) scale(.88)" fill="url(#rBadge)" />
                  <path d="M38 62l15 15 30-32" fill="none" stroke="#fff" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </span>
              <h3>Trusted</h3><p>Every charity is checked by a person before it can take a gift.</p>
            </li>
            <li className="pg-card" style={{ "--d": 0.38 } as React.CSSProperties}>
              <span className="obj" aria-hidden>
                <svg viewBox="0 0 120 120"><defs><linearGradient id="rPaper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" /><stop offset="1" style={{ stopColor: "var(--honey-soft)" }} /></linearGradient></defs>
                  <g transform="rotate(-8 60 60)"><path d="M26 10h68v92l-11-8-12 8-11-8-11 8-12-8-11 8z" fill="url(#rPaper)" style={{ filter: "drop-shadow(0 12px 12px rgb(23 73 181 / .3))" }} />
                    <rect x="40" y="26" width="40" height="8" rx="4" style={{ fill: "var(--honey)" }} /><rect x="40" y="44" width="28" height="7" rx="3.5" style={{ fill: "var(--honey)" }} />
                    <circle cx="74" cy="72" r="16" style={{ fill: "var(--sage)" }} /><path d="M66 72l6 6 11-12" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /></g></svg>
              </span>
              <h3>Sorted</h3><p>One s18A receipt a year from each charity that issues them, ready for your tax return.</p>
            </li>
            <li className="pg-card" style={{ "--d": 0.46 } as React.CSSProperties}>
              <span className="obj" aria-hidden>
                <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="44" fill="none" style={{ stroke: "var(--border)" }} strokeWidth="18" />
                  <circle cx="60" cy="60" r="44" fill="none" style={{ stroke: "var(--coral)", filter: "drop-shadow(0 8px 8px rgb(150 60 0 / .35))" }} strokeWidth="18" strokeLinecap="round" strokeDasharray="276.5" strokeDashoffset="95" transform="rotate(-90 60 60)" />
                  <circle cx="60" cy="60" r="22" style={{ fill: "var(--brand)" }} /><path d="M60 48l4 8 9 1-6.5 6 1.7 9L60 68l-8.2 4 1.7-9-6.5-6 9-1z" style={{ fill: "var(--honey)" }} /></svg>
              </span>
              <h3>Rewarding</h3><p>Set a goal for the tax year, watch your ring fill and keep a streak of months you gave.</p>
            </li>
          </ul>
        </div>
      </section>

      {/* 5. The connected diagram */}
      <section className="pg-net" data-p="view">
        <div className="pg-wrap">
          <h2>One place for everything a charity needs.</h2>
          <p className="lead">Gifts, donors, receipts and thank-yous, all connected.</p>
          <div className="pg-map">
            <svg className="lines" viewBox="0 0 1000 600" aria-hidden preserveAspectRatio="none">
              {[["120 120", 0.1], ["880 120", 0.14], ["90 300", 0.18], ["910 300", 0.22], ["150 500", 0.26], ["850 500", 0.3]].map(([xy, d]) => {
                const [x, y] = String(xy).split(" ").map(Number);
                return <path key={xy} className="pg-line-p" pathLength={1} d={`M500 300 C ${(500 + x) / 2} 300, ${(500 + x) / 2} ${y}, ${x} ${y}`} style={{ "--d": d } as React.CSSProperties} />;
              })}
            </svg>
            <div className="pg-hub"><Drop pose="wave" /></div>
            {([
              ["12%", "20%", "Gifts", 0.14, "Paid and recorded"], ["88%", "20%", "Donors", 0.18, "Every one kept"], ["9%", "50%", "s18A receipts", 0.22, "Done with you"],
              ["91%", "50%", "Thank-yous", 0.26, "In your words"], ["15%", "83%", "Monthly donations", 0.3, "Looked after"], ["85%", "83%", "Your team", 0.34, "The right access"],
            ] as [string, string, string, number, string][]).map(([l, t, label, d, note]) => (
              <span key={label} className="pg-node" style={{ left: l, top: t, "--d": d } as React.CSSProperties}>{label}<br /><b style={{ fontWeight: 600, fontSize: ".85em" }}>{note}</b></span>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Facts */}
      <section className="pg-facts" data-p="view">
        <div className="pg-wrap">
          <ul>
            {([
              ["1", "s18A receipt a year from each charity that issues them, checked by the charity before it goes out.", 0.2],
              ["0", "rand of a charity's gift held by Givezy. Your gift is paid to the charity, not to us.", 0.28],
              ["100%", "of charities are looked at by a person: registration documents and bank details are checked first.", 0.36],
            ] as [string, string, number][]).map(([big, text, d]) => (
              <li key={big} style={{ "--d": d } as React.CSSProperties}><span className="big">{big}</span><p>{text}</p></li>
            ))}
          </ul>
        </div>
      </section>

      {/* 7. Close */}
      <section className="pg-close" data-p="view">
        <div className="pg-wrap">
          <h2>What you give can go <em>further.</em></h2>
          <div className="btns">
            <Link href="/charities" className="pg-btn pg-orange">Find a charity</Link>
            <Link href="/apply" className="pg-btn pg-line">Apply to list your charity</Link>
          </div>
          <nav className="links" aria-label="More">
            <Link href="/for-donors">For donors</Link>
            <Link href="/for-charities">For charities</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            {email ? <a href={`mailto:${email}`}>{email}</a> : null}
          </nav>
        </div>
        <div className="pg-mark" aria-hidden>GIVEZY</div>
      </section>
    </div>
  );
}

