/**
 * A Givezy character (docs/givezy-characters.md, approved by Yehuda 06/12/2026): a plush heart for the warm giving
 * moments, or the logo's petals when Givezy is talking (welcome, help, empty, errors). Decoration only, hidden from
 * screen readers. Each picture sits whole on its own pale lilac or peach card, saved at three times its size on screen
 * in public/characters. It floats gently; the motion stops for people who ask for reduced motion.
 */
export type CharacterName =
  | "heart-first-gift"
  | "heart-gift-confirmed"
  | "heart-goal"
  | "heart-monthly"
  | "heart-receipt"
  | "heart-thank-you"
  | "petal-empty"
  | "petal-error"
  | "petal-givy"
  | "petal-help"
  | "petal-loading"
  | "petal-offline"
  | "petal-questions"
  | "petal-search"
  | "petal-welcome";

export const CHARACTER_NAMES: CharacterName[] = [
  "heart-first-gift",
  "heart-gift-confirmed",
  "heart-goal",
  "heart-monthly",
  "heart-receipt",
  "heart-thank-you",
  "petal-empty",
  "petal-error",
  "petal-givy",
  "petal-help",
  "petal-loading",
  "petal-offline",
  "petal-questions",
  "petal-search",
  "petal-welcome",
];

export const characterSrc = (name: CharacterName) => `/characters/${name}.webp`;

export function Character({ name, className = "", float = true }: { name: CharacterName; className?: string; float?: boolean }) {
  return (
    <div aria-hidden className={`pointer-events-none ${/\babsolute\b/.test(className) ? "" : "relative"} ${className}`} data-character={name}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={characterSrc(name)} alt="" width={300} height={300} loading="lazy" className={`aspect-square w-full select-none ${float ? "bob-slow" : ""}`} />
    </div>
  );
}
