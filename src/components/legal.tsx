import Link from "next/link";
import { legalConfig } from "@/config/legal";
import { whatsAppChat } from "@/lib/whatsapp";

/** Shown on legal pages until Yosef has approved the wording. */
export function DraftNotice() {
  if (legalConfig.reviewedByLegal) return null;
  return (
    <p className="rounded-control bg-warning-soft p-3 text-sm text-warning">
      Draft for legal review. Not yet in force.
    </p>
  );
}

/** "the Terms and the Privacy policy" with links, for consent lines. */
export function TermsAndPrivacyLinks() {
  return (
    <>
      the{" "}
      <Link href="/terms" prefetch={false} target="_blank" className="text-brand underline">Terms<span className="sr-only"> (opens in a new tab)</span></Link> and the{" "}
      <Link href="/privacy" prefetch={false} target="_blank" className="text-brand underline">Privacy policy<span className="sr-only"> (opens in a new tab)</span></Link>
    </>
  );
}

const footerGroups = [
  { title: "Give", links: [["Find a charity", "/charities"], ["How it works", "/for-donors"], ["Questions", "/faq"], ["Your account", "/account"]] },
  { title: "Charities", links: [["For charities", "/for-charities"], ["List your charity", "/apply"], ["Charity sign in", "/login?next=%2Fcharity-admin"]] },
  { title: "Your privacy", links: [["Privacy policy", "/privacy"], ["Terms", "/terms"], ["Your information", "/account/data"]] },
] as const;

/** A person to reach from every page (fresh review, 25/11/2026: only the home page had a contact link). */
function FooterContact() {
  const email = legalConfig.supportEmail;
  const chat = whatsAppChat(legalConfig.supportWhatsApp);
  if (!email && !chat) return null;
  const link = "text-white underline underline-offset-4 hover:text-honey";
  return (
    <p className="max-w-[18rem] text-[15px] leading-relaxed text-white/70">
      Need a person?{" "}
      {email ? <a href={`mailto:${email}`} className={link}>{email}</a> : null}
      {email && chat ? " or WhatsApp " : chat ? "WhatsApp " : null}
      {chat ? <a href={chat} rel="noopener" className={`${link} whitespace-nowrap`}>{legalConfig.supportWhatsApp}</a> : null}
    </p>
  );
}

export function SiteFooter() {
  return (
    <footer className="relative mt-auto overflow-hidden bg-navy text-white print:hidden">
      {/* Kept clear of the words (unslop review, 01/12/2026): off the corner on wide screens, none on phones. */}
      <span aria-hidden className="pointer-events-none absolute -right-24 -top-24 hidden h-56 w-56 rounded-full bg-brand md:block" />
      <span aria-hidden className="pointer-events-none absolute right-[15rem] top-4 hidden h-4 w-4 rounded-full bg-coral md:block" />
      <div className="relative mx-auto grid max-w-[75rem] grid-cols-2 gap-x-6 gap-y-9 px-4 pb-8 pt-12 sm:grid-cols-3 sm:px-6 md:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))]">
        <div className="col-span-2 flex flex-col items-start gap-3 sm:col-span-3 md:col-span-1">
          <Link href="/" prefetch={false} aria-label="Givezy home" className="rounded-xl bg-white px-3 py-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-400.png" alt="Givezy" width={97} height={32} className="h-8 w-auto" />
          </Link>
          <p className="max-w-[18rem] text-[15px] leading-relaxed text-white/70">Good starts here. Give to checked South African charities and keep every gift in one place.</p>
          <FooterContact />
        </div>
        {footerGroups.map((g) => (
          <nav key={g.title} aria-label={g.title} className="flex flex-col gap-1">
            <h2 className="text-sm font-bold text-white!">{g.title}</h2>
            <ul className="flex flex-col text-[15px]">
              {g.links.map(([label, href]) => (
                <li key={href}>
                  <Link href={href} prefetch={false} className="inline-flex min-h-11 items-center text-white/70 underline-offset-4 transition-colors hover:text-white hover:underline">{label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="relative mx-auto max-w-[75rem] px-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-white/15 py-5 text-[13px] text-white/70">
        <p className="flex items-center gap-2">
          <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 stroke-honey">
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          Card details are handled by our payment provider. We never see or store them.
        </p>
        <p>© {new Date().getFullYear()} Givezy</p>
      </div>
      </div>
    </footer>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

/**
 * How anyone reaches a person: the support address and, since 25/11/2026, WhatsApp too (the journey walk-through
 * found failed-payment and help lines offered email only, while /delete-account offered both). Until there is an
 * address, a reply to our emails.
 */
export function SupportContact() {
  const email = legalConfig.supportEmail;
  const chat = whatsAppChat(legalConfig.supportWhatsApp);
  const whatsApp = chat && legalConfig.supportWhatsApp ? (
    <>WhatsApp <a href={chat} rel="noopener" className="whitespace-nowrap text-brand underline">{legalConfig.supportWhatsApp}</a></>
  ) : null;
  if (!email) return whatsApp ? <>reply to any email we&apos;ve sent you, or {whatsApp}</> : <>reply to any email we&apos;ve sent you</>;
  return (
    <>
      <a href={`mailto:${email}`} className="text-brand underline">{email}</a>
      {whatsApp ? <> or {whatsApp}</> : null}
    </>
  );
}

/**
 * A short table on a legal page (who gets what and why, how long we keep it), drawn as stacked rows so it reads at
 * 375px without scrolling sideways (09/12/2026).
 */
export function LegalRows({ rows }: { rows: { title: React.ReactNode; body: React.ReactNode; note?: React.ReactNode }[] }) {
  return (
    <dl className="divide-y divide-border overflow-hidden rounded-control border border-border">
      {rows.map((r, i) => (
        <div key={i} className="space-y-0.5 p-3">
          <dt className="font-semibold text-indigo">{r.title}</dt>
          <dd>{r.body}</dd>
          {r.note ? <dd className="text-muted">{r.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
