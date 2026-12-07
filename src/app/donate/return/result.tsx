import { ConfettiBurst } from "@/components/confetti-burst";
import { PaidPing } from "@/components/paid-ping";

/**
 * The page's one card, the same for every outcome (style guide: done, waiting, wrong). A paid gift gets the
 * gift-confirmed heart (the monthly heart for a monthly donation; placement map, 06/12/2026) and the amount in large type; a failed one a calm card icon (the words carry it, never a red
 * headline); waiting a soft clock. Also the loading state's card, so the wait looks like the page it becomes.
 */
export function Result({ tone, title, lead, monthly = false, children }: { tone: "paid" | "failed" | "wait" | "neutral" | "expired"; title: string; lead?: React.ReactNode; monthly?: boolean; children: React.ReactNode }) {
  return (
    <section className="relative mx-auto mt-2 max-w-xl overflow-hidden rounded-[2rem] border-2 border-border bg-surface p-6 shadow-[0_24px_48px_rgba(9,37,119,0.08)] sm:mt-6 sm:p-9">
      {tone === "paid" ? <ConfettiBurst /> : null}
      {tone === "paid" ? (
        <PaidPing character={monthly ? "heart-monthly" : "heart-gift-confirmed"} />
      ) : tone === "wait" ? (
        <span aria-hidden className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-honey-soft">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-brand">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
        </span>
      ) : tone === "expired" ? (
        <span aria-hidden className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-honey-soft">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" className="stroke-brand">
            <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
            <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2" />
          </svg>
        </span>
      ) : tone === "failed" ? (
        <span aria-hidden className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-soft">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" className="stroke-danger">
            <rect x="3" y="6" width="18" height="12" rx="2.5" />
            <path d="M3 10h18M7 15h3" />
          </svg>
        </span>
      ) : null}
      <h1 className="relative text-[clamp(1.875rem,5vw,2.5rem)] leading-[1.05]">{title}</h1>
      {lead ? <p className="mt-1 font-display text-[clamp(1.375rem,4vw,1.75rem)] font-bold leading-snug text-navy">{lead}</p> : null}
      <div className="relative mt-4 space-y-1 [&>p]:leading-relaxed">{children}</div>
    </section>
  );
}
