import Link from "next/link";
import { blueAction } from "@/components/dash";
import { proofWaitingMessage } from "@/lib/charity/gift-proof";
import { countWaitingForProof, proofsSwitchedOn } from "@/lib/charity/gift-proof-store";
import { viewerCan } from "@/lib/charity/team";

/**
 * Where the charity manages receipts and recorded gifts (02/12/2026): how many of its gifts recorded by hand wait for
 * proof before they can go on s18A receipts, with the way to add it. Only for roles that may record gifts. Nothing
 * when none wait; a plain line when it can't be read, never silence about held gifts.
 */
export async function ProofWaitingNotice({ charityId }: { charityId: string }) {
  // Asked together, not one after the other (review 05/12/2026); the count is shown only to a role that may see it.
  const [can, n] = await Promise.all([viewerCan(charityId, "gifts"), countWaitingForProof(charityId)]);
  if (!can) return null;
  const href = `/charity-admin/${charityId}/donations/proof`;
  if (n === null) {
    const on = await proofsSwitchedOn().catch(() => true);
    return (
      <p role="status" className="rounded-control bg-warning-soft p-3 text-sm text-warning">
        {on
          ? <>We couldn&apos;t check which gifts you recorded by hand still need proof just now. Refresh the page to try again, or <Link href={href} className="font-semibold underline underline-offset-4">open the proof page</Link>.</>
          : "Gifts you recorded by hand need proof before they go on s18A receipts. Adding proof isn't switched on yet, so they wait for now. Nothing else changes."}
      </p>
    );
  }
  if (!n) return null;
  return (
    <section aria-label="Gifts waiting for proof" className="flex flex-wrap items-center justify-between gap-3 rounded-card border-2 border-honey bg-honey-soft p-4 text-sm">
      <div className="min-w-0 space-y-1">
        <p className="font-semibold text-navy">{proofWaitingMessage(n)}</p>
        <p className="text-muted">
          A gift you record by hand needs proof that the money came in, such as a deposit slip or bank statement line, before it goes on an s18A receipt.
          This includes gifts recorded before proof was needed.
        </p>
      </div>
      <Link href={href} className={`${blueAction} shrink-0`}>
        Add proof
      </Link>
    </section>
  );
}
