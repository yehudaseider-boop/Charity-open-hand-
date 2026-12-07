import "server-only";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { journeyPicturePathOk } from "./journey";
import { isMissingColumn } from "./video";

/**
 * Journey pictures nothing uses, every night (Yehuda 07/12/2026). A picture uploaded for a journey email but never
 * saved, or later removed or replaced, stays public at its unguessable address in the charity's folder
 * (charity-public/<charity id>/journey-<uuid>.<ext>). This deletes such files, and only those it can show are unused:
 *
 * - its name is one the website made (journeyPicturePathOk), in this charity's own folder; logos, covers and photos
 *   (replaced ones too) are never touched;
 * - it is at least 7 days old (MIN_AGE_DAYS), long past Undo's 30 minutes and an editor left open for a while;
 * - no email of any of the charity's journeys has it (charity_journey_steps: every saved and scheduled email; there are
 *   no saved drafts, the editor keeps those on the page);
 * - no recorded dashboard action mentions it (charity_actions, kept 30 days: Undo puts a journey's emails back from
 *   there, pictures included);
 * - and no journey email that went, or may have gone, carried it. A sent email still loads its picture from that
 *   address in the donor's inbox. Since 07/12/2026 the send log names each email's picture (sentPictures): one a send
 *   names is kept. Older sends, and any logged before migration 20261207000003 ran, don't say; an email can only have
 *   had a picture that existed when it went, so a picture uploaded after the charity's latest such email (with an hour
 *   to spare) is in no inbox, and any older one is kept. Both are counted as "keptMaybeSent". The send log keeps every
 *   email that went or may have gone ('sending', 'sent', 'unknown'); a row is only taken out when the email definitely
 *   didn't go, or with the donor's place on the journey when their details are erased (then an email only they had
 *   can no longer be tied to anyone, and its picture may go).
 *
 * Anything it can't read or prove keeps the files: a charity whose folder, journeys, actions or sends can't be read is
 * counted as failed and nothing of it is deleted. Short, as it shares the nightly job's minute: at most `maxCharities`
 * folders a night, in turn (the starting place moves on each night, so every charity comes round), until `deadline`.
 * One audit entry per charity where pictures were deleted, counts only. Service role only.
 */

export const MAX_CHARITIES_A_NIGHT = 25;
export const MIN_AGE_DAYS = 7;
const DAY_MS = 86_400_000;
/** A picture uploaded within this long before the latest journey email is treated as maybe in it (clock slack). */
const SEND_MARGIN_MS = 3_600_000;
const BUCKET = "charity-public";
const PAGE = 1_000;
const FOLDER_PAGE = 100;
/** More files than this in one folder: the rest wait for another night. */
const MAX_FILES_A_FOLDER = 1_000;
/** More recorded actions than this (30 days' worth) can't all be checked: the charity's pictures are kept. */
// The database returns at most 1 000 rows a read (max_rows in supabase/config.toml), so a read that comes back full
// can't prove a picture is free: that charity keeps everything that night (review 07/12/2026: a limit of 5 000 never
// tripped, and the 1 000 rows read were in no set order).
const MAX_ACTIONS = 1_000;
const REMOVE_BATCH = 100;
/** Pictures looked up together in the send log (their names go in the request's address). */
const NAMED_BATCH = 50;

export type PictureSweepResult = { charities: number; picturesRemoved: number; keptMaybeSent: number; failed: number; finished: boolean };

type Db = ReturnType<typeof createAdminClient>;
type Row = Record<string, unknown>;

/** Deleting failed part-way: how many had gone before. */
class RemoveError extends Error {
  constructor(
    message: string,
    readonly removed: number,
  ) {
    super(message);
  }
}

/** The later of a stored file's created and updated times, or null when neither can be read (then it is kept). */
function fileTime(f: { created_at?: string | null; updated_at?: string | null }): number | null {
  const times = [f.created_at, f.updated_at].map((t) => (t ? Date.parse(t) : NaN)).filter((t) => Number.isFinite(t));
  return times.length ? Math.max(...times) : null;
}

/** Every charity id, in order, and whether all were read before the deadline. Throws when they can't be read. */
async function charityIds(db: Db, deadline: number): Promise<{ ids: string[]; complete: boolean }> {
  const ids: string[] = [];
  let after = "00000000-0000-0000-0000-000000000000";
  while (Date.now() < deadline) {
    const { data, error } = await db.from("charities").select("id").gt("id", after).order("id").limit(PAGE);
    if (error) throw error;
    const rows = (data ?? []) as Row[];
    for (const r of rows) ids.push(String(r.id).toLowerCase());
    if (rows.length < PAGE) return { ids, complete: true };
    after = rows[rows.length - 1].id as string;
  }
  return { ids, complete: false };
}

/** Where tonight starts: moves on by a night's worth each day, so every charity comes round in turn. Pure. */
export function startingPlace(count: number, now: Date, perNight: number): number {
  if (count <= 0) return 0;
  return (Math.floor(now.getTime() / DAY_MS) * Math.max(1, perNight)) % count;
}

/** The journey pictures in one charity's folder old enough to look at, with their times. Throws when it can't list. */
async function oldPictures(db: Db, charityId: string, now: number, deadline: number): Promise<{ path: string; at: number }[]> {
  const out: { path: string; at: number }[] = [];
  for (let offset = 0; offset < MAX_FILES_A_FOLDER && Date.now() < deadline; offset += FOLDER_PAGE) {
    const { data, error } = await db.storage
      .from(BUCKET)
      .list(charityId, { limit: FOLDER_PAGE, offset, search: "journey-", sortBy: { column: "name", order: "asc" } }, { signal: AbortSignal.timeout(Math.max(1_000, Math.min(10_000, deadline - Date.now()))) });
    if (error) throw error;
    const files = data ?? [];
    for (const f of files) {
      if (!f.id) continue; // a folder
      const path = `${charityId}/${f.name}`;
      if (!journeyPicturePathOk(charityId, path)) continue;
      const at = fileTime(f);
      if (at === null || now - at < MIN_AGE_DAYS * DAY_MS) continue;
      out.push({ path, at });
    }
    if (files.length < FOLDER_PAGE) break;
  }
  return out;
}

/**
 * Which of these pictures a journey email may have carried. Each send logged since 07/12/2026 names its picture
 * (charity_journey_sends.image_path, '' for none, migration 20261207000003): a picture a send names is in an inbox.
 * A send that names none (null: logged before that, or before the migration ran) may have carried any picture that
 * existed when it went, so `lastUnrecorded` is the latest such send's time: every picture uploaded before it (with the
 * hour's slack) is kept. Before the migration has run every send is one of those. Throws when anything can't be read.
 */
async function sentPictures(db: Db, charityId: string, paths: string[], deadline: number): Promise<{ named: Set<string>; lastUnrecorded: number | null }> {
  const sends = () => db.from("charity_journey_sends").select("created_at").eq("charity_id", charityId);
  let latest = await sends().is("image_path", null).order("created_at", { ascending: false }).limit(1);
  const recorded = !(latest.error && isMissingColumn(latest.error));
  if (!recorded) latest = await sends().order("created_at", { ascending: false }).limit(1);
  if (latest.error) throw latest.error;
  const row = ((latest.data ?? []) as Row[])[0];
  let lastUnrecorded: number | null = null;
  if (row) {
    lastUnrecorded = Date.parse(String(row.created_at ?? ""));
    if (!Number.isFinite(lastUnrecorded)) throw new Error("journey send time unreadable");
  }

  const named = new Set<string>();
  if (!recorded) return { named, lastUnrecorded };
  // Many sends can name one picture (one per donor) and a read returns at most PAGE rows, so each batch is read again
  // for the pictures not yet found until a read comes back short: then none of the rest is named.
  for (let i = 0; i < paths.length; i += NAMED_BATCH) {
    let left = paths.slice(i, i + NAMED_BATCH);
    while (left.length) {
      if (Date.now() >= deadline) throw new Error("out of time checking sent pictures");
      const { data, error } = await db.from("charity_journey_sends").select("image_path").eq("charity_id", charityId).in("image_path", left).limit(PAGE);
      if (error) throw error;
      const rows = (data ?? []) as Row[];
      for (const r of rows) named.add(String(r.image_path ?? "").toLowerCase());
      if (rows.length < PAGE) break;
      const before = left.length;
      left = left.filter((p) => !named.has(p.toLowerCase()));
      if (left.length === before) throw new Error("sent pictures unreadable");
    }
  }
  return { named, lastUnrecorded };
}

/** One charity: deletes its unused old journey pictures. Throws (RemoveError once some went) when anything fails. */
async function sweepCharity(db: Db, charityId: string, now: number, deadline: number): Promise<{ removed: number; keptMaybeSent: number }> {
  const candidates = await oldPictures(db, charityId, now, deadline);
  if (!candidates.length) return { removed: 0, keptMaybeSent: 0 };

  // 1. Every email of every journey of this charity: saved, switched on or off, waiting to send.
  //    A read returns at most PAGE rows (the database's own limit too), so they are read a page at a time until a page
  //    comes back short: a picture on a step that wasn't read would otherwise look unused (review 07/12/2026). Each page
  //    starts after the last email read (by journey and place, not by counting rows), so a journey saved between two
  //    pages can't shift an email past the read.
  const used = new Set<string>();
  let after: { journey: string; position: number } | null = null;
  for (;;) {
    if (Date.now() >= deadline) throw new Error("out of time reading journey emails");
    let q = db
      .from("charity_journey_steps")
      .select("journey_id, position, image_path")
      .eq("charity_id", charityId)
      .not("image_path", "is", null);
    if (after) {
      if (!/^[0-9a-f-]{36}$/i.test(after.journey) || !Number.isInteger(after.position)) throw new Error("journey email key unreadable");
      q = q.or(`journey_id.gt.${after.journey},and(journey_id.eq.${after.journey},position.gt.${after.position})`);
    }
    const steps = await q.order("journey_id").order("position").limit(PAGE);
    if (steps.error) throw steps.error;
    const rows = (steps.data ?? []) as Row[];
    for (const r of rows) used.add(String(r.image_path ?? "").toLowerCase());
    if (rows.length < PAGE) break;
    const last = rows[rows.length - 1];
    after = { journey: String(last.journey_id ?? ""), position: Number(last.position) };
  }

  // 2. Recorded actions Undo can use (a journey's emails before and after a save), in any form: the file's name
  //    anywhere in one keeps it.
  const actions = await db.from("charity_actions").select("undo, details").eq("charity_id", charityId).order("created_at", { ascending: false }).limit(MAX_ACTIONS);
  if (actions.error) throw actions.error;
  const actionRows = (actions.data ?? []) as Row[];
  if (actionRows.length >= MAX_ACTIONS) throw new Error("too many recorded actions to check");
  const recorded = actionRows.map((r) => JSON.stringify([r.undo ?? null, r.details ?? null]).toLowerCase());

  // 3. Journey emails that went or may have gone, that may carry one of these pictures (sentPictures).
  const sent = await sentPictures(db, charityId, candidates.map((c) => c.path), deadline);

  const doomed: string[] = [];
  let keptMaybeSent = 0;
  for (const c of candidates) {
    const path = c.path.toLowerCase();
    if (used.has(path)) continue;
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (recorded.some((r) => r.includes(name))) continue;
    if (sent.named.has(path) || (sent.lastUnrecorded !== null && sent.lastUnrecorded >= c.at - SEND_MARGIN_MS)) {
      keptMaybeSent++;
      continue;
    }
    doomed.push(c.path);
  }

  let removed = 0;
  for (let i = 0; i < doomed.length; i += REMOVE_BATCH) {
    if (Date.now() >= deadline) break;
    const { data, error } = await db.storage.from(BUCKET).remove(doomed.slice(i, i + REMOVE_BATCH));
    if (error) throw new RemoveError(error.message, removed);
    removed += (data ?? []).length;
  }
  return { removed, keptMaybeSent };
}

/** Throws only when the charities could not be read at all; the route tells Givezy then. */
export async function sweepJourneyPictures(deadline: number, maxCharities = MAX_CHARITIES_A_NIGHT, now = new Date()): Promise<PictureSweepResult> {
  const db = createAdminClient();
  const { ids, complete } = await charityIds(db, deadline);
  const start = startingPlace(ids.length, now, maxCharities);
  const tonight = Array.from({ length: Math.min(ids.length, maxCharities) }, (_, i) => ids[(start + i) % ids.length]);

  let charities = 0;
  let picturesRemoved = 0;
  let keptMaybeSent = 0;
  let failed = 0;
  let reached = 0;
  for (const charityId of tonight) {
    if (Date.now() >= deadline) break;
    reached++;
    let removed = 0;
    try {
      const r = await sweepCharity(db, charityId, now.getTime(), deadline);
      removed = r.removed;
      keptMaybeSent += r.keptMaybeSent;
      charities++;
    } catch (e) {
      failed++;
      // Some may have gone before it failed: they are still counted and audited below.
      if (e instanceof RemoveError) removed = e.removed;
      console.error("[journey-picture-sweep] kept; the next night tries again", e instanceof Error ? e.message : e);
    }
    picturesRemoved += removed;
    if (removed > 0) {
      try {
        await logAudit({ actorUserId: null, action: "charity.journey_pictures_removed", entityType: "charity", entityId: charityId, details: { picturesRemoved: removed, by: "nightly" } });
      } catch (e) {
        console.error("[journey-picture-sweep] audit not written", e instanceof Error ? e.message : e);
      }
    }
  }
  return { charities, picturesRemoved, keptMaybeSent, failed, finished: complete && reached === ids.length };
}

/** The alert's sentence when something failed; null when all went well (or there was nothing to do). Pure. */
export function pictureSweepProblem(r: PictureSweepResult | { failed: true }): string | null {
  if (!("charities" in r)) {
    return "Unused journey pictures could not be checked tonight. Nothing was removed and they are kept as they are; the next nightly run tries again.";
  }
  if (r.failed > 0) {
    const n = r.failed;
    return `Unused journey pictures could not be checked or removed for ${n} ${n === 1 ? "charity" : "charities"} tonight. They are kept as they are, nothing else changed, and the next nightly run tries again.`;
  }
  return null;
}
