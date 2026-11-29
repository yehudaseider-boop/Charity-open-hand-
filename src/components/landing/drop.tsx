/**
 * The Givezy drop, drawn as SVG so it is sharp at any size (Yehuda, 23/11/2026: "it must be UHD"). Four poses:
 * "wave", "cheer", "think", "trophy". Every colour comes from the site's colour variables (globals.css), shaded with
 * color-mix, so the drop follows the brand if it ever changes. Place <DropDefs /> once on a page, then use <Drop />.
 * The blink and the wave are CSS (.gz-eyes, .gz-wave in globals.css) and stand still for reduced motion.
 */

export type DropPose = "wave" | "cheer" | "think" | "trophy";

const mix = (a: string, pct: number, b: string) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
const BLUE = "var(--brand)";
const ORANGE = "var(--coral)";
const INK = "var(--navy)";
const WHITE = "#fff";
const GOLD = mix(ORANGE, 62, "#ffd36b");
const TONGUE = mix(ORANGE, 40, "#ff5f86");

const stop = (offset: number, color: string, opacity = 1) => `<stop offset="${offset}" style="stop-color:${color};stop-opacity:${opacity}"/>`;

const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
  <radialGradient id="gzBody" cx="36%" cy="40%" r="72%">${stop(0, mix(BLUE, 70, "#8aa8ff"))}${stop(0.42, mix(BLUE, 88, "#3d6cff"))}${stop(0.78, BLUE)}${stop(1, mix(BLUE, 62, "#000"))}</radialGradient>
  <radialGradient id="gzLimb" cx="38%" cy="32%" r="80%">${stop(0, mix(BLUE, 72, "#8aa8ff"))}${stop(0.6, mix(BLUE, 92, "#2b5cf0"))}${stop(1, mix(BLUE, 68, "#000"))}</radialGradient>
  <linearGradient id="gzShade" x1="0" y1="0" x2="0" y2="1">${stop(0.55, mix(BLUE, 40, "#000"), 0)}${stop(1, mix(BLUE, 40, "#000"), 0.45)}</linearGradient>
  <radialGradient id="gzShine" cx="50%" cy="50%" r="50%">${stop(0, WHITE, 0.75)}${stop(1, WHITE, 0)}</radialGradient>
  <radialGradient id="gzPetal" cx="40%" cy="30%" r="80%">${stop(0, mix(ORANGE, 55, "#fff"))}${stop(0.45, ORANGE)}${stop(1, mix(ORANGE, 78, "#7a2e00"))}</radialGradient>
  <radialGradient id="gzCheek" cx="50%" cy="50%" r="50%">${stop(0, mix(ORANGE, 85, "#fff"))}${stop(0.8, ORANGE, 0.95)}${stop(1, ORANGE, 0)}</radialGradient>
  <radialGradient id="gzGold" cx="38%" cy="30%" r="80%">${stop(0, mix(GOLD, 50, "#fff"))}${stop(0.5, GOLD)}${stop(1, mix(ORANGE, 80, "#7a2e00"))}</radialGradient>
  <radialGradient id="gzFloor" cx="50%" cy="50%" r="50%">${stop(0, "var(--honey)", 0.55)}${stop(1, "var(--honey)", 0)}</radialGradient>
  <clipPath id="gzMouthClip"><path d="M170 292 Q200 297 230 292 Q228 340 200 342 Q172 340 170 292Z"/></clipPath>
</defs></svg>`;

const BODY = "M200 68 C230 124 346 186 346 300 A146 146 0 0 1 54 300 C54 186 170 124 200 68Z";
const petal = (rot: number, s: number) =>
  `<g transform="translate(200 78) rotate(${rot}) scale(${s})"><path d="M0 4 C-15 -14 -25 -38 -21 -56 A21 21 0 0 1 21 -56 C25 -38 15 -14 0 4Z" fill="url(#gzPetal)"/><ellipse cx="-8" cy="-54" rx="6" ry="10" fill="#fff" opacity=".55" transform="rotate(-18 -8 -54)"/></g>`;
const limb = (cx: number, cy: number, rx: number, ry: number, rot: number, cls = "") =>
  `<g class="${cls}" transform="rotate(${rot} ${cx} ${cy})"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#gzLimb)"/><ellipse cx="${cx - rx * 0.3}" cy="${cy - ry * 0.45}" rx="${rx * 0.35}" ry="${ry * 0.25}" fill="#fff" opacity=".28"/></g>`;
const eye = (cx: number, cy: number, look: [number, number] = [3, 5]) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="32" ry="36" fill="#fff"/><ellipse cx="${cx}" cy="${cy + 2}" rx="32" ry="34" fill="none" style="stroke:${mix(BLUE, 22, "#fff")}" stroke-width="2" opacity=".6"/>` +
  `<circle cx="${cx + look[0]}" cy="${cy + look[1]}" r="18.5" style="fill:${INK}"/><circle cx="${cx + look[0] - 6}" cy="${cy + look[1] - 7}" r="6" fill="#fff"/><circle cx="${cx + look[0] + 6}" cy="${cy + look[1] + 6}" r="2.4" fill="#fff" opacity=".8"/>`;
const happyEye = (cx: number, cy: number) =>
  `<path d="M${cx - 27} ${cy + 8} Q${cx} ${cy - 30} ${cx + 27} ${cy + 8} Q${cx} ${cy - 10} ${cx - 27} ${cy + 8}Z" fill="#fff"/><path d="M${cx - 24} ${cy + 4} Q${cx} ${cy - 24} ${cx + 24} ${cy + 4}" fill="none" style="stroke:${INK}" stroke-width="7" stroke-linecap="round"/>`;
const cheeks = `<ellipse cx="110" cy="306" rx="21" ry="15" fill="url(#gzCheek)"/><ellipse cx="290" cy="306" rx="21" ry="15" fill="url(#gzCheek)"/>`;
const openMouth = `<path d="M170 292 Q200 297 230 292 Q228 340 200 342 Q172 340 170 292Z" style="fill:${INK}"/><g clip-path="url(#gzMouthClip)"><ellipse cx="200" cy="336" rx="20" ry="13" style="fill:${TONGUE}"/></g>`;
const smile = `<path d="M180 300 Q200 318 220 300" fill="none" style="stroke:${INK}" stroke-width="6.5" stroke-linecap="round"/>`;
const frown = `<path d="M184 314 Q200 302 216 314" fill="none" style="stroke:${INK}" stroke-width="6" stroke-linecap="round"/>`;
const burst = (x: number, y: number, flip = 1) =>
  `<g style="stroke:${GOLD}" stroke-width="9" stroke-linecap="round" fill="none"><path d="M${x} ${y} l${-14 * flip} -26"/><path d="M${x + 18 * flip} ${y + 6} l${4 * flip} -30"/><path d="M${x - 12 * flip} ${y + 26} l${-28 * flip} -8"/></g>`;
const waves = `<g style="stroke:${GOLD}" stroke-width="8" stroke-linecap="round" fill="none"><path d="M352 150 q20 18 14 46"/><path d="M372 132 q30 26 20 70"/></g>`;
const sparkle = (x: number, y: number, s: number) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -20C2 -6 6 -2 20 0 6 2 2 6 0 20-2 6-6 2-20 0-6-2-2-6 0-20Z" style="fill:${GOLD}"/>`;
const trophy = `<g transform="translate(330 120)">
  <path d="M-30 -18 Q-52 -18 -50 4 Q-48 24 -22 26" fill="none" stroke="url(#gzGold)" stroke-width="9" stroke-linecap="round"/>
  <path d="M30 -18 Q52 -18 50 4 Q48 24 22 26" fill="none" stroke="url(#gzGold)" stroke-width="9" stroke-linecap="round"/>
  <path d="M-34 -26 H34 Q34 30 0 40 Q-34 30 -34 -26Z" fill="url(#gzGold)"/>
  <rect x="-8" y="38" width="16" height="18" style="fill:${mix(ORANGE, 85, "#7a2e00")}"/><rect x="-24" y="54" width="48" height="14" rx="5" style="fill:${mix(ORANGE, 62, "#5a1f00")}"/>
  <path transform="translate(0 4) scale(.9)" d="M0 -16 4.7 -6.5 15.2 -4.9 7.6 2.5 9.4 13 0 8 -9.4 13 -7.6 2.5 -15.2 -4.9 -4.7 -6.5Z" style="fill:${mix(GOLD, 55, "#fff2a8")}"/>
  <ellipse cx="-16" cy="-14" rx="6" ry="12" fill="#fff" opacity=".5"/></g>`;

function art(pose: DropPose): string {
  let back = "", front = "", face = "", extra = "";
  const downL = limb(66, 338, 24, 40, 22);
  const eyes = (inner: string) => `<g class="gz-eyes">${inner}</g>`;
  if (pose === "wave") {
    back = downL;
    front = limb(348, 214, 25, 44, 28, "gz-wave");
    face = eyes(eye(150, 252) + eye(250, 252)) + cheeks + smile;
    extra = waves;
  } else if (pose === "cheer") {
    front = limb(52, 214, 25, 44, -30) + limb(348, 214, 25, 44, 30);
    face = eyes(eye(150, 250, [2, 3]) + eye(250, 250, [-2, 3])) + cheeks + openMouth;
    extra = burst(48, 150, 1) + burst(352, 150, -1);
  } else if (pose === "think") {
    back = downL;
    front = limb(334, 338, 24, 40, -22) + `<g transform="rotate(-20 214 352)"><ellipse cx="214" cy="352" rx="30" ry="23" fill="url(#gzLimb)"/><ellipse cx="204" cy="338" rx="9" ry="5" fill="#fff" opacity=".3"/></g>`;
    face = eyes(eye(150, 252, [6, -9]) + eye(250, 252, [6, -9])) + cheeks + frown + `<path d="M120 204 Q146 190 172 206" fill="none" style="stroke:${INK}" stroke-width="6" stroke-linecap="round"/>`;
    extra = sparkle(330, 120, 1.4) + sparkle(362, 168, 0.8);
  } else {
    back = downL;
    front = limb(344, 200, 25, 44, 18);
    face = eyes(happyEye(150, 254) + happyEye(250, 254)) + cheeks + openMouth;
    extra = trophy;
  }
  return `<svg class="gz-drop" viewBox="0 0 400 486" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  <ellipse cx="200" cy="470" rx="136" ry="15" fill="url(#gzFloor)"/>
  ${back}
  <ellipse cx="158" cy="448" rx="35" ry="23" fill="url(#gzLimb)"/><ellipse cx="242" cy="448" rx="35" ry="23" fill="url(#gzLimb)"/>
  ${petal(-72, 1.18)}${petal(72, 1.18)}${petal(0, 1.05)}
  <path d="${BODY}" fill="url(#gzBody)"/><path d="${BODY}" fill="url(#gzShade)"/>
  <ellipse cx="128" cy="200" rx="36" ry="62" fill="url(#gzShine)" transform="rotate(28 128 200)"/>
  <ellipse cx="176" cy="132" rx="9" ry="20" fill="#fff" opacity=".55" transform="rotate(30 176 132)"/>
  ${face}${front}${extra}
</svg>`;
}

/** Shared gradients: render once per page. */
export function DropDefs() {
  return <span aria-hidden dangerouslySetInnerHTML={{ __html: DEFS }} />;
}

/** One pose of the drop, as wide as its container. Decorative: give the surrounding text the meaning. */
export function Drop({ pose, className = "" }: { pose: DropPose; className?: string }) {
  return <span aria-hidden className={`gz-art block ${className}`} dangerouslySetInnerHTML={{ __html: art(pose) }} />;
}
