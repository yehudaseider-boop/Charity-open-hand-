import "server-only";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { DropProofsError, dropEmptyProofs } from "./gift-proof-store";

/**
 * Proof documents left with no gifts, every night (Yehuda 07/12/2026). A document that covers no gift any more supports
 * nothing and may show a donor's name or bank details, so it goes with its file. A removal of gifts (or Undo) removes
 * them for its charity, best effort (recorded-gifts-store.ts, dropEmptyProofsSafely); this finds any that were left, for
 * a charity that never removes gifts again.
 *
 * The same rule as the removal: each charity's empty documents are removed by `dropEmptyProofs`, which looks again
 * before deleting (a document and its links are saved together by one database call, so one being saved is never seen
 * empty). Short, as it shares the nightly job's minute: at most `maxCharities` charities a night, until `deadline`,
 * which is checked between documents too (one charity can hold many); the rest carry on the next night. Best effort per charity: one failing never stops the others. One audit entry per
 * charity where proof was removed, counts only. Quiet before the proof tables exist.
 */

export const MAX_CHARITIES_A_NIGHT = 10;
const PAGE = 500;

export type ProofSweepResult = { charities: number; proofsRemoved: number; failed: number; finished: boolean };

type Row = Record<string, unknown>;
const isMissing = (e: { code?: string; message?: string } | null | undefined) =>
  e?.code === "PGRST205" || e?.code === "42P01" || (/gift_proof/.test(e?.message ?? "") && /does not exist|schema cache/.test(e?.message ?? ""));

/** Throws only when the documents could not be read at all; the route tells Givezy then. */
export async function sweepEmptyProofs(deadline: number, maxCharities = MAX_CHARITIES_A_NIGHT): Promise<ProofSweepResult> {
  const db = createAdminClient();
  // The charities with empty documents, in the order found. How many each has is counted when they are deleted.
  const found = new Set<string>();
  let after = "00000000-0000-0000-0000-000000000000";
  let readAll = false;
  while (Date.now() < deadline && found.size <= maxCharities) {
    const { data, error } = await db.from("gift_proofs").select("id, charity_id, gift_proof_donations(donation_id)").gt("id", after).order("id").limit(PAGE);
    if (error) {
      if (isMissing(error)) return { charities: 0, proofsRemoved: 0, failed: 0, finished: true };
      throw error;
    }
    const rows = (data ?? []) as Row[];
    for (const p of rows) {
      if (((p.gift_proof_donations as Row[] | null) ?? []).length) continue;
      found.add(p.charity_id as string);
    }
    if (rows.length < PAGE) {
      readAll = true;
      break;
    }
    after = rows[rows.length - 1].id as string;
  }

  let charities = 0;
  let proofsRemoved = 0;
  let failed = 0;
  let reached = 0;
  let cutShort = false;
  for (const charityId of found) {
    if (reached >= maxCharities || Date.now() >= deadline) break;
    reached++;
    let removed = 0;
    let ok = true;
    try {
      // The deadline goes in too: a charity with many empty documents stops when time is up (review 07/12/2026).
      const r = await dropEmptyProofs(charityId, deadline);
      removed = r.removed;
      cutShort = !r.finished;
    } catch (e) {
      ok = false;
      failed++;
      // Some may have gone before it failed: they are still counted and audited below.
      if (e instanceof DropProofsError) removed = e.removed;
      console.error("[empty-proof-sweep] not removed; the next night tries again", e instanceof Error ? e.message : e);
    }
    if (ok) charities++;
    // What was deleted, not what the first look counted: some may have gone meanwhile, time ran out part-way, or it
    // failed part-way.
    proofsRemoved += removed;
    if (removed > 0) {
      // A failed record of it never stops the rest of tonight's charities (they were removed all the same).
      try {
        await logAudit({ actorUserId: null, action: "gift_proofs.empty_removed", entityType: "charity", entityId: charityId, details: { proofsRemoved: removed, by: "nightly" } });
      } catch (e) {
        console.error("[empty-proof-sweep] removed but not recorded", charityId, e instanceof Error ? e.message : e);
      }
    }
    if (cutShort) break;
  }
  return { charities, proofsRemoved, failed, finished: readAll && reached === found.size && !cutShort };
}

/** The alert's sentence when something failed; null when all went well (or there was nothing to do). Pure. */
export function proofSweepProblem(r: ProofSweepResult | { failed: true }): string | null {
  if (!("charities" in r)) {
    return "Proof documents left with no gifts could not be checked tonight. Nothing was removed and they are kept as they are; the next nightly run tries again.";
  }
  if (r.failed > 0) {
    const n = r.failed;
    return `Proof documents left with no gifts could not be removed for ${n} ${n === 1 ? "charity" : "charities"} tonight. They are kept as they are, nothing else changed, and the next nightly run tries again.`;
  }
  return null;
}
