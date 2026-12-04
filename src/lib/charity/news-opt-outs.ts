import "server-only";
import { randomUUID } from "node:crypto";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { EMAIL_HASH_VERSION, emailHashesToMatch, keyedFromStored, storedEmailHash } from "@/lib/email-fingerprint";

/**
 * The charities whose news and appeals this signed-in person turned off, under any address they have used with us:
 * their sign-in address, the address on their donor records, and every address typed at their checkouts. Opt-outs
 * keep only a keyed fingerprint of the address, which the database can't work out (24/11/2026), so the database hands
 * the server the person's own addresses (user_email_addresses) and the server looks the fingerprints up. Each address
 * is looked up keyed and, until every row is converted, by its plain hash, so an opt-out made before the change counts.
 *
 * Call only for the person who is signed in, after checking their session (never a password session): it reads with
 * the service role. Only charity ids leave this file.
 */
export async function newsOptOutsFor(userId: string): Promise<string[]> {
  return Object.keys(await newsStopsFor(userId));
}

/**
 * Which kind of stop a charity's opt-out is (code review 04/12/2026), strongest first: the charity's own block
 * ("charity"; only the charity can lift it), the donor's own stop ("stop_link", from an email's stop link or the app:
 * news, appeals and thank-yous), or the "No news or appeals" tick at checkout ("checkout": news and appeals only, so
 * thank-yous still come).
 */
export type NewsStop = "charity" | "stop_link" | "checkout";
const RANK: Record<NewsStop, number> = { charity: 3, stop_link: 2, checkout: 1 };
const stronger = (a: NewsStop | undefined, b: NewsStop): NewsStop => (a && RANK[a] >= RANK[b] ? a : b);
const asStop = (v: unknown): NewsStop | null => (v === "charity" || v === "stop_link" || v === "checkout" ? v : null);

type OptOutRow = Record<"charity_id" | "email_hash" | "source", string> & { email_hash_v: unknown };

/**
 * This person's opt-out rows, under any of their addresses, for one charity or all. Asked 100 addresses at a time
 * (two values each), so a person with many checkout addresses never makes one request too long.
 */
async function rowsFor(addresses: string[], charityId: string | null): Promise<OptOutRow[]> {
  const db = createAdminClient();
  const out: OptOutRow[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    let q = db.from("charity_email_opt_outs").select("charity_id, email_hash, email_hash_v, source").in("email_hash", emailHashesToMatch(addresses.slice(i, i + 100)));
    if (charityId) q = q.eq("charity_id", charityId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as OptOutRow[]));
  }
  return out;
}

/** Every charity this person has an opt-out with, under any of their addresses, with the strongest kind for each. */
export async function newsStopsFor(userId: string): Promise<Record<string, NewsStop>> {
  const out: Record<string, NewsStop> = {};
  for (const r of await rowsFor(await addressesOf(userId), null)) {
    const kind = asStop(r.source);
    if (kind) out[r.charity_id] = stronger(out[r.charity_id], kind);
  }
  return out;
}

/** Every address this person has used with us (sign-in, donor records, checkouts), from the database. */
async function addressesOf(userId: string): Promise<string[]> {
  const { data, error } = await createAdminClient().rpc("user_email_addresses", { p_user_id: userId });
  if (error) throw new Error(error.message);
  return [...new Set(((data ?? []) as unknown[]).filter((e): e is string => typeof e === "string" && e.trim() !== ""))];
}

/** The audit entries the app's Stop, Turn back on and Undo leave: exactly what each changed, so Undo can put it back. */
const STOP_ACTION = "app.news_stopped";
const RESTART_ACTION = "app.news_restarted";
const UNDO_ACTION = "app.news_undone";

/**
 * What a Stop, Turn back on or Undo did: the strongest kind of stop now in place for this person and charity (null when
 * none), whether anything changed (code review 04/12/2026: the app never says "Turned back on" when nothing did), and,
 * when something changed, the id that undoes exactly that change (null otherwise, and after an Undo).
 */
export type NewsChange = { stop: NewsStop | null; changed: boolean; undo: string | null };

const strongest = (rows: { source: string }[]) => rows.reduce<NewsStop | null>((k, r) => (asStop(r.source) ? stronger(k ?? undefined, asStop(r.source)!) : k), null);
const unique = (list: string[]) => [...new Set(list)];

/**
 * "Stop news and messages from this charity" in the phone app (store-rules check, 04/12/2026: Apple 1.2 asks for a way
 * to block a source of content the app didn't write), and its Turn back on. The same choice as the stop link in that
 * charity's emails: news, appeals and thank-yous (in email and in the app) from this one charity stop, under every
 * address the person has used with us. Saved as "stop_link", the donor's own stop, as the email link saves it (no new
 * kind of opt-out, no database change).
 *
 * The rule (code review 04/12/2026): a "No news or appeals" tick made at checkout and the charity's own note are never
 * removed. Stop turns the donor's ticks into stops and adds stops where there was nothing, and first writes to the
 * audit log exactly which (keyed fingerprints, as the table already holds them), so Undo puts back exactly that. Turn
 * back on (`stop: false`) removes only the donor's own stops: where the latest Stop turned a tick into a stop, the tick
 * comes back. It also writes what it changed first, so its Undo puts those stops back. Nothing to change (already
 * stopped, or no stop of the donor's own) changes nothing, writes nothing and says so.
 *
 * Works for any charity still on Givezy, approved or not (a suspended charity's old message can still be stopped).
 * Returns "gone" when no charity has that id. Call only for the signed-in person, after checking their session (never
 * a password session).
 */
export async function setNewsStopped(userId: string, charityId: string, stop: boolean): Promise<NewsChange | "gone"> {
  const db = createAdminClient();
  if (!(await charityExists(charityId))) return "gone";
  const addresses = await addressesOf(userId);
  if (!addresses.length) return { stop: null, changed: false, undo: null };
  const rows = await rowsFor(addresses, charityId);
  const unchanged: NewsChange = { stop: strongest(rows), changed: false, undo: null };
  const change = randomUUID();

  if (stop) {
    // Already stopped (by a stop link or the charity's note), under its keyed value: nothing to add for that address.
    const stopped = new Set(rows.filter((r) => r.source !== "checkout").map((r) => keyedFromStored(r.email_hash, r.email_hash_v)));
    const toSave = [...new Map(addresses.map((a) => storedEmailHash(a)).map((h) => [h.email_hash, h])).values()].filter((h) => !stopped.has(h.email_hash));
    if (!toSave.length) return unchanged;
    // A tick under this exact (keyed) value becomes the stop; a tick under the old plain value stays beside the new stop.
    const ticked = new Set(rows.filter((r) => r.source === "checkout").map((r) => r.email_hash));
    const checkoutTicks = toSave.filter((h) => ticked.has(h.email_hash)).map((h) => h.email_hash);
    const added = toSave.filter((h) => !ticked.has(h.email_hash)).map((h) => h.email_hash);
    // Remembered before anything changes, so Undo and Turn back on can always put the ticks back.
    await logAudit({ actorUserId: userId, action: STOP_ACTION, entityType: "charity", entityId: charityId, details: { change, checkout_ticks: checkoutTicks, added } });
    const { error } = await db
      .from("charity_email_opt_outs")
      .upsert(toSave.map((h) => ({ charity_id: charityId, ...h, source: "stop_link" })), { onConflict: "charity_id,email_hash" });
    if (error) throw new Error(error.message);
    return { stop: strongest(await rowsFor(addresses, charityId)), changed: true, undo: change };
  }

  const own = rows.filter((r) => r.source === "stop_link");
  if (!own.length) return unchanged;
  const ticks = await lastStopTicks(userId, charityId);
  // A tick still there under the old plain fingerprint needs no second copy: that stop is simply removed.
  const tickedNow = new Set(rows.filter((r) => r.source === "checkout").map((r) => keyedFromStored(r.email_hash, r.email_hash_v)));
  const back = unique(own.filter((r) => ticks.has(keyedFromStored(r.email_hash, r.email_hash_v)) && !tickedNow.has(keyedFromStored(r.email_hash, r.email_hash_v))).map((r) => r.email_hash));
  const gone = own.filter((r) => !back.includes(r.email_hash));
  await logAudit({
    actorUserId: userId,
    action: RESTART_ACTION,
    entityType: "charity",
    entityId: charityId,
    // Removed stops by keyed fingerprint, so Undo puts each back keyed (never a plain hash again).
    details: { change, to_ticks: back, removed: unique(gone.map((r) => keyedFromStored(r.email_hash, r.email_hash_v))) },
  });
  if (back.length) {
    const { error } = await db.from("charity_email_opt_outs").update({ source: "checkout" }).eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", back);
    if (error) throw new Error(error.message);
  }
  if (gone.length) {
    const { error } = await db.from("charity_email_opt_outs").delete().eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", unique(gone.map((r) => r.email_hash)));
    if (error) throw new Error(error.message);
  }
  return { stop: strongest(await rowsFor(addresses, charityId)), changed: true, undo: change };
}

/**
 * Undo in the app (code review 04/12/2026): puts back exactly what one Stop or Turn back on of this person's, for this
 * charity, changed, by the id it answered with. Undoing a Stop removes only the stops it added and turns back into
 * ticks only the ticks it turned into stops; undoing a Turn back on puts back only the stops it removed (never over a
 * row that is there now, such as a note the charity has made since). A row someone else has changed since is left as
 * it is. An id that isn't this person's, for this charity, changes nothing. Undoing twice changes nothing the second
 * time.
 */
export async function undoNewsChange(userId: string, charityId: string, undo: string): Promise<NewsChange | "gone"> {
  const db = createAdminClient();
  if (!(await charityExists(charityId))) return "gone";
  const addresses = await addressesOf(userId);
  const rows = addresses.length ? await rowsFor(addresses, charityId) : [];
  const unchanged: NewsChange = { stop: strongest(rows), changed: false, undo: null };
  const { data: entry, error: auditError } = await db
    .from("audit_log")
    .select("action, details")
    .eq("actor_user_id", userId)
    .eq("entity_type", "charity")
    .eq("entity_id", charityId)
    .in("action", [STOP_ACTION, RESTART_ACTION])
    .eq("details->>change", undo)
    .limit(1)
    .maybeSingle();
  if (auditError) throw new Error(auditError.message);
  if (!entry || !addresses.length) return unchanged;
  const details = (entry.details ?? {}) as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : []);
  const stopNow = new Set(rows.filter((r) => r.source === "stop_link").map((r) => r.email_hash));
  const present = new Set(rows.map((r) => keyedFromStored(r.email_hash, r.email_hash_v)));

  if (entry.action === STOP_ACTION) {
    const remove = strings(details.added).filter((h) => stopNow.has(h));
    const toTicks = strings(details.checkout_ticks).filter((h) => stopNow.has(h));
    if (!remove.length && !toTicks.length) return unchanged;
    await logAudit({ actorUserId: userId, action: UNDO_ACTION, entityType: "charity", entityId: charityId, details: { undid: undo, removed: remove, to_ticks: toTicks } });
    if (toTicks.length) {
      const { error } = await db.from("charity_email_opt_outs").update({ source: "checkout" }).eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", toTicks);
      if (error) throw new Error(error.message);
    }
    if (remove.length) {
      const { error } = await db.from("charity_email_opt_outs").delete().eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", remove);
      if (error) throw new Error(error.message);
    }
  } else {
    const ticksNow = new Set(rows.filter((r) => r.source === "checkout").map((r) => r.email_hash));
    const toStops = strings(details.to_ticks).filter((h) => ticksNow.has(h));
    const putBack = strings(details.removed).filter((h) => !present.has(h));
    if (!toStops.length && !putBack.length) return unchanged;
    await logAudit({ actorUserId: userId, action: UNDO_ACTION, entityType: "charity", entityId: charityId, details: { undid: undo, to_stops: toStops, put_back: putBack } });
    if (toStops.length) {
      const { error } = await db.from("charity_email_opt_outs").update({ source: "stop_link" }).eq("charity_id", charityId).eq("source", "checkout").in("email_hash", toStops);
      if (error) throw new Error(error.message);
    }
    if (putBack.length) {
      // Only where nothing is there now: a row made since (the charity's note, a new tick) is never overwritten.
      const { error } = await db
        .from("charity_email_opt_outs")
        .upsert(putBack.map((h) => ({ charity_id: charityId, email_hash: h, email_hash_v: EMAIL_HASH_VERSION, source: "stop_link" })), { onConflict: "charity_id,email_hash", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
  }
  return { stop: strongest(await rowsFor(addresses, charityId)), changed: true, undo: null };
}

async function charityExists(charityId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from("charities").select("id").eq("id", charityId).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

/** The ticks the latest Stop from the app turned into stops, by keyed fingerprint (empty when there was none). */
async function lastStopTicks(userId: string, charityId: string): Promise<Set<string>> {
  const { data, error } = await createAdminClient()
    .from("audit_log")
    .select("details")
    .eq("action", STOP_ACTION)
    .eq("actor_user_id", userId)
    .eq("entity_id", charityId)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const saved = (data?.details as { checkout_ticks?: unknown } | null)?.checkout_ticks;
  return new Set(Array.isArray(saved) ? saved.filter((t): t is string => typeof t === "string") : []);
}
