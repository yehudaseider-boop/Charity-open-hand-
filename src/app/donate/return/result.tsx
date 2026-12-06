import { ConfettiBurst } from "@/components/confetti-burst";
import { Character } from "@/components/character";
import { PaidPing } from "@/components/paid-ping";

/**
 * The page's one card, the same for every outcome (style guide: done, waiting, wrong). Each outcome has its Givezy
 * character (placement map, Yehuda 06/12/2026): a paid gift the gift-confirmed heart (the monthly heart for a monthly
 * donation) with the amount in large type; waiting the loading petal; a failed payment the calm error petal (the words
 * carry it, never a red headline); an expired link, a refund or a donation not found the help petal. Also the loading
 * state's card, so the wait looks like the page it becomes.
 */
export function Result({ tone, title, lead, monthly = false, children }: { tone: "paid" | "failed" | "wait" | "neutral" | "expired"; title: string; lead?: React.ReactNode; monthly?: boolean; children: React.ReactNode }) {
  return (
    <section className="relative mx-auto mt-2 max-w-xl overflow-hidden rounded-[2rem] border-2 border-border bg-surface p-6 shadow-[0_24px_48px_rgba(9,37,119,0.08)] sm:mt-6 sm:p-9">
      {tone === "paid" ? <ConfettiBurst /> : null}
      {tone === "paid" ? (
        <PaidPing character={monthly ? "heart-monthly" : "heart-gift-confirmed"} />
      ) : (
        <Character
          name={tone === "wait" ? "petal-loading" : tone === "failed" ? "petal-error" : "petal-help"}
          className="mb-4 w-28 sm:w-32"
        />
      )}
      <h1 className="relative text-[clamp(1.875rem,5vw,2.5rem)] leading-[1.05]">{title}</h1>
      {lead ? <p className="mt-1 font-display text-[clamp(1.375rem,4vw,1.75rem)] font-bold leading-snug text-navy">{lead}</p> : null}
      <div className="relative mt-4 space-y-1 [&>p]:leading-relaxed">{children}</div>
    </section>
  );
}
