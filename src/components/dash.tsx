import Link from "next/link";
import { glow } from "@/components/card";
import { Character, type CharacterName } from "@/components/character";
import { SupportContact } from "@/components/legal";

/**
 * The charity dashboard's building blocks (29/10/2026), so every page has the same header, buttons, tabs,
 * tables and rows as the Overview. Server-safe: no browser code here.
 */

/** A page's title, one line about it, and its buttons. `back` is the way up, for detail pages. */
export function PageHeader({ title, intro, actions, back }: { title: React.ReactNode; intro?: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode }) {
  return (
    <div className="space-y-2">
      {/* The back link keeps its small look; the 44 px tap area overlaps the space around it. */}
      {back ? <div className="text-sm [&>a]:-my-3 [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">{back}</div> : null}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-bold text-indigo [overflow-wrap:anywhere]">{title}</h1>
          {intro ? <div className="mt-1 max-w-2xl text-sm text-muted">{intro}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

const actionBase = "inline-flex min-h-11 items-center gap-2 rounded-control px-4 text-sm font-semibold transition";
/** Classes for a secondary action (white, blue text, blue edge on hover), for a <Link>, <a> or <button>. */
export const secondaryAction = `${actionBase} border-2 border-outline bg-surface text-brand hover:border-brand focus-visible:border-brand`;
/** Classes for the page's one main action: orange, ink text, a pressable edge. Use once per page at most. */
export const primaryAction = `${actionBase} pressable bg-coral px-5 font-bold text-navy`;
/** Classes for a blue action (forms' submit buttons and the like). */
export const blueAction = `${actionBase} pressable bg-brand text-brand-contrast`;

/** A button-like link. `primary` is the orange call to action; `download` is for files (a plain <a>, so the browser downloads it). */
export function ActionLink({ href, children, primary = false, download = false }: { href: string; children: React.ReactNode; primary?: boolean; download?: boolean }) {
  const cls = primary ? primaryAction : secondaryAction;
  return download ? <a href={href} className={cls}>{children}</a> : <Link href={href} className={cls}>{children}</Link>;
}

/** Pill tabs that are links (status filters, sub-pages). The current one is blue and marked for screen readers. */
export function Tabs({ label, items }: { label: string; items: { href: string; label: React.ReactNode; active: boolean; count?: number }[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-x-1.5 gap-y-2">
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={`hit inline-flex min-h-9 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-semibold transition ${t.active ? "border-brand bg-brand text-white" : "border-outline bg-surface text-muted hover:border-brand hover:text-brand"}`}
        >
          {t.label}
          {t.count !== undefined ? <span className={`rounded-full px-1.5 text-xs tabular-nums ${t.active ? "bg-white/20" : "bg-honey-soft"}`}>{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** Classes for text boxes and menus, so every field looks the same. */
export const field = "min-h-11 rounded-control border-2 border-outline bg-surface px-3 text-sm text-navy placeholder:text-muted focus:border-brand";

/** Classes for a table in a card: header, rows that light up, cells. Wrap the <table> in `table.wrap` so it scrolls on a phone. */
export const table = {
  wrap: "-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6",
  table: "w-full border-collapse text-sm",
  headRow: "whitespace-nowrap border-b-2 border-border text-left text-xs font-semibold text-muted",
  th: "pb-2 pr-3 font-semibold",
  row: "group border-b border-border transition last:border-0 hover:bg-honey-soft focus-within:bg-honey-soft",
  td: "py-2.5 pr-3 align-middle",
  num: "py-2.5 text-right font-semibold tabular-nums",
} as const;

/**
 * The box a wide table scrolls sideways in on a phone. It can take keyboard focus (so the arrow keys scroll it)
 * and is named for screen readers, as a scrolling region must be. Use it instead of a bare `table.wrap` div.
 */
export function TableScroll({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={`${table.wrap} rounded-control focus-visible:outline-offset-[-3px]`} tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}

/** Classes for one line of a list that opens something: lights up under the pointer, the whole line is the link. */
export const rowLink = "group -mx-2 flex items-center justify-between gap-3 rounded-control px-2 py-2 transition hover:bg-honey-soft focus-visible:bg-honey-soft";

/** A small figure box. With `href` the whole box opens its detail and lights up. */
export function MiniStat({ label, value, note, href, strong = false }: { label: string; value: React.ReactNode; note?: React.ReactNode; href?: string; strong?: boolean }) {
  const cls = `block rounded-card border-2 p-4 ${strong ? "border-brand bg-brand text-white" : "border-border bg-surface"} ${href ? glow : ""}`;
  const body = (
    <>
      <p className={`text-sm font-semibold ${strong ? "text-white/85" : "text-muted"}`}>{label}</p>
      <p className="mt-1 whitespace-nowrap font-display text-2xl font-extrabold leading-tight tabular-nums">{value}</p>
      {note ? <p className={`mt-0.5 text-sm ${strong ? "text-white/85" : "text-muted"}`}>{note}</p> : null}
    </>
  );
  return href ? <Link href={href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
}

/** What an empty list says: what will appear here, and the one thing to do about it. */
export function EmptyState({ title, children, action, art }: { title: string; children?: React.ReactNode; action?: React.ReactNode; art?: CharacterName }) {
  return (
    <div className="rounded-card border-2 border-dashed border-honey bg-honey-soft/60 p-6 text-center">
      {art ? <Character name={art} className="mx-auto mb-3 w-24" /> : null}
      <p className="font-display text-lg font-bold text-indigo">{title}</p>
      {children ? <div className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</div> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

/**
 * A dashboard page or list that couldn't load (states sweep, 02/12/2026: four pages each wrote their own): what
 * happened, that nothing was changed, Try again, the way back, and a person to reach. `retry` is for the error page,
 * which retries in place; `retryHref` reopens the page.
 */
export function LoadError({ title, children, retry, retryHref, back, heading = "h2", art }: {
  title: string;
  /** A Givezy petal beside the words (the dashboard's error page, 06/12/2026). */
  art?: CharacterName;
  children?: React.ReactNode;
  retry?: () => void;
  retryHref?: string;
  back: { href: string; label: string };
  heading?: "h1" | "h2";
}) {
  const H = heading;
  return (
    <section role="alert" className="space-y-3 rounded-card border-2 border-border bg-surface p-5 sm:p-6">
      {art ? <Character name={art} className="w-24" /> : null}
      <H className="font-display text-xl font-bold text-indigo sm:text-2xl">{title}</H>
      <p className="text-sm text-navy">{children ?? <>Nothing was changed. It&apos;s usually a dropped connection: try again in a moment.</>}</p>
      <div className="flex flex-wrap items-center gap-2">
        {retry ? <button type="button" onClick={() => retry()} className={blueAction}>Try again</button> : null}
        {retryHref ? <a href={retryHref} className={blueAction}>Try again</a> : null}
        <Link href={back.href} className={secondaryAction}>{back.label}</Link>
      </div>
      <p className="text-xs text-muted">If it keeps happening: <SupportContact />.</p>
    </section>
  );
}
