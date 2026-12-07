import { SupportContact } from "@/components/legal";

/** The error card's buttons: the blue "Try again" and the outlined way on (usually "Go to the home page"). */
export const errorPanelPrimary = "pressable inline-flex min-h-12 items-center rounded-[1.125rem] bg-brand px-5 font-bold text-white";
export const errorPanelSecondary = "inline-flex min-h-12 items-center rounded-[1.125rem] border-2 border-outline bg-surface px-5 font-bold text-brand hover:border-brand";

/**
 * The website's one "that didn't work" card (states sweep, 02/12/2026): the site's error page, the charities list's
 * error, the last-resort page and Page not found all use it, so a donor sees one way of saying it. What went wrong,
 * a person to reach (with the reference to quote, when there is one) and the way on.
 */
export function ErrorPanel({ title, children, actions, reference, help = "If it keeps happening:", alert = true, petal, pointer }: {
  title: string;
  /** A petal above the heading (proposal, 07/12/2026): only on the whole-page error and Page not found. */
  petal?: React.ReactNode;
  /** Page not found: the petal that shrugs, then points down at the way on, so it sits just above the buttons. */
  pointer?: React.ReactNode;
  children: React.ReactNode;
  actions: React.ReactNode;
  reference?: string;
  help?: string;
  alert?: boolean;
}) {
  return (
    <div role={alert ? "alert" : undefined} className="relative isolate flex flex-col items-start gap-3 overflow-hidden rounded-[1.5rem] bg-honey-soft p-6 sm:p-8">
      <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 -z-10 h-32 w-32 rounded-full bg-peach" />
      {petal ? <div className="mb-1">{petal}</div> : null}
      <h1 className="font-display text-[clamp(1.75rem,4vw,2.5rem)] leading-tight">{title}</h1>
      <p className="max-w-[36rem] text-muted">{children}</p>
      <p className="max-w-[36rem] text-sm text-muted">
        {help} <SupportContact />{reference ? `, and quote reference ${reference}` : ""}.
      </p>
      {pointer ? <div className="pt-2">{pointer}</div> : null}
      <div className="flex flex-wrap gap-3 pt-1">{actions}</div>
    </div>
  );
}
