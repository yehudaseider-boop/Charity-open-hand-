import Link from "next/link";
import { CauseHearts, causeHeartSrc } from "@/components/cause-hearts";
import { causeSlug } from "@/lib/charity/causes";
import { BilingualName } from "@/components/bilingual-name";
import { CharityBadges } from "@/components/charity-badges";
import { CharitySearch } from "@/components/charity-search";
import { Bubbles } from "@/components/marketing";
import { Splash } from "@/components/splash";
import { NothingFoundPetal } from "@/components/petal-moments/nothing-found";
import { causeHref, coverTone, emptyState, requestHref, resultsLine } from "@/lib/charity/browse";
import { canForgive, matchesCauseName, matchesCauseNameForgiving, matchesSearchForgiving, nearCausesLine, nearNamesLine, searchWords } from "@/lib/charity/search-text";
import { charityRequestsOpen } from "@/config/app-links";
import { initials } from "@/lib/charity/initials";
import { loadCategories } from "@/lib/charity/queries";
import { CharityImage } from "@/components/charity-image";
import { SLOTS } from "@/lib/charity/picture-slots";
import { weekStart } from "@/lib/charity/thank-you";
import { createPublicClient } from "@/lib/supabase/public";
import { readPublicCharities } from "@/lib/charity/public-list";
import { loadEveryPublicCharity } from "@/lib/charity/public-list-cache";

/** What was typed, as typed (spaces tidied, at most 60 characters): kept in the search box and shown in the results line. */
export function typedQuery(q: unknown): string {
  return typeof q === "string" ? q.replace(/\s+/g, " ").trim().slice(0, 60) : "";
}

/**
 * What is searched for: letters, digits, spaces and apostrophes only. Anything else (%, _, quotes, commas, brackets)
 * would mean something to the database filter, so it is never sent. A search of only such signs ("%%%") searches
 * for nothing and finds nothing; it never turns into the whole list.
 */
export function cleanQuery(q: unknown): string {
  return typeof q === "string" ? q.replace(/[^\p{L}\p{N}\s']/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) : "";
}

/**
 * The pattern searched for: the words, in lower case without accents, with "anything" between them, so a name written
 * with a hyphen, an "&" or other signs between its words is still found ("Save a Life" finds "Save-a-Life", "Boys
 * Girls" finds "Boys & Girls"), and an accent typed or left out doesn't matter ("Cafe" finds "Café", 21/11/2026). It is
 * matched against charities.search_text, which the database folds the same way. Only what cleanQuery kept goes in.
 */
export function searchPattern(search: string): string {
  return `%${searchWords(search).join("%")}%`;
}

type Row = {
  id: string;
  slug: string;
  name_en: string;
  description_en: string | null;
  logo_path: string | null;
  cover_path: string | null;
  suburb: string | null;
  city: string | null;
  is_verified: boolean;
  is_s18a: boolean;
  mandate_signed_at: string | null;
  charity_categories: { category_id: string }[];
};

/**
 * The charities list for a search and cause ("" and "" is the plain list). Public data only, read as an anonymous
 * visitor, so the plain list can be built ahead and served from cache (app/browse-charities) while a search is
 * built per visit (app/charities/page.tsx). The look follows the landing page (11/11/2026): a big headline over
 * soft lilac and peach splashes, the cause of the week as a blue colour block, and photo-led charity cards.
 */
export async function CharitiesView({ q, categorySlug, builtAhead = false }: { q: string; categorySlug: string; builtAhead?: boolean }) {
  const supabase = createPublicClient();
  const categories = await loadCategories();
  const category = categories.find((c) => c.slug === categorySlug);
  // Typed signs only ("%%%") leave no words: nothing is searched for, and nothing is found.
  const search = searchWords(cleanQuery(q)).length ? cleanQuery(q) : "";

  // Row-level security only returns approved charities to the public. Read in pages of 1 000 (the database's most
  // at a time), so a long list is never cut short (review 23/11/2026).
  // Typed something, but nothing in it can be searched for: nothing matches (and there's no need to ask).
  let charities: Row[] = q && !search
    ? []
    : await readPublicCharities<Row>(supabase, {
        pattern: search ? searchPattern(search) : null,
        categoryId: category?.id ?? null,
        // Causes whose name the typed words begin, in order ("food", "welfare", "food welfare"; never "men" for
        // "Women"): their charities match too.
        causeIds: search ? categories.filter((c) => matchesCauseName(search, c.name_en)).map((c) => c.id) : [],
        // One shared copy of the list for every page built per visit (security check of 08/12/2026): see
        // public-list-cache.ts. Not for the page built ahead every 5 minutes (app/browse-charities): a 1-minute copy
        // inside it would make it rebuild every minute. Every per-visit page uses it, including ones that end up as the
        // plain list ("?q=" or a cause that doesn't exist), so no address reads the whole list uncached (review 08/12/2026).
        every: builtAhead ? undefined : loadEveryPublicCharity<Row>,
      });
  // Nothing found as typed: the causes one typing slip away ("good" lists "Food and welfare", 01/12/2026, Yehuda: "add
  // typo forgiving everywhere"), said plainly above the list. Only then: forgiving every search would let "south" (a
  // place) list "Children and youth". The app does the same (searchCharitiesForgiving).
  // First, though, charity names and areas one typing slip away ("Nortcliff" finds "Northcliff Meals Fund", 02/12/2026):
  // a donor who typed a name meant that charity. This uses the same shared copy of the list as every search (kept a
  // minute, public-list-cache.ts), so it never reads the database again; the app does the same over its own list.
  let near: string[] = [];
  let nearNames = false;
  // With no typed word long enough to forgive (FORGIVE_FROM_LETTERS), forgiving can't find anything new: the list isn't read.
  if (search && charities.length === 0 && canForgive(search)) {
    const every = await readPublicCharities<Row>(supabase, { pattern: null, categoryId: category?.id ?? null, every: loadEveryPublicCharity<Row> });
    const closeNames = every.filter((r) => matchesSearchForgiving(search, [r.name_en, r.suburb, r.city]));
    if (closeNames.length) {
      charities = closeNames;
      nearNames = true;
    } else {
      const close = categories.filter((c) => matchesCauseNameForgiving(search, c.name_en)).map((c) => c.id);
      charities = every.filter((r) => r.charity_categories.some((cc) => close.includes(cc.category_id)));
      near = categories.filter((c) => close.includes(c.id) && charities.some((r) => r.charity_categories.some((cc) => cc.category_id === c.id))).map((c) => c.name_en);
    }
  }

  // The cause of the week (picked in Admin, the same one the app shows), on the plain list only. It is a bonus: if it
  // can't be read, the list shows without it. Only an approved charity can be it, as it must be in this list.
  let featured: Row | null = null;
  if (!q && !category && charities.length > 0) {
    const { data: pick } = await supabase.from("featured_charities").select("charity_id").eq("week_start", weekStart(new Date())).maybeSingle();
    featured = charities.find((c) => c.id === pick?.charity_id) ?? null;
  }

  const nameOf = new Map(categories.map((c) => [c.id, c.name_en]));
  const causesOf = (c: Row) => c.charity_categories.map((cc) => nameOf.get(cc.category_id)).filter((n): n is string => Boolean(n));
  // On blue: the chosen cause is white with blue words, the others outlined in white.
  const chipOnBlue = (active: boolean) =>
    `inline-flex min-h-11 shrink-0 items-center rounded-full border-2 px-4 text-[15px] font-semibold transition-[transform,color,background-color,border-color] duration-150 active:scale-[0.97] motion-reduce:transition-none ${
      active ? "border-white bg-white text-brand" : "border-white/35 text-white hover:border-white"
    }`;
  const requestsOpen = charityRequestsOpen();
  const empty = charities.length === 0 ? emptyState(q, category ? { slug: category.slug, name: category.name_en } : null, { requestsOpen }) : null;
  // A typed search that found nothing, with "Ask us to add it" as its last button: the petal shrugs, then points at it
  // (petal moments, 07/12/2026). Any other empty list keeps the lilac drop.
  const pointAtRequest = Boolean(empty && q && requestsOpen && empty.actions.at(-1)?.href === requestHref(q));

  return (
    // full-bleed: this page runs edge to edge, with its own 1 200 px column (see globals.css).
    <div className="full-bleed overflow-x-clip">
      {/* The blue opening (27/11/2026, Yehuda approved the preview), as the home and For charities pages: white
          headline with the second colour on one word, the search's orange button, and the causes on one row that scrolls sideways at every width. */}
      <section className="relative isolate overflow-hidden bg-brand text-white">
        <span aria-hidden className="pointer-events-none absolute -right-24 -top-24 -z-10 h-80 w-80 rounded-full border-[48px] border-honey/20" />
        <span aria-hidden className="pointer-events-none absolute -bottom-10 right-[18%] -z-10 h-20 w-20 rounded-full bg-coral max-md:hidden" />
        <div className="mx-auto flex max-w-[75rem] flex-col gap-6 px-4 pb-10 pt-10 sm:px-6 sm:pb-14 sm:pt-14">
          <h1 className="font-display text-[clamp(2.75rem,8vw,5.25rem)] font-extrabold! leading-[0.95] tracking-[-0.04em]! text-balance text-white!">
            Find a <span className="text-honey">charity</span>
          </h1>
          <p className="max-w-[36rem] text-[clamp(1.0625rem,1.8vw,1.25rem)] leading-relaxed text-white/85">
            Registered South African charities, checked by us before they can take a gift.
          </p>
          <CharitySearch initial={q} category={category?.slug ?? ""} onBlue />
          {categories.length > 0 ? (
            <nav aria-label="Causes" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [mask-image:linear-gradient(to_right,black_88%,transparent)] sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:[mask-image:none]">
              <Link href={causeHref(null, q)} className={chipOnBlue(!category)} aria-current={!category ? "page" : undefined}>All</Link>
              {categories.map((c) => (
                <Link key={c.id} href={causeHref(c.slug, q)} className={chipOnBlue(c.id === category?.id)} aria-current={c.id === category?.id ? "page" : undefined}>
                  {c.name_en}
                </Link>
              ))}
            </nav>
          ) : null}
        </div>
      </section>

      {/* Pick a cause (06/12/2026): before a search or a cause is chosen, a cause object for each cause leads in. */}
      {!q && !category ? (
        <CauseHearts
          hrefFor={(slug) => causeHref(slug, q)}
          {...(categories.length ? { causes: categories.map((c) => ({ name: c.name_en, slug: c.slug })) } : {})}
        />
      ) : null}

      {featured ? <CauseOfTheWeek charity={featured} causes={causesOf(featured)} /> : null}

      <section className="mx-auto max-w-[75rem] space-y-5 px-4 pb-12 pt-8 sm:px-6 sm:pt-10" aria-label="Results">
        {/* One status line, always on the page, so a screen reader hears each new result as the search changes, "no
            match" included (accessibility pass, 02/12/2026: it was a heading marked as a status, added only once the
            list was empty, so it was seldom read). With no match, the card below says it on screen. */}
        <p role="status" className={empty ? "sr-only" : "text-[15px] font-semibold text-muted"}>
          {empty ? empty.title : nearNames ? nearNamesLine(q) : near.length ? nearCausesLine(q, near) : resultsLine(charities.length, q, category?.name_en ?? null)}
        </p>
        {empty ? (
          <div className="relative isolate flex flex-col items-start gap-3 overflow-hidden rounded-[1.5rem] bg-honey-soft p-6 sm:p-8">
            <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 -z-10 h-32 w-32 rounded-full bg-peach" />
            {/* A search that found nothing has its petal by "Ask us to add it" instead (petal moments, 07/12/2026). */}
            {pointAtRequest ? null : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src="/brand/drop-lilac.png" alt="" aria-hidden className="h-12 w-auto" />
            )}
            <h2 className="font-display text-[1.5rem] leading-tight">{empty.title}</h2>
            <p className="max-w-[34rem] text-muted">{empty.body}</p>
            {empty.actions.length ? (
              <div className="flex flex-wrap items-end gap-3 pt-1">
                {empty.actions.map((a, i) => {
                  const link = (
                    <Link
                      key={a.href}
                      href={a.href}
                      className={i === 0 ? "pressable inline-flex min-h-12 items-center rounded-[1.125rem] bg-brand px-5 font-bold text-white" : "inline-flex min-h-12 items-center rounded-[1.125rem] border-2 border-border bg-surface px-5 font-bold text-brand hover:border-brand"}
                    >
                      {a.label}
                    </Link>
                  );
                  // The petal shrugs, then points at "Ask us to add it".
                  return pointAtRequest && i === empty.actions.length - 1 ? (
                    <span key={a.href} className="inline-flex items-end gap-0.5">
                      <NothingFoundPetal />
                      {link}
                    </span>
                  ) : (
                    link
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
        {charities.length ? (
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {charities.map((c, i) => (
              <li key={c.id} className="min-w-0">
                <CharityCard charity={c} causes={causesOf(c)} tone={coverTone(i)} />
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-col gap-1 pt-4 text-muted sm:flex-row sm:flex-wrap sm:gap-x-8">
          {/* An empty list already offers it as a button. */}
          {requestsOpen && !empty ? (
            <p>
              Can&apos;t find your charity? <Link href={requestHref(q)} className="inline-flex min-h-11 items-center font-bold text-brand underline underline-offset-4">Ask us to add it</Link>
            </p>
          ) : null}
          <p>
            Run a charity? <Link href="/apply" className="inline-flex min-h-11 items-center font-bold text-brand underline underline-offset-4">List it here</Link>
          </p>
        </div>
      </section>
    </div>
  );
}

/** A soft chip for a cause on a card, with its cause object (Givezy characters, 06/12/2026) when it has one. */
function CauseChip({ name, onBlue = false }: { name: string; onBlue?: boolean }) {
  const src = causeHeartSrc(causeSlug(name));
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full py-0.5 pr-2.5 text-xs font-semibold ${src ? "pl-1" : "pl-2.5"} ${onBlue ? "bg-white/15 text-white" : "bg-honey-soft text-navy"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" width={20} height={20} loading="lazy" className="size-5 shrink-0" /> : null}
      {name}
    </span>
  );
}

/** The charity's logo, or its initials on a soft tile when it has none. */
function LogoTile({ name, logo, className }: { name: string; logo: string | null; className: string }) {
  return logo ? (
    <CharityImage path={logo} alt="" width={64} height={64} slots={SLOTS.cardLogo} className={`${className} bg-surface object-cover`} />
  ) : (
    <span aria-hidden className={`${className} flex items-center justify-center bg-brand font-display font-bold text-white`}>{initials(name)}</span>
  );
}

/**
 * One charity: its cover photo (or a soft colour block with splashes), its logo over the edge, its name, where it
 * is, a line about it, its s18A status and causes, and the way in. The whole card is one link to its page.
 */
function CharityCard({ charity: c, causes, tone }: { charity: Row; causes: string[]; tone: string }) {
  const cover = c.cover_path;
  const area = [c.suburb, c.city].filter(Boolean).join(", ");
  return (
    <Link
      href={`/c/${c.slug}`}
      className="lift group flex h-full flex-col overflow-hidden rounded-[1.5rem] border-2 border-border bg-surface transition-colors hover:border-brand focus-visible:border-brand"
    >
      {/* No cover photo: a short plain band in the card's colour, not a made-up picture (unslop review, 30/11/2026). */}
      {cover ? (
        <div className="relative aspect-[16/9] w-full overflow-hidden bg-honey-soft">
          <CharityImage path={cover} alt="" width={640} height={360} slots={SLOTS.cardCover} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none" />
        </div>
      ) : (
        <div aria-hidden className={`h-20 w-full ${tone}`} />
      )}
      <div className="flex flex-1 flex-col gap-3 px-5 pb-5">
        <LogoTile name={c.name_en} logo={c.logo_path} className="relative z-10 -mt-8 h-16 w-16 shrink-0 rounded-[1.125rem] text-xl shadow-[0_0_0_4px_var(--surface),0_10px_24px_rgba(14,27,61,0.12)]" />
        <div className="min-w-0 space-y-1">
          <BilingualName en={c.name_en} as="h2" className="line-clamp-3 text-[1.25rem] leading-tight text-navy" />
          {area ? <p dir="auto" className="truncate text-sm text-muted">{area}</p> : null}
        </div>
        {c.description_en ? <p dir="auto" className="line-clamp-2 text-[15px] leading-relaxed text-muted">{c.description_en}</p> : null}
        <div className="flex flex-wrap gap-2">
          <CharityBadges charity={c} />
          {causes.map((n) => <CauseChip key={n} name={n} />)}
        </div>
        <span className="mt-auto flex items-center justify-between gap-3 pt-2 font-bold text-brand">
          View and give
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-brand"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </span>
        </span>
      </div>
    </Link>
  );
}

/** The cause of the week: a blue colour block with splashes off the edges, and the page's one orange button. */
function CauseOfTheWeek({ charity: c, causes }: { charity: Row; causes: string[] }) {
  const cover = c.cover_path;
  return (
    <section aria-labelledby="cause-of-the-week" className="mx-auto max-w-[75rem] px-4 sm:px-6">
      <div className="relative isolate overflow-hidden rounded-[2rem] bg-brand text-white">
        <Bubbles
          items={[
            { c: "-right-14 -top-16 h-40 w-40 bg-coral sm:-right-16 sm:-top-20 sm:h-56 sm:w-56", anim: "bob-slow" },
            { c: "-bottom-28 right-[18%] h-52 w-52 border-[18px] border-white/10" },
            { c: "right-[44%] top-8 h-4 w-4 bg-honey", anim: "bob" },
          ]}
        />
        <div className="relative grid gap-7 p-6 pt-24 sm:p-10 sm:pt-28 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] md:items-center md:pt-10">
          <div className="flex min-w-0 flex-col items-start gap-4">
            <p className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[14px] font-semibold text-navy">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-coral" />
              Cause of the week
            </p>
            <h2 id="cause-of-the-week" dir="auto" className="font-display text-[clamp(1.875rem,4.4vw,3rem)] font-extrabold leading-[1.04] text-white!"><bdi>{c.name_en}</bdi></h2>
            {c.description_en ? <p dir="auto" className="line-clamp-3 max-w-[34rem] text-[17px] leading-relaxed text-white/90">{c.description_en}</p> : null}
            <div className="flex flex-wrap gap-2">
              <CharityBadges charity={c} />
              {causes.map((n) => <CauseChip key={n} name={n} onBlue />)}
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2">
              <Link href={`/c/${c.slug}/donate`} className="pressable inline-flex min-h-14 items-center rounded-[1.125rem] bg-coral px-8 text-[17px] font-bold text-navy">Give</Link>
              <Link href={`/c/${c.slug}`} className="inline-flex min-h-11 items-center font-bold text-white underline underline-offset-4">See their page</Link>
            </div>
          </div>
          <div className="min-w-0">
            {cover ? (
              <CharityImage path={cover} alt="" width={800} height={600} slots={SLOTS.weekCover} className="aspect-[4/3] w-full rounded-[1.5rem] object-cover shadow-[0_24px_60px_rgba(14,27,61,0.28)]" />
            ) : (
              <div aria-hidden className="flex aspect-[4/3] w-full items-center justify-center rounded-[1.5rem] bg-white/95 max-md:hidden">
                <Splash className="h-auto w-[55%]" />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
