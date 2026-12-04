import "server-only";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordedGiftNamesThem } from "@/lib/privacy/scrub-actions";

/**
 * Donor records left with nothing (review 04/12/2026). A gift a charity records without an email has a donor record of
 * its own (20261204000001): a name, phone and address, but no email or account to find it by. Once its gifts are gone
 * it is on no screen and no erasure can reach it, so it is deleted:
 * - when its gifts are removed (one gift, a whole import, or Undo), best effort: the removal itself never fails on it;
 * - and every night (/api/jobs/nightly), for any a removal could not finish.
 * Only a record with no email, no account, and no gift at any charity, monthly donation or s18A receipt (the tables
 * that must point at a donor record; the delete itself checks the email and account again, and the database refuses
 * it while one of those still points at it). The charity's notes, tags, follow-ups, thank-yous, receipt decisions and
 * places on appeals and journeys about it go with it (their links cascade). Once it is deleted, its name comes off the
 * charity's "recorded a gift" rows, as an erasure does.
 */

const UUID = /^[0-9a-f-]{36}$/i;
type Db = ReturnType<typeof createAdminClient>;
/** The tables whose rows keep a donor record (their links refuse its delete). */
const KEEPS_DONOR = ["donations", "recurring_donations", "s18a_receipts"] as const;

/** Of these donor records, the ones with no email, no account and nothing that keeps them. */
async function leftOver(db: Db, ids: string[]): Promise<string[]> {
  const { data: bare, error } = await db.from("donors").select("id").in("id", ids).is("email", null).is("user_id", null);
  if (error) throw error;
  const left = new Set((bare ?? []).map((d) => d.id as string));
  for (const table of KEEPS_DONOR) {
    if (!left.size) break;
    const { data: kept, error: keptError } = await db.from(table).select("donor_id").in("donor_id", [...left]);
    if (keptError) throw keptError;
    for (const k of kept ?? []) left.delete(k.donor_id as string);
  }
  return [...left];
}

/**
 * Delete these records, each only while it still has no email and no account. A record the database refuses (a gift
 * was added to it meanwhile) stays, and the rest still go. Returns the ids deleted. Exported for its database test.
 */
export async function deleteDonorsLeftBare(db: Db, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { data, error } = await db.from("donors").delete().in("id", ids).is("email", null).is("user_id", null).select("id");
  if (!error) return (data ?? []).map((d) => d.id as string);
  if (error.code !== "23503") throw error;
  const gone: string[] = [];
  for (const id of ids) {
    const one = await db.from("donors").delete().eq("id", id).is("email", null).is("user_id", null).select("id");
    if (one.error && one.error.code !== "23503") throw one.error;
    for (const d of one.data ?? []) gone.push(d.id as string);
  }
  return gone;
}

/**
 * Take the deleted donors' names off "recorded a gift" rows: by the donor record kept on the row (since 30/11/2026), in
 * any charity, and, for older rows without it, by the removed gifts in the row's undo (the same test as erasure).
 */
async function scrubNames(db: Db, donorIds: string[], fallback?: { charityId: string; giftIds: string[] }) {
  const donors = new Set(donorIds);
  const gifts = new Set(fallback?.giftIds ?? []);
  const rows: { id: unknown; details: unknown; undo?: unknown }[] = [];
  const { data: byDonor, error } = await db.from("charity_actions").select("id, details, undo").eq("kind", "gift_recorded").in("details->>donorId", donorIds);
  if (error) throw error;
  rows.push(...(byDonor ?? []));
  if (fallback && gifts.size) {
    for (let from = 0; ; from += 1000) {
      const { data, error: e } = await db
        .from("charity_actions")
        .select("id, details, undo")
        .eq("charity_id", fallback.charityId)
        .eq("kind", "gift_recorded")
        .is("details->>donorId", null)
        .order("id")
        .range(from, from + 999);
      if (e) throw e;
      rows.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
  }
  const seen = new Set<string>();
  for (const a of rows) {
    const id = a.id as string;
    if (seen.has(id) || !recordedGiftNamesThem(a, gifts, donors)) continue;
    seen.add(id);
    const { error: e } = await db.from("charity_actions").update({ details: { ...((a.details ?? {}) as Record<string, unknown>), name: "a donor" } }).eq("id", id);
    if (e) throw e;
  }
}

/**
 * After gifts were removed: delete the donor records they leave with nothing (only among those gifts' donors).
 * Throws on a database error; callers use `dropLeftOverDonorsSafely`. Returns how many records went.
 */
export async function dropLeftOverDonors(charityId: string, removed: { id: unknown; donor_id: unknown }[]): Promise<number> {
  const db = createAdminClient();
  const asked = [...new Set(removed.map((r) => r.donor_id).filter((id): id is string => typeof id === "string" && UUID.test(id)))];
  let dropped = 0;
  for (let i = 0; i < asked.length; i += 200) {
    const chunk = asked.slice(i, i + 200);
    const gone = await deleteDonorsLeftBare(db, await leftOver(db, chunk));
    if (!gone.length) continue;
    dropped += gone.length;
    // Only once the records are gone: a name is never taken off a row whose donor is still there.
    const goneSet = new Set(gone);
    const giftIds = removed.filter((r) => typeof r.id === "string" && goneSet.has(r.donor_id as string)).map((r) => r.id as string);
    await scrubNames(db, gone, { charityId, giftIds });
  }
  return dropped;
}

/**
 * The same, never failing the removal it follows (the gifts are already gone by then). A failure is logged, and the
 * nightly sweep deletes what was left. Returns how many went, or null when it could not finish.
 */
export async function dropLeftOverDonorsSafely(charityId: string, removed: { id: unknown; donor_id: unknown }[]): Promise<number | null> {
  try {
    return await dropLeftOverDonors(charityId, removed);
  } catch (e) {
    console.error("[left-over-donors] not finished; the nightly sweep tries again", e instanceof Error ? e.message : e);
    return null;
  }
}

export type SweepResult = { removed: number; finished: boolean };

/**
 * Every night: delete every donor record with no email, no account and nothing that keeps it (any a removal could
 * not finish). Read in pages of 500 by id, until `deadline` (a time in ms). One audit entry, counts only.
 */
export async function sweepLeftOverDonors(deadline: number): Promise<SweepResult> {
  const db = createAdminClient();
  let removed = 0;
  let after = "00000000-0000-0000-0000-000000000000";
  let finished = false;
  while (Date.now() < deadline) {
    const { data, error } = await db.from("donors").select("id").is("email", null).is("user_id", null).gt("id", after).order("id").limit(500);
    if (error) throw error;
    const ids = (data ?? []).map((d) => d.id as string);
    if (!ids.length) {
      finished = true;
      break;
    }
    after = ids[ids.length - 1];
    for (let i = 0; i < ids.length; i += 200) {
      const gone = await deleteDonorsLeftBare(db, await leftOver(db, ids.slice(i, i + 200)));
      if (gone.length) {
        removed += gone.length;
        await scrubNames(db, gone);
      }
    }
    if (ids.length < 500) {
      finished = true;
      break;
    }
  }
  if (removed) await logAudit({ actorUserId: null, action: "privacy.left_over_donors_removed", entityType: "donor", entityId: null, details: { donorsRemoved: removed, finished } });
  return { removed, finished };
}
