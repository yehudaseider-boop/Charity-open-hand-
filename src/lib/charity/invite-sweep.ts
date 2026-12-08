import "server-only";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Charity invitations nobody used, deleted 90 days after they expired (Yehuda 07/12/2026, decision 19, "Charity
 * invitations and POPIA"). An invitation keeps the invited contact's email address; once it can no longer be used
 * (30 days, src/lib/charity/invites.ts) and 90 more days have passed, it is deleted every night (/api/jobs/nightly).
 * A used invitation stays: it shows in Admin which charity it started. Its email address was replaced when the link was
 * used (security check of 08/12/2026, invites.ts claimInvite); the charity's own contact is kept with the charity.
 *
 * Short, as it shares the nightly job's minute: pages of PAGE, until `deadline`; the rest go the next night. The delete
 * checks again that each one is still unused and long expired. One count-only audit entry (no names or addresses).
 */

export const KEEP_EXPIRED_INVITES_DAYS = 90;
const DAY = 86_400_000;
const PAGE = 500;

/**
 * `pageFailed`: a page failed after earlier ones were deleted (the rest are kept for the next night).
 * `notLogged`: invitations were deleted but the audit entry could not be written.
 */
export type InviteSweepResult = { removed: number; finished: boolean; pageFailed?: boolean; notLogged?: boolean };

/** The moment before which an unused invitation's expiry makes it due for deletion. Pure. */
export function inviteCutoff(now: Date): string {
  return new Date(now.getTime() - KEEP_EXPIRED_INVITES_DAYS * DAY).toISOString();
}

/**
 * Throws only when nothing could be deleted because the invitations could not be read or deleted at all; the route
 * tells Givezy then. A later page failing, or the audit entry failing, is reported in the result instead.
 */
export async function sweepExpiredInvites(deadline: number, now = new Date()): Promise<InviteSweepResult> {
  const db = createAdminClient();
  const cutoff = inviteCutoff(now);
  let removed = 0;
  let finished = false;
  let pageFailed = false;
  try {
    while (Date.now() < deadline) {
      const { data, error } = await db.from("charity_invites").select("id").is("used_at", null).lt("expires_at", cutoff).order("expires_at").order("id").limit(PAGE);
      if (error) throw error;
      const ids = (data ?? []).map((r) => r.id as string);
      if (!ids.length) {
        finished = true;
        break;
      }
      // Checked again as it is deleted: one used in between stays.
      const { data: gone, error: deleteError } = await db.from("charity_invites").delete().in("id", ids).is("used_at", null).lt("expires_at", cutoff).select("id");
      if (deleteError) throw deleteError;
      removed += gone?.length ?? 0;
      if (ids.length < PAGE) {
        finished = true;
        break;
      }
    }
  } catch (e) {
    if (!removed) throw e;
    // Some were deleted before this page failed: those are logged below, the rest are kept for the next night.
    console.error("[invite sweep] a later page failed", e instanceof Error ? e.message : e);
    pageFailed = true;
  }
  let notLogged = false;
  if (removed) {
    // On its own: a failed audit write must not hide that invitations were deleted.
    try {
      await logAudit({ actorUserId: null, action: "privacy.expired_invites_removed", entityType: "charity_invite", entityId: null, details: { invitesRemoved: removed, by: "nightly" } });
    } catch (e) {
      console.error("[invite sweep] audit entry failed", e instanceof Error ? e.message : e);
      notLogged = true;
    }
  }
  return { removed, finished, ...(pageFailed ? { pageFailed } : {}), ...(notLogged ? { notLogged } : {}) };
}


/** The alert's sentences when the sweep failed in any part; null when all went well (or there was nothing to do). Pure. */
export function inviteSweepProblem(r: InviteSweepResult | { failed: true }): string | null {
  if (!("removed" in r)) {
    return `Charity invitations unused for ${KEEP_EXPIRED_INVITES_DAYS} days after they expired could not be deleted tonight. They are kept as they are; the next nightly run tries again.`;
  }
  const lines: string[] = [];
  if (r.pageFailed) lines.push(`Some unused charity invitations were deleted tonight (${r.removed}), then the rest could not be: the rest are kept, and the next nightly run tries again.`);
  if (r.notLogged) {
    lines.push(r.removed === 1 ? "1 unused charity invitation was deleted tonight but not logged in the audit log." : `${r.removed} unused charity invitations were deleted tonight but not logged in the audit log.`);
  }
  return lines.length ? lines.join(" ") : null;
}
