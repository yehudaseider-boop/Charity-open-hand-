import Link from "next/link";
import { platformConfig } from "@/config/platform";
import { SiteFooter, SupportContact } from "@/components/legal";
import { legalConfig } from "@/config/legal";
import { whatsAppChat } from "@/lib/whatsapp";

const holdingLink = "inline-flex min-h-11 items-center text-white/80 underline-offset-4 hover:text-white hover:underline";

/**
 * The site footer, in the same three looks as the header (see site-header.tsx): the full footer; on a charity's
 * own link (lib/focus.ts) a short one with only what a donor needs (card safety, privacy, terms) and no way off to
 * other charities; and one quiet line in the dashboard demo. Reads nothing from the request, so pages can be
 * served from cache; globals.css shows the right one.
 */
export function PageFooter() {
  const email = legalConfig.supportEmail;
  const whatsApp = whatsAppChat(legalConfig.supportWhatsApp, `Hi ${platformConfig.appName}, I have a question.`);
  return (
    <>
      <div className="chrome-full mt-auto">
        <SiteFooter />
      </div>
      <footer className="chrome-demo mt-auto bg-honey-soft print:hidden">
        <p className="mx-auto max-w-[75rem] px-4 py-6 text-[13px] text-muted sm:px-6">
          A demonstration of the {platformConfig.appName} charity dashboard, with made-up donors and figures. © {new Date().getFullYear()} {platformConfig.appName}
        </p>
      </footer>
      {/* The charity side (apply, sign-in, the dashboard): a person to reach and the legal pages, no donor links. */}
      <footer className="chrome-charity mt-auto bg-honey-soft print:hidden">
        <div className="mx-auto flex max-w-[75rem] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-6 text-[13px] text-muted sm:px-6">
          <p className="[overflow-wrap:anywhere]">
            <span className="font-semibold text-navy">Need a person?</span> <SupportContact />
          </p>
          <p className="flex flex-wrap gap-x-4">
            <Link href="/for-charities" prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand hover:underline">For charities</Link>
            <Link href="/privacy" prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand hover:underline">Privacy policy</Link>
            <Link href="/terms" prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand hover:underline">Terms</Link>
            <span className="inline-flex min-h-11 items-center">© {new Date().getFullYear()} Givezy</span>
          </p>
        </div>
      </footer>
      {/* A holding address's open pages (privacy, terms, account deletion): the holding page's footer, with a person to
          reach and the policies, nothing that address keeps closed (02/12/2026). */}
      <footer className="chrome-holding mt-auto bg-brand-deep text-white print:hidden">
        <div className="mx-auto flex max-w-[80rem] flex-col gap-4 px-4 py-10 text-[15px] sm:px-6 md:flex-row md:items-center md:justify-between">
          <p className="text-white/75">{platformConfig.appName}: giving, made easy. Opening soon.</p>
          <nav aria-label="Contact and policies" className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-6">
            {whatsApp ? <a href={whatsApp} target="_blank" rel="noopener noreferrer" className={holdingLink}>WhatsApp {legalConfig.supportWhatsApp}</a> : null}
            {email ? <a href={`mailto:${email}`} className={holdingLink}>{email}</a> : null}
            <Link href="/" prefetch={false} className={holdingLink}>Front page</Link>
            <Link href="/privacy" prefetch={false} className={holdingLink}>Privacy</Link>
            <Link href="/terms" prefetch={false} className={holdingLink}>Terms</Link>
            <span className="inline-flex min-h-11 items-center text-white/70">© {new Date().getFullYear()} {platformConfig.appName}</span>
          </nav>
        </div>
      </footer>
      <footer className="chrome-focus mt-auto bg-honey-soft print:hidden">
        <div className="mx-auto flex max-w-[75rem] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-6 text-[13px] text-muted sm:px-6">
          <p className="flex items-center gap-2">
            <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 stroke-sage">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Card details are handled by our payment provider. We never see or store them.
          </p>
          <p className="flex flex-wrap gap-x-4">
            <Link href="/privacy" prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand hover:underline">Privacy policy</Link>
            <Link href="/terms" prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand hover:underline">Terms</Link>
            <span className="inline-flex min-h-11 items-center">© {new Date().getFullYear()} Givezy</span>
          </p>
        </div>
      </footer>
    </>
  );
}
