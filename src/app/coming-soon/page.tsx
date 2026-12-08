import type { Metadata } from "next";
import Link from "next/link";
import { ChromeMark } from "@/components/chrome-mark";
import { NotifyForm } from "@/components/landing/notify-form";
import { ForCharities, WhatsAppMark } from "@/app/for-charities/view";
import { appLinks, charitySignUpOpen, launchListOpen } from "@/config/app-links";
import { legalConfig } from "@/config/legal";
import { platformConfig } from "@/config/platform";
import { whatsAppChat } from "@/lib/whatsapp";
import { comingSoonHosts } from "@/lib/coming-soon";

// The public address's page until launch (givezy.co.za; see lib/coming-soon.ts and proxy.ts). Since 01/12/2026 it is
// the For charities page (Yehuda: "make this the website I love it"; chosen: "Front page for charities"), in its
// pre-launch form: every join button opens a WhatsApp chat until CHARITY_SIGNUP=yes, and nothing links to a page this
// address keeps closed. Givers keep one way in, at the foot: the launch list (LAUNCH_LIST=yes) or a WhatsApp message.
// The earlier pre-launch page (gift story, two ways in) is in git history (f9ec075). Search engines may list this page,
// but only on the coming-soon address itself (givezy.co.za): on any other address (the test site) it stays hidden.

const appName = platformConfig.appName;
const launch = appLinks.launchMonth;

/** The public address this page is shown on, so the share picture and links point at it, never at the test site. */
const publicHost = comingSoonHosts(process.env.COMING_SOON_HOSTS)[0];

/**
 * Built ahead of time and served from the hosting's cache, not made on a server for each visit (speed check,
 * 08/12/2026: the page took about 0.6 seconds longer to start than its twin, For charities). So it cannot read the
 * address it is shown on: the page says it may be listed, and on every address but the coming-soon one the proxy adds
 * an X-Robots-Tag "noindex" header, which search engines obey over the page (comingSoonRobotsHeader, src/proxy.ts).
 */
// Built ahead and kept, but rebuilt at most every hour (review 08/12/2026): it shows For charities' sample figures for
// today (demoMarketingSample(new Date())) and the footer's year, and a quiet stretch with no new code means no nightly
// build. The same hour as /for-charities. The proxy's X-Robots-Tag header is unaffected.
export const revalidate = 3600;

export const metadata: Metadata = {
  ...(publicHost ? { metadataBase: new URL(`https://${publicHost}`), alternates: { canonical: "/" } } : {}),
  title: { absolute: `${appName}: giving, made easy` },
  description: `${appName} is a South African giving platform, launching ${launch ?? "soon"}. For charities: donations straight to your own bank account, s18A receipts made for you, and a dashboard that helps you keep your donors.`,
  robots: { index: true, follow: false },
};

const footLink = "inline-flex min-h-11 items-center gap-2 text-white/80 underline-offset-4 hover:text-white hover:underline";

export default function ComingSoon() {
  const email = legalConfig.supportEmail;
  const whatsApp = whatsAppChat(legalConfig.supportWhatsApp, `Hi ${appName}, I have a question.`);
  const listOpen = launchListOpen();
  // Until charities can apply on the live site, every charity button opens a WhatsApp chat (see charitySignUpOpen).
  const applyOpen = charitySignUpOpen();
  const charityChat = whatsAppChat(legalConfig.supportWhatsApp, `Hi ${appName}, I run a charity and would like to join.`);
  const join = applyOpen || !charityChat ? "/apply" : charityChat;
  const external = !applyOpen && Boolean(charityChat);
  const notifyChat = whatsAppChat(legalConfig.supportWhatsApp, `Hi ${appName}, please let me know when ${appName} opens.`);

  return (
    <div className="full-bleed overflow-x-clip">
      <ChromeMark kind="landing" />

      <header className="sticky top-0 z-50 border-b border-white/10 bg-brand/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[80rem] items-center justify-between gap-3 px-4 sm:h-[4.5rem] sm:px-6">
          {/* Not a link: this is the only page. */}
          <span className="-ml-1.5 flex items-center rounded-full bg-white px-3 py-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-400.png" alt={appName} width={97} height={32} className="h-7 w-auto sm:h-8" />
          </span>
          <nav aria-label="Get in touch" className="flex items-center gap-1 sm:gap-2">
            {whatsApp ? (
              <a href={whatsApp} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-[15px] font-semibold text-white hover:bg-white/10">
                <WhatsAppMark size={18} />
                <span className="max-sm:sr-only">Chat to us</span>
              </a>
            ) : null}
            <a href="#give" className="inline-flex min-h-11 items-center rounded-full bg-white px-4 text-[15px] font-bold text-brand hover:bg-honey-soft">I give</a>
          </nav>
        </div>
      </header>

      <ForCharities soon join={join} joinExternal={external} launch={launch} />

      {/* Givers: one way in until launch (01/12/2026). */}
      <section id="give" className="scroll-mt-20 bg-honey-soft">
        <div className="mx-auto flex max-w-[75rem] flex-col gap-6 px-4 py-16 sm:px-6 md:flex-row md:items-center md:justify-between md:py-20">
          <div className="flex max-w-[36rem] flex-col gap-3">
            <p className="text-[14px] font-bold text-brand">I give</p>
            <h2 className="font-display text-[clamp(1.875rem,3vw,2.5rem)] font-extrabold! leading-[1.05] tracking-[-0.02em] text-balance">Hear the day {appName} opens.</h2>
            <p className="text-[17px] leading-relaxed text-muted">Give once or every month to checked South African charities, with every s18A receipt kept in one place.</p>
          </div>
          <div className="w-full md:w-auto md:min-w-[22rem]">
            {listOpen ? (
              <div className="rounded-[1.5rem] bg-white p-5 sm:p-6"><NotifyForm /></div>
            ) : notifyChat ? (
              <a href={notifyChat} target="_blank" rel="noopener noreferrer" className="pressable inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-[1.125rem] bg-brand px-6 text-[17px] font-bold text-white shadow-[0_5px_0_var(--brand-deep)] md:w-auto">
                <WhatsAppMark />WhatsApp me when it opens
              </a>
            ) : null}
          </div>
        </div>
      </section>

      <footer className="bg-brand-deep text-white">
        <div className="mx-auto flex max-w-[80rem] flex-col gap-8 px-4 py-12 text-[15px] sm:px-6 md:flex-row md:items-start md:justify-between">
          <div className="flex flex-col gap-3">
            <span className="flex w-fit items-center rounded-full bg-white px-3 py-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo-400.png" alt={appName} width={97} height={32} className="h-7 w-auto" />
            </span>
            <p className="text-white/75">Giving, made easy.</p>
          </div>
          <nav aria-label="Contact and policies" className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-6">
            {whatsApp ? (
              <a href={whatsApp} target="_blank" rel="noopener noreferrer" className={footLink}>
                <WhatsAppMark size={18} />WhatsApp {legalConfig.supportWhatsApp}
              </a>
            ) : null}
            {email ? <a href={`mailto:${email}`} className={footLink}>{email}</a> : null}
            {/* Always linked (01/12/2026, Yehuda's yes): the live site had no privacy policy anyone could reach. */}
            <Link href="/privacy" className={footLink}>Privacy</Link>
            <Link href="/terms" className={footLink}>Terms</Link>
          </nav>
        </div>
        <div className="mx-auto max-w-[80rem] px-4 sm:px-6"><p className="border-t border-white/15 py-6 text-[14px] text-white/70">© {new Date().getFullYear()} {appName}</p></div>
      </footer>
    </div>
  );
}
