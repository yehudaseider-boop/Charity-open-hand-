// A charity's page, its content (29/11/2026): the real page (page.tsx) and its redesign preview (app/preview/charity)
// share it, so the preview loads exactly what the real page does; only the look differs.
import { GIVING_PAUSED_MESSAGE } from "@/lib/giving-pause";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Badge } from "@/components/badge";
import { CharityImage } from "@/components/charity-image";
import { CampaignProgress } from "@/components/campaign-progress";
import { CharityBadges } from "@/components/charity-badges";
import { Info } from "@/components/info";
import { canIssue18a } from "@/lib/charities";
import { donatableFrom } from "@/lib/donations/charity";
import { loadListedCharity, loadPublicFocusToday, loadPublicOpenCampaignsOrNone, loadPublicStories } from "@/lib/charity/public-cache";
import { videoFrom } from "@/lib/charity/video";
import { sourceTag, withSource } from "@/lib/donations/source";
import { initials } from "@/lib/charity/initials";
import { publicImageUrl } from "@/lib/charity/queries";
import { SLOTS } from "@/lib/charity/picture-slots";
import { formatDate } from "@/lib/dates";
import { Splash } from "@/components/splash";
import { Bubbles } from "@/components/marketing";
import { StickyGive } from "@/components/sticky-give";
import { impactUnitFrom } from "@/lib/charity/impact";
import { formatRand } from "@/lib/money";
import { JsonLd } from "@/components/json-ld";
import { siteOrigin } from "@/lib/request-origin";
import { charityData } from "@/lib/seo/structured-data";
import { ProfileVideo } from "@/components/profile-video";
import { focusCampaign, jhbToday } from "@/lib/charity/focus";
import { webLink } from "@/lib/charity/web-link";
import { FocusCard } from "./focus-card";

// Cached for a short while per charity, and refreshed when it edits its page (src/lib/charity/public-cache.ts, 24/11/2026).
export const loadCharity = cache(loadListedCharity);

export async function CharityPageBody({ slug, src, look = "boxes" }: { slug: string; src: ReturnType<typeof sourceTag>; look?: "boxes" | "flat" }) {
  const flat = look === "flat";
  const charity = await loadCharity(slug);
  if (!charity) notFound();
  const unit = impactUnitFrom(charity);
  const logo = publicImageUrl(charity.logo_path);
  const cover = publicImageUrl(charity.cover_path);
  const receipts = canIssue18a(charity);
  // The pause switch and the payment connection are worked out now, from the cached row; a campaign's last day and the
  // focus's dates are checked now too, so neither waits for the cache to expire.
  const donatable = donatableFrom(charity);
  const [{ photos, updates }, campaigns, focus] = await Promise.all([
    loadPublicStories(charity.slug, charity.id, 5), loadPublicOpenCampaignsOrNone(charity.slug, charity.id),
    // The charity's own focus is a bonus: if it can't be read, the page shows without it.
    loadPublicFocusToday(charity.slug, charity.id, jhbToday()),
  ]);
  const video = videoFrom(charity);
  const accepting = donatable.acceptingPayments;
  const categories = charity.charity_categories
    .map((cc) => cc.categories as unknown as { name_en: string } | null)
    .filter((c): c is { name_en: string } => c !== null);

  const area = [charity.suburb, charity.city].filter(Boolean).join(", ");
  const monogram = initials(charity.name_en);

  const give = accepting ? withSource(`/c/${charity.slug}/donate`, src) : null;
  // The focus's give button goes to its campaign while that campaign is still taking gifts, otherwise to general giving.
  const focusFor = focus ? focusCampaign(focus, campaigns) : null;
  const focusGive = !focus || !accepting ? null : focusFor ? withSource(`/c/${charity.slug}/donate?campaign=${focusFor.id}`, src) : give;
  let site = "";
  try {
    site = siteOrigin("");
  } catch {
    // SITE_URL not set (local development): no structured data.
  }

  return (
    // full-bleed: this page runs edge to edge, with its own 1 200 px column (see globals.css).
    <article className="full-bleed overflow-x-clip">
      {site ? (
        <JsonLd
          data={charityData(site, {
            slug: charity.slug,
            name: charity.name_en,
            legalName: charity.legal_name_en,
            description: charity.description_en,
            website: charity.website,
            npoNumber: charity.npo_number,
            pboNumber: charity.pbo_number,
            suburb: charity.suburb,
            city: charity.city,
            logoUrl: logo,
            coverUrl: cover,
            acceptingGifts: accepting,
          })}
        />
      ) : null}
      <div className="mx-auto max-w-[75rem] px-4 pt-4 sm:px-6 sm:pt-6">
        {charity.cover_path ? (
          <CharityImage path={charity.cover_path} alt={`Photo from ${charity.name_en}`} width={1200} height={675} slots={SLOTS.pageCover} priority className="aspect-[16/9] w-full rounded-[2rem] object-cover sm:aspect-[3/1]" />
        ) : (
          // No cover photo yet: a blue colour block with bubbles and the logo's splash, whole, on the right.
          <div aria-hidden className="relative flex h-36 w-full items-center justify-end overflow-hidden rounded-[2rem] bg-brand pr-6 sm:h-52 sm:pr-14">
            <Bubbles
              items={[
                { c: "-left-12 -top-16 h-32 w-32 bg-coral sm:-left-16 sm:-top-20 sm:h-56 sm:w-56", anim: "bob-slow" },
                { c: "left-[30%] -bottom-24 h-48 w-48 border-[18px] border-white/10" },
                { c: "left-[22%] top-8 h-4 w-4 bg-honey", anim: "bob" },
                { c: "right-[34%] top-10 h-8 w-8 border-[4px] border-honey", anim: "bob-slow" },
                { c: "right-[40%] bottom-8 h-3 w-3 bg-white/70" },
              ]}
            />
            <span className="relative rounded-[1.75rem] bg-white/95 px-5 py-4 sm:px-7 sm:py-5"><Splash className="h-auto w-24 sm:w-36" /></span>
          </div>
        )}
        <header className="flex flex-wrap items-end gap-x-5 gap-y-3 px-4 sm:px-8">
          {charity.logo_path ? (
            <CharityImage path={charity.logo_path} alt="" width={128} height={128} slots={SLOTS.pageLogo} priority className="relative z-10 -mt-12 h-24 w-24 shrink-0 rounded-[1.75rem] bg-surface object-cover shadow-[0_0_0_5px_var(--surface),0_12px_28px_rgba(9,37,119,0.14)] sm:-mt-16 sm:h-32 sm:w-32" />
          ) : (
            <div aria-hidden className="relative z-10 -mt-12 flex h-24 w-24 shrink-0 items-center justify-center rounded-[1.75rem] bg-peach font-display text-3xl font-bold text-brand shadow-[0_0_0_5px_var(--surface),0_12px_28px_rgba(9,37,119,0.14)] sm:-mt-16 sm:h-32 sm:w-32 sm:text-4xl">
              {monogram}
            </div>
          )}
          <div className="min-w-0 flex-[1_1_16rem] pt-2">
            <h1 className="text-[clamp(2rem,4.5vw,3.25rem)] leading-[1.05] text-balance"><bdi>{charity.name_en}</bdi></h1>
            {area ? <p className="mt-1 text-muted">{area}</p> : null}
          </div>
        </header>
        <div className="mt-4 flex flex-wrap gap-2 px-4 sm:px-8">
          <CharityBadges charity={charity} />
          {categories.map((c) => <Badge key={c.name_en}><bdi>{c.name_en}</bdi></Badge>)}
        </div>
        {focus ? <div className="mt-6"><FocusCard focus={focus} giveHref={focusGive} toCampaign={Boolean(focusFor)} /></div> : null}
      </div>

      <div className={`mx-auto grid max-w-[75rem] grid-cols-1 gap-8 px-4 pt-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-12 pb-20`}>
        {/* Giving comes first on a phone, and stays beside the story on a laptop. */}
        <div className="lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:self-start">
          <div className="relative isolate space-y-4 overflow-hidden rounded-[1.75rem] border-2 border-border bg-surface p-5 shadow-[0_24px_48px_rgba(23,73,181,0.08)] sm:p-6">
            <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 -z-10 h-28 w-28 rounded-full bg-peach" />
            {charity.impact_en || unit ? (
              // The same box as the thank-you page's "What your gift does", in the brand's own colours (24/11/2026).
              <div className={flat ? "border-b border-border pb-4" : "rounded-control bg-honey-soft p-4"}>
                <p className="text-sm font-semibold text-brand">What your gift does</p>
                {charity.impact_en ? <p className="mt-1 font-display text-xl font-bold leading-snug text-navy">{charity.impact_en}</p> : null}
                {unit ? (
                  <p className={charity.impact_en ? "mt-2 text-sm text-muted" : "mt-1 font-display text-xl font-bold leading-snug text-navy"}>
                    {formatRand(unit.cents)} pays for one {unit.one}{charity.impact_en ? `, by ${charity.name_en}'s own figure` : ""}.
                  </p>
                ) : null}
              </div>
            ) : null}
            {give ? (
              <Link id="give-button" href={give} className="pressable flex w-full min-w-0 flex-col items-center rounded-control bg-coral px-4 py-3.5 text-center text-navy">
                {/* "Give" stays big; the name sits on one smaller line, so a long name never makes a giant button. */}
                <span className="text-lg font-bold leading-tight">Give </span>
                <span className="block w-full min-w-0 truncate text-sm font-semibold">to <bdi>{charity.name_en}</bdi></span>
              </Link>
            ) : (
              <p role="status" className="rounded-control bg-honey-soft p-4 text-center text-muted">
                {donatable.givingPaused ? GIVING_PAUSED_MESSAGE : <>Online giving to <bdi>{charity.name_en}</bdi> opens soon.</>}
              </p>
            )}
            <ul className="space-y-2 text-sm">
              <li className="flex gap-2">
                <Tick yes={receipts} />
                <span>
                  {receipts
                    ? "One s18A receipt a year for your gifts, if you ask for it, issued on this organisation's behalf."
                    : "This organisation is not s18A-approved, so gifts don't get a tax receipt."}
                </span>
              </li>
              <li className="flex gap-2"><Tick yes />You pay on the payment provider&apos;s page. We never see your card.</li>
            </ul>
            <Info terms={["s18a"]} label="an s18A receipt" />
          </div>
        </div>

        <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
          {/* What they're raising for right now comes before the story. */}
          {campaigns.length ? (
            <div className="space-y-4">
              {campaigns.map((c) => (
                <CampaignProgress key={c.id} campaign={c} giveHref={accepting ? withSource(`/c/${charity.slug}/donate?campaign=${c.id}`, src) : undefined} />
              ))}
            </div>
          ) : null}

          {charity.description_en ? (
            <Section title="What they do">
              <p className="whitespace-pre-line text-[17px] leading-relaxed">{charity.description_en}</p>
            </Section>
          ) : null}

          {video ? (
            <Section title="Watch our video">
              <ProfileVideo video={video} charityName={charity.name_en} />
            </Section>
          ) : null}

          {charity.funds_use_en ? (
            <Section title="How your gift is used">
              <p className="whitespace-pre-line text-[17px] leading-relaxed">{charity.funds_use_en}</p>
            </Section>
          ) : null}

          {updates.length ? (
            <Section title="Latest from them">
              {/* Flat (preview 29/11/2026): each update under a thin line, newest first, no box round each one. */}
              <ul className={flat ? "space-y-6" : "relative space-y-4 pl-7 before:absolute before:bottom-4 before:left-[7px] before:top-4 before:w-0.5 before:rounded-full before:bg-honey"}>
                {updates.map((u, i) => {
                  return (
                    <li key={u.id} className={flat ? "space-y-3 border-t border-border pt-5" : "relative space-y-3 rounded-card bg-honey-soft p-5"}>
                      {flat ? null : <span aria-hidden className={`absolute -left-7 top-6 h-4 w-4 rounded-full border-[3px] border-white ${i === 0 ? "bg-coral" : "bg-brand"}`} />}
                      <p className="text-sm font-semibold text-muted">{formatDate(u.created_at)}</p>
                      <p className="whitespace-pre-line leading-relaxed">{u.body_en}</p>
                      {u.photo_path ? <CharityImage path={u.photo_path} alt={`Photo from ${charity.name_en}, with their update of ${formatDate(u.created_at)}`} width={800} height={600} slots={SLOTS.pageUpdate} className="aspect-[4/3] w-full rounded-control object-cover" /> : null}
                      {u.video ? <ProfileVideo video={u.video} charityName={charity.name_en} /> : null}
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {photos.length ? (
            <Section title="Photos">
              {/* Each photo is named for screen readers (review 04/12/2026: they were all alt=""), the caption read with
                  it; one that fails to load shows the soft lilac block (picture-soft-fail), not a broken-image box. */}
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photos.map((p) => (
                  <li key={p.id}>
                    <figure className="space-y-1">
                      <CharityImage path={p.storage_path} alt={`Photo from ${charity.name_en}`} width={600} height={600} slots={SLOTS.pageGallery} className="aspect-square w-full rounded-control object-cover" />
                      {p.caption_en ? <figcaption className="text-sm text-muted">{p.caption_en}</figcaption> : null}
                    </figure>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          <Section title="Registration">
            <dl className={flat ? "divide-y divide-border border-y border-border text-[15px]" : "divide-y divide-border rounded-card border-2 border-border px-5 text-[15px]"}>
              <Row label="Registered name" value={charity.legal_name_en} />
              {charity.npo_number ? <Row label="NPO number" value={charity.npo_number} /> : null}
              {charity.pbo_number ? <Row label="PBO number" value={charity.pbo_number} /> : null}
              {webLink(charity.website) ? (
                <Row
                  label="Website"
                  value={<a href={webLink(charity.website)!} rel="noopener noreferrer nofollow" target="_blank" className="break-all font-semibold text-brand underline">{webLink(charity.website)!.replace(/^https?:\/\//i, "")}</a>}
                />
              ) : null}
            </dl>
            {charity.is_verified ? (
              <p className="mt-3 text-sm text-muted">Verified: we have checked this organisation&apos;s registration and bank details.</p>
            ) : null}
          </Section>
        </div>
      </div>
      {/* Phones: Give stays in reach at the bottom once the card's own button has scrolled away. */}
      {give ? <StickyGive href={give} label={`Give to ${charity.name_en}`} watch="give-button" /> : null}
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <h2 className="font-display text-[1.75rem] font-bold leading-tight">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 font-semibold">{value}</dd>
    </div>
  );
}

/** A sage tick for yes, a slate dash for no (the same pair as the s18A badge). */
function Tick({ yes }: { yes: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="18" height="18" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className={`mt-0.5 shrink-0 ${yes ? "stroke-sage" : "stroke-muted"}`}>
      {yes ? <path d="M5 12.5l4.2 4.2L19 7" /> : <path d="M6 12h12" />}
    </svg>
  );
}
