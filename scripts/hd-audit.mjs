// Ultra HD check (Yehuda, 19/11/2026 and 09/12/2026: "We don't deal with non-Ultra HD"). Opens each page at phone (3x),
// tablet (2x) and laptop (2x) and checks that every picture the browser loaded has at least as many pixels as it fills
// on screen (SVGs skipped). Run: node scripts/hd-audit.mjs  (HD_BASE=http://localhost:3000 for a local site).
import { createRequire } from 'node:module';
// Playwright is installed with the browser on the machine, not in this project.
const load = createRequire(import.meta.url);
const { chromium } = load('playwright');
const BASE = process.env.HD_BASE || 'https://test.givezy.co.za';
const PAGES = ['/', '/for-donors', '/for-charities', '/browse-charities', '/faq', '/c/demo-charity', '/c/demo-charity/donate', '/login', '/apply', '/news', '/privacy', '/coming-soon', '/holding', '/demo/dashboard'];
const VIEWS = [{ name: 'phone', w: 375, h: 812, d: 3 }, { name: 'tablet', w: 768, h: 1024, d: 2 }, { name: 'laptop', w: 1440, h: 900, d: 2 }];
(async () => {
  const b = await chromium.launch(); const rows = [];
  for (const v of VIEWS) {
    const ctx = await b.newContext({ viewport: { width: v.w, height: v.h }, deviceScaleFactor: v.d });
    const p = await ctx.newPage();
    for (const path of PAGES) {
      try {
        const r = await p.goto(BASE + path, { waitUntil: 'networkidle', timeout: 45000 });
        // scroll through so lazy pictures load
        await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } window.scrollTo(0, 0); });
        await p.waitForTimeout(800);
        const found = await p.evaluate(async (dpr) => {
          const out = [];
          const real = src => new Promise(res => { const i = new Image(); i.onload = () => res([i.naturalWidth, i.naturalHeight]); i.onerror = () => res([0, 0]); i.src = src; });
          for (const img of document.images) {
            const rc = img.getBoundingClientRect(); if (rc.width < 8 || !img.naturalWidth) continue;
            const src = img.currentSrc || img.src; if (/\.svg(\?|$)|image\/svg|data:image\/svg/.test(src)) continue;
            // object-fit: cover crops, so compare against the larger scale needed
            const [nw, nh] = await real(src); if (!nw) continue;
            const need = Math.max(rc.width * dpr, (rc.height * dpr) * nw / nh);
            out.push({ kind: 'img', src, nat: nw + 'x' + nh, shown: Math.round(rc.width) + 'x' + Math.round(rc.height), ratio: +(nw / need).toFixed(2), alt: img.alt.slice(0, 40) });
          }
          return out;
        }, v.d);
        rows.push(...found.map(f => ({ view: v.name, page: path, status: r && r.status(), ...f })));
      } catch (e) { rows.push({ view: v.name, page: path, error: String(e).slice(0, 120) }); }
    }
    await ctx.close();
  }
  await b.close();
  const short = rows.filter(r => r.ratio !== undefined && r.ratio < 0.98);
  console.log(`Checked ${rows.filter(r => r.ratio !== undefined).length} pictures; ${short.length} below Ultra HD; ${rows.filter(r => r.error).length} pages failed.`);
  for (const r of [...short, ...rows.filter(r => r.error)]) console.log(JSON.stringify(r));
  process.exitCode = short.length ? 1 : 0;
})();
