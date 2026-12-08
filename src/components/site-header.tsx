import Link from "next/link";
import { platformConfig } from "@/config/platform";
import { CharityHeaderNav } from "@/components/charity-header-nav";
import { HeaderNav } from "@/components/header-nav";
import { legalConfig } from "@/config/legal";
import { whatsAppChat } from "@/lib/whatsapp";

/**
 * The site header. It reads nothing from the request, so public pages can be built once and served from cache
 * near the visitor (09/11/2026). All three looks are in the page, and globals.css shows the right one:
 * - the full header, with the links filled in by the browser (HeaderNav);
 * - a charity's own link (lib/focus.ts): logo and "Secure giving" only, shown when the page carries
 *   <ChromeMark kind="focus" /> (the /c/[slug] layout and the thank-you page);
 * - the dashboard demo: a closed room with no way off to the rest of Givezy (<ChromeMark kind="demo" />);
 * - the charity side (apply, a charity's sign-in, the dashboard): no donor links (<ChromeMark kind="charity" />,
 *   Yehuda 30/11/2026, option 1);
 * - a holding address's open pages (privacy, terms, account deletion): the holding page's header
 *   (<ChromeMark kind="holding" />, 02/12/2026).
 */
export function SiteHeader() {
  const whatsApp = whatsAppChat(legalConfig.supportWhatsApp, `Hi ${platformConfig.appName}, I have a question.`);
  return (
    <>
      {/* Stays at the top while the page scrolls, so Charities and Sign in are always one tap away. */}
      <header className="site-header chrome-full sticky top-0 z-40 border-b border-border bg-surface print:hidden">
        {/* min height, not a fixed one, and wrapping: at double text size the logo, Menu and Sign in sit on two lines instead of running off the screen (18/11/2026).
            Under 360px wide (a 320px phone) the gaps, the logo and the buttons' sides are a little smaller, so all three still fit on one line (22/11/2026). */}
        <div className="mx-auto flex min-h-16 max-w-[75rem] flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-1 max-[359px]:gap-x-2 sm:min-h-[4.5rem] sm:px-6">
          <Link href="/" prefetch={false} aria-label={`${platformConfig.appName} home`} className="-ml-1.5 shrink-0 rounded-lg p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-400.png" alt={platformConfig.appName} width={97} height={32} className="h-8 w-auto max-[359px]:h-7 sm:h-9" />
          </Link>
          <HeaderNav />
        </div>
      </header>

      <header className="chrome-focus border-b border-border bg-surface print:hidden">
        <div className="mx-auto flex h-14 max-w-[75rem] items-center justify-between gap-3 px-4 sm:px-6">
          {/* The one quiet way out to the rest of Givezy (30/10/2026): the logo goes home, which ends the focus. */}
          <Link href="/" prefetch={false} aria-label={`${platformConfig.appName} home`} className="-ml-1.5 shrink-0 rounded-lg p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-400.png" alt={platformConfig.appName} width={97} height={32} className="h-7 w-auto" />
          </Link>
          <p className="flex items-center gap-1.5 text-sm text-muted">
            <svg aria-hidden viewBox="0 0 24 24" width="15" height="15" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 stroke-sage">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Secure giving
          </p>
        </div>
      </header>

      <header className="chrome-charity sticky top-0 z-40 border-b border-border bg-surface print:hidden">
        <div className="mx-auto flex min-h-16 max-w-[75rem] flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-1 max-[359px]:gap-x-2 sm:min-h-[4.5rem] sm:px-6">
          <Link href="/for-charities" prefetch={false} aria-label={`${platformConfig.appName} for charities`} className="-ml-1.5 flex shrink-0 items-center gap-2 rounded-lg p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-400.png" alt={platformConfig.appName} width={97} height={32} className="h-8 w-auto max-[359px]:h-7 sm:h-9" />
            <span className="rounded-full bg-honey-soft px-2.5 py-0.5 text-[13px] font-semibold text-navy max-sm:hidden">For charities</span>
          </Link>
          <CharityHeaderNav supportEmail={legalConfig.supportEmail} />
        </div>
      </header>

      {/* A holding address (givezy.co.za until launch): the holding page's own header on the pages it still opens
          (privacy, terms, account deletion), so no link leads to a page that address keeps closed (02/12/2026). */}
      <header className="chrome-holding sticky top-0 z-40 border-b border-white/10 bg-brand print:hidden">
        <div className="mx-auto flex min-h-16 max-w-[80rem] flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-1 sm:min-h-[4.5rem] sm:px-6">
          <Link href="/" prefetch={false} aria-label={`${platformConfig.appName} front page`} className="-ml-1.5 flex shrink-0 items-center rounded-full bg-white px-3 py-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-400.png" alt={platformConfig.appName} width={97} height={32} className="h-7 w-auto sm:h-8" />
          </Link>
          {whatsApp ? (
            <a href={whatsApp} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-full px-3 text-[15px] font-semibold text-white hover:bg-white/10">
              Chat to us
            </a>
          ) : null}
        </div>
      </header>

      <header className="chrome-demo border-b border-border bg-surface print:hidden">
        <div className="mx-auto flex h-14 max-w-[75rem] items-center justify-between gap-3 px-4 sm:h-16 sm:px-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-400.png" alt={platformConfig.appName} width={97} height={32} className="h-7 w-auto" />
          <p className="rounded-full bg-honey-soft px-3 py-1 text-sm font-semibold text-navy">Charity dashboard demo</p>
        </div>
      </header>
    </>
  );
}
