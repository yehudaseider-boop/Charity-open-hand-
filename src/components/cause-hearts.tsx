import Link from "next/link";
import { SUGGESTED_CAUSES, causeSlug } from "@/lib/charity/causes";

/**
 * The cause hearts (06/12/2026, Yehuda: "I love that it's a mascot. Different colors. People relate to mascots"):
 * one plush heart character per cause, each in its own colour with its own prop, from his reference picture.
 * Under each, a soft pill in the heart's colour with a small icon, the cause's name and a friendly line ("the whole
 * thing needs to be friendly, and complete"). The pictures are ours (made for Givezy), in public/causes at three times
 * their size on screen. The hearts' own colours are on purpose; the rest of the page keeps Givezy's colours.
 */

type Art = { line: string; tint: string; accent: string; icon: React.ReactNode };

const icon = (paths: React.ReactNode) => (
  <svg viewBox="0 0 24 24" aria-hidden className="h-[22px] w-[22px] shrink-0" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    {paths}
  </svg>
);

/** Icons from Lucide (lucide.dev, ISC licence), drawn in each heart's colour. */
export const CAUSE_ART: Record<string, Art> = {
  "food-and-welfare": {
    line: "Meals and care",
    tint: "#FFEBDC",
    accent: "#E8701E",
    icon: icon(<><path d="M12 21a9 9 0 0 0 9-9H3a9 9 0 0 0 9 9Z" /><path d="M7 21h10" /><path d="M11 3c.3.1.8.5.7 1.4-.1.8-.9 1.2-1 2-.1.8.3 1.2.7 1.6" /><path d="M15.5 3c.3.1.8.5.7 1.4-.1.8-.9 1.2-1 2-.1.8.3 1.2.7 1.6" /></>),
  },
  "children-and-youth": {
    line: "Kids and teens",
    tint: "#FFE4EF",
    accent: "#E0518C",
    icon: icon(<><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><path d="M9 9h.01" /><path d="M15 9h.01" /></>),
  },
  education: {
    line: "Learning and opportunity",
    tint: "#FFF5D1",
    accent: "#C99400",
    icon: icon(<><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" /></>),
  },
  health: {
    line: "Care and well-being",
    tint: "#E1F0FF",
    accent: "#2B86D9",
    icon: icon(<><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M12 8v8" /><path d="M8 12h8" /></>),
  },
  animals: {
    line: "Rescue and care",
    tint: "#F5E8DA",
    accent: "#A86A32",
    icon: icon(<><circle cx="11" cy="4" r="2" /><circle cx="18" cy="8" r="2" /><circle cx="20" cy="16" r="2" /><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.05Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" /></>),
  },
  "faith-communities": {
    line: "People and belonging",
    tint: "#EFE6FF",
    accent: "#7A4CE0",
    icon: icon(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  },
  "elderly-care": {
    line: "Care and dignity",
    tint: "#ECE8F6",
    accent: "#7F6CCB",
    icon: icon(<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />),
  },
  disability: {
    line: "Access and inclusion",
    tint: "#DDF4F1",
    accent: "#16958A",
    icon: icon(<><circle cx="16" cy="4" r="1" /><path d="m18 19 1-7-6 1" /><path d="m5 8 3-3 5.5 3-2.36 3.5" /><path d="M4.24 14.5a5 5 0 0 0 6.88 6" /><path d="M13.76 17.5a5 5 0 0 0-6.88-6" /></>),
  },
  "housing-and-shelter": {
    line: "A safe place to stay",
    tint: "#E3EAFB",
    accent: "#1749B5",
    icon: icon(<><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M9 22V12h6v10" /></>),
  },
  environment: {
    line: "People and planet",
    tint: "#E2F5E3",
    accent: "#2E9440",
    icon: icon(<><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" /><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" /></>),
  },
  "disaster-relief": {
    line: "Help in a crisis",
    tint: "#FFE3E0",
    accent: "#DA3B2C",
    icon: icon(<><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="4" /><path d="m4.93 4.93 4.24 4.24" /><path d="m14.83 9.17 4.24-4.24" /><path d="m14.83 14.83 4.24 4.24" /><path d="m9.17 14.83-4.24 4.24" /></>),
  },
  "arts-and-culture": {
    line: "Creativity and heritage",
    tint: "#FBE3F5",
    accent: "#B9369E",
    icon: icon(<><circle cx="13.5" cy="6.5" r=".5" fill="currentColor" /><circle cx="17.5" cy="10.5" r=".5" fill="currentColor" /><circle cx="8.5" cy="7.5" r=".5" fill="currentColor" /><circle cx="6.5" cy="12.5" r=".5" fill="currentColor" /><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2z" /></>),
  },
};

/** The picture's address for a cause, or null when it has no heart (a cause added later in Admin, Causes). */
export function causeHeartSrc(slug: string): string | null {
  return CAUSE_ART[slug] ? `/causes/${slug}.webp` : null;
}

/** "Pick a cause": a heart for each cause, each one a link to that cause's charities. */
export function CauseHearts({ hrefFor, causes = SUGGESTED_CAUSES.map((n) => ({ name: n as string, slug: causeSlug(n) })) }: { hrefFor: (slug: string) => string; causes?: { name: string; slug: string }[] }) {
  const shown = causes.filter((c) => CAUSE_ART[c.slug]);
  if (!shown.length) return null;
  return (
    <section aria-labelledby="pick-a-cause" className="mx-auto max-w-[75rem] px-4 pt-10 sm:px-6 sm:pt-14">
      <h2 id="pick-a-cause" className="font-display text-[clamp(1.75rem,3.5vw,2.5rem)] font-extrabold! leading-tight tracking-[-0.02em] text-indigo!">
        Pick a <span className="text-brand">cause</span>
      </h2>
      <p className="mt-1 text-[16px] text-muted">Every heart opens the charities working on it.</p>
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
                <span
                  className="flex w-full flex-1 items-center gap-2.5 rounded-[1.25rem] px-3 py-2.5 shadow-[0_6px_16px_rgba(14,27,61,0.06)] transition-shadow group-hover:shadow-[0_10px_24px_rgba(14,27,61,0.12)]"
                  style={{ backgroundColor: a.tint, color: a.accent }}
                >
                  {a.icon}
                  <span className="flex min-w-0 flex-col leading-tight">
                    <span className="font-display text-[16px] font-bold text-indigo">{c.name}</span>
                    <span className="text-[13px] text-muted">{a.line}</span>
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
