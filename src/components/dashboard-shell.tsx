import Link from "next/link";
import { CharityNav } from "@/components/charity-nav";
import { HelpAssistant } from "@/components/help-assistant";
import { SupportContact } from "@/components/legal";
import { legalConfig } from "@/config/legal";
import { whatsAppChat } from "@/lib/whatsapp";
import { initials } from "@/lib/charity/initials";
import { statusLabels, type CharityStatus } from "@/lib/charity/status";

const statusChip = {
  neutral: "bg-surface text-muted border-border",
  warning: "bg-warning-soft text-warning border-warning-soft",
  success: "bg-success-soft text-success border-success-soft",
  danger: "bg-danger-soft text-danger border-danger-soft",
} as const;

/**
 * Every page for one charity: the charity's name and status above the dashboard's pages down the side
 * (a scrolling row on a phone), then a bar with search and a link to the public page, then the page itself.
 * It runs wider than the site's reading column so tables and charts have room. Redrawn 29/10/2026.
 * Kept apart from the layout (which checks who is looking) so it can be drawn with sample figures too.
 */
export function DashboardShell({
  id,
  charity,
  asGivezy,
  base: baseOverride,
  publicHref,
  hiddenTabs,
  help,
  children,
}: {
  id: string;
  charity: { name_en: string; slug: string; status: string };
  asGivezy: boolean;
  /** Where this dashboard's pages live; the demo uses its own address. */
  base?: string;
  /** The charity's public page; `null` leaves the link out (the demo has none). */
  publicHref?: string | null;
  /** Menu pages this person's role can't use (team roles, 10/11/2026); the pages refuse them anyway. */
  hiddenTabs?: string[];
  /** Givy, the dashboard helper (21/11/2026, named 22/11/2026): left out when its switch is off (src/config/assistant.ts). */
  help?: { demo?: boolean; who?: string; names?: boolean; drafts?: boolean } | null;
  children: React.ReactNode;
}) {
  const base = baseOverride ?? `/charity-admin/${id}`;
  const publicLink = publicHref === undefined ? (charity.status === "approved" ? `/c/${charity.slug}` : null) : publicHref;
  const status = statusLabels[charity.status as CharityStatus] ?? statusLabels.draft;
  return (
    // full-bleed: the dashboard breaks out of the site's narrow column (see globals.css).
    <div className="full-bleed overflow-x-clip bg-honey-soft/60 print:bg-transparent">
      <div className="mx-auto grid max-w-[90rem] grid-cols-[minmax(0,1fr)] gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[14.5rem_minmax(0,1fr)] lg:gap-8 lg:py-8">
        {/* On a laptop the side stays in view only when the window is tall enough for the whole menu (about 990 px; the
            menu is about 860 px). On a shorter window it scrolls with the page, so the page always scrolls under the
            mouse and every menu item can be reached (30/11/2026, Yehuda: the menu's own scroll box made the page feel
            stuck). If a tall window is still too short, only the menu box scrolls, inside its border, and the scroll
            then carries on to the page. */}
        <aside className="space-y-4 lg:flex lg:flex-col lg:space-y-0 lg:gap-4 lg:self-start lg:[@media(min-height:62rem)]:sticky lg:[@media(min-height:62rem)]:top-24 lg:[@media(min-height:62rem)]:max-h-[calc(100dvh-7rem)] print:hidden">
          <div className="rounded-card border-2 border-border bg-surface p-4 lg:shrink-0">
            <p className="text-xs font-bold text-muted">Charity dashboard</p>
            <p className="mt-0.5 font-display text-lg font-bold leading-snug text-indigo [overflow-wrap:anywhere]"><bdi>{charity.name_en}</bdi></p>
            <span className={`mt-2 inline-block rounded-full border-2 px-2.5 py-0.5 text-xs font-semibold ${statusChip[status.tone]}`}>{status.label}</span>
          </div>
          <div className="lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden lg:rounded-card lg:border-2 lg:border-border lg:bg-surface">
            <div className="lg:min-h-0 lg:px-3 lg:pt-3 lg:[@media(min-height:62rem)]:overflow-y-auto">
              <CharityNav id={id} base={base} hidden={hiddenTabs} />
              {/* A person to reach from every dashboard page (journey walk-through, 25/11/2026), Givy on or off. At the end
                  of the menu's own scroll, so on a laptop the menu itself gets the room (QA 26/11/2026: "Application" was
                  hidden below the fold of the menu). */}
              <p className="hidden rounded-card text-xs leading-relaxed text-muted lg:mb-3 lg:mt-3 lg:block lg:bg-honey-soft lg:p-3 [overflow-wrap:anywhere]">
                <span className="block font-bold text-navy">Need a person?</span>
                <SupportContact />
              </p>
              {/* Sticks to the bottom of the box while there is more below; at the very end it lies over empty space. */}
              <div aria-hidden className="pointer-events-none sticky bottom-0 hidden h-6 bg-gradient-to-t from-surface to-transparent lg:[@media(min-height:62rem)]:block" />
            </div>
          </div>
        </aside>
        {/* With Givy on, a phone keeps room for its round button (bottom right): form messages and hints stop short of it,
            and the page ends below it, so the button never hides the end of a message (review 04/12/2026, Record a gift). */}
        <div className={`min-w-0 space-y-5 ${help ? "max-lg:pb-20 max-sm:[&_p[id$=-hint]]:pr-12 max-sm:[&_p[role=alert]]:pr-12" : ""}`}>
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            {/* Before approval there are no donations to search: the application is the one thing on the page. */}
            {charity.status === "approved" || charity.status === "suspended" ? (
              <form action={`${base}/donations`} method="get" role="search" className="relative min-w-0 max-w-xl flex-1 basis-64">
                <label htmlFor="dash-search" className="sr-only">Search donations</label>
                <svg viewBox="0 0 24 24" aria-hidden className="pointer-events-none absolute left-3.5 top-3 h-5 w-5 fill-none stroke-muted" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                <input
                  id="dash-search"
                  name="q"
                  type="search"
                  maxLength={60}
                  placeholder=" "
                  className="peer h-11 w-full rounded-control border-2 border-outline bg-surface pl-11 pr-3 text-sm text-navy focus:border-brand"
                />
                {/* The hint, shorter on a phone so it isn't cut off (17/11/2026); gone once something is typed. */}
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-11 right-3 hidden items-center truncate text-sm text-muted peer-placeholder-shown:flex">
                  Search donations<span className="hidden sm:inline">&nbsp;by name or email</span>
                </span>
              </form>
            ) : null}
            <span className="flex-1" />
            {publicLink ? (
              <Link href={publicLink} className="inline-flex min-h-11 items-center rounded-control border-2 border-outline bg-surface px-4 text-sm font-semibold text-brand hover:border-brand">
                See your public page
              </Link>
            ) : null}
            <span role="img" aria-label={charity.name_en} className="grid h-11 w-11 place-items-center rounded-full bg-honey font-display text-sm font-bold text-navy">{initials(charity.name_en)}</span>
          </div>
          {asGivezy ? (
            <p role="note" className="rounded-card border-2 border-honey bg-honey-soft p-4 text-sm text-navy print:hidden">
              You&apos;re looking at <bdi>{charity.name_en}</bdi>&apos;s dashboard as Givezy, with the owner&apos;s powers. Anything you save, send or remove here is real.{" "}
              <Link href={`/admin/charities/${id}`} className="font-semibold underline">Back to Givezy admin</Link>
            </p>
          ) : null}
          {children}
          {/* On a phone or tablet the person to reach comes at the foot of the page (02/12/2026, unslop review): above the
              page it pushed every heading a third of the way down the screen. */}
          <p className="rounded-card border-2 border-border bg-surface p-4 text-sm leading-relaxed text-muted lg:hidden print:hidden [overflow-wrap:anywhere]">
            <span className="block font-bold text-navy">Need a person?</span>
            <SupportContact />
          </p>
        </div>
      </div>
      {help ? (
        <HelpAssistant
          charityId={help.demo ? undefined : id}
          who={help.who}
          names={Boolean(help.names)}
          drafts={Boolean(help.drafts) && !help.demo}
          demo={Boolean(help.demo)}
          live={charity.status === "approved"}
          base={base}
          whatsApp={whatsAppChat(legalConfig.supportWhatsApp, "Hi Givezy, I need help with my charity dashboard.")}
          email={legalConfig.supportEmail}
        />
      ) : null}
    </div>
  );
}
