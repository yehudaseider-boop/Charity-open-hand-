import Link from "next/link";
import { SUGGESTED_CAUSES, causeSlug } from "@/lib/charity/causes";

/**
 * Pick a cause: one cause object per cause (Givezy characters, approved by Yehuda 06/12/2026, docs/givezy-characters.md):
 * a soft clay object with a small heart, no face, in Givezy's colours only, on a pale lilac or peach card. Under each,
 * a pill in the same card colour with the cause's name and a friendly line in slate. These replace the multi-coloured
 * cause hearts of earlier the same day. The pictures are ours (made for Givezy), in public/causes at over three times
 * their size on screen.
 */

/** The card colour the picture sits on, so its pill matches: pale lilac or peach (both in globals.css). */
export type CauseCard = "lilac" | "peach";
type Art = { line: string; card: CauseCard };

export const CAUSE_ART: Record<string, Art> = {
  "food-and-welfare": { line: "Meals and care", card: "lilac" },
  "children-and-youth": { line: "Kids and teens", card: "peach" },
  education: { line: "Learning and opportunity", card: "peach" },
  health: { line: "Care and well-being", card: "lilac" },
  animals: { line: "Rescue and care", card: "lilac" },
  "faith-communities": { line: "People and belonging", card: "peach" },
  "elderly-care": { line: "Care and dignity", card: "lilac" },
  disability: { line: "Access and inclusion", card: "peach" },
  "housing-and-shelter": { line: "A safe place to stay", card: "lilac" },
  environment: { line: "People and planet", card: "peach" },
  "disaster-relief": { line: "Help in a crisis", card: "lilac" },
  "arts-and-culture": { line: "Creativity and heritage", card: "peach" },
};

const PILL: Record<CauseCard, string> = { lilac: "bg-honey-soft", peach: "bg-peach" };

/** The picture's address for a cause, or null when it has no picture (a cause added later in Admin, Causes). */
export function causeHeartSrc(slug: string): string | null {
  return CAUSE_ART[slug] ? `/causes/${slug}.webp` : null;
}

/** "Pick a cause": a cause object for each cause, each one a link to that cause's charities. */
export function CauseHearts({ hrefFor, causes = SUGGESTED_CAUSES.map((n) => ({ name: n as string, slug: causeSlug(n) })) }: { hrefFor: (slug: string) => string; causes?: { name: string; slug: string }[] }) {
  const shown = causes.filter((c) => CAUSE_ART[c.slug]);
  if (!shown.length) return null;
  return (
    <section aria-labelledby="pick-a-cause" className="mx-auto max-w-[75rem] px-4 pt-10 sm:px-6 sm:pt-14">
      <h2 id="pick-a-cause" className="font-display text-[clamp(1.75rem,3.5vw,2.5rem)] font-extrabold! leading-tight tracking-[-0.02em] text-indigo!">
        Pick a <span className="text-brand">cause</span>
      </h2>
      <p className="mt-1 text-[16px] text-muted">Tap one to see the charities working on it.</p>
      <ul className="no-scrollbar -mx-4 mt-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:snap-none sm:grid-cols-3 sm:overflow-visible sm:px-0 md:grid-cols-4 lg:grid-cols-6">
        {shown.map((c) => {
          const a = CAUSE_ART[c.slug];
          return (
            <li key={c.slug} className="w-[10.5rem] shrink-0 snap-start sm:w-auto">
              <Link href={hrefFor(c.slug)} className="group flex h-full flex-col items-center gap-2 rounded-[1.5rem] outline-offset-4 focus-visible:outline-3 focus-visible:outline-coral">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/causes/${c.slug}.webp`}
                  alt=""
                  width={180}
                  height={180}
                  loading="lazy"
                  className="aspect-square w-full max-w-[11.25rem] select-none transition-transform duration-300 group-hover:-translate-y-1 group-hover:scale-[1.04] motion-reduce:transition-none"
                />
                <span className={`flex w-full flex-1 flex-col items-center rounded-[1.25rem] px-3 py-2.5 text-center leading-tight transition-shadow group-hover:shadow-[0_10px_24px_rgba(14,27,61,0.12)] ${PILL[a.card]}`}>
                  <span className="font-display text-[16px] font-bold text-indigo" dir="auto">{c.name}</span>
                  <span className="mt-0.5 text-[13px] text-muted">{a.line}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
