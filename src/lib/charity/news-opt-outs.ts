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
/** How long Undo stays possible after a change (the app hides its Undo bar after the same time). */
export const NEWS_UNDO_MINUTES = 15;

/**
 * What a Stop, Turn back on or Undo did: the strongest kind of stop now in place for this person and charity (null when
 * none), whether anything changed (code review 04/12/2026: the app never says "Turned back on" when nothing did), and,
 * when something changed, the id that undoes exactly that change (null otherwise, and after an Undo). `tooLate`: an
 * Undo refused because something changed since, or it is more than NEWS_UNDO_MINUTES old.
 */
export type NewsChange = { stop: NewsStop | null; changed: boolean; undo: string | null; tooLate?: true };

/**
 * A change that failed after some of it was saved (code review 04/12/2026: there is no database function to save it all
 * at once). The app then says some of it may have been saved, never "Nothing was changed", and reads the stops again.
 */
export class NewsChangePartlySaved extends Error {
  constructor(cause: string) {
    super(`partly saved: ${cause}`);
    this.name = "NewsChangePartlySaved";
  }
}

const strongest = (rows: { source: string }[]) => rows.reduce<NewsStop | null>((k, r) => (asStop(r.source) ? stronger(k ?? undefined, asStop(r.source)!) : k), null);
const unique = (list: string[]) => [...new Set(list)];
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : []);
const keyed = (r: Pick<OptOutRow, "email_hash" | "email_hash_v">) => keyedFromStored(r.email_hash, r.email_hash_v);

/**
 * Runs the writes of one change in order. A failure before anything was written throws as it is ("Nothing was
 * changed"); a failure after something was written throws NewsChangePartlySaved.
 */
async function inOrder(steps: (() => Promise<void>)[]): Promise<void> {
  let done = 0;
  for (const step of steps) {
    try {
      await step();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (done) throw new NewsChangePartlySaved(why);
      throw e;
    }
    done++;
  }
}

/** The email_hash values a write actually changed (its returned rows). */
function written(res: { data: unknown; error: { message: string } | null }): string[] {
  if (res.error) throw new Error(res.error.message);
  return ((res.data ?? []) as { email_hash?: unknown }[]).map((r) => r.email_hash).filter((h): h is string => typeof h === "string");
}

type Entry = { action: string; details: Record<string, unknown>; created_at?: unknown };

/** This person's app Stops, Turn back ons and Undos for this charity, newest first. */
async function appHistory(userId: string, charityId: string): Promise<Entry[]> {
  const { data, error } = await createAdminClient()
    .from("audit_log")
    .select("action, details, created_at")
    .eq("actor_user_id", userId)
    .eq("entity_type", "charity")
    .eq("entity_id", charityId)
    .in("action", [STOP_ACTION, RESTART_ACTION, UNDO_ACTION])
    .order("id", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Entry[]).map((e) => ({ ...e, details: (e.details ?? {}) as Record<string, unknown> }));
}

/**
 * The ticks app Stops turned into stops since the last Turn back on that still stands (one that was undone doesn't
 * count), by keyed fingerprint (code review 04/12/2026: the latest Stop alone missed a tick an earlier Stop had turned
 * into a stop, and a tick from before the last Turn back on must not come back). A Stop that was undone already put its
 * ticks back, so it doesn't count either.
 */
function ticksSinceLastRestart(history: Entry[]): Set<string> {
  const undone = new Set(history.filter((e) => e.action === UNDO_ACTION).map((e) => e.details.undid));
  const ticks = new Set<string>();
  for (const e of history) {
    if (undone.has(e.details.change)) continue;
    if (e.action === RESTART_ACTION) break;
    if (e.action === STOP_ACTION) for (const t of strings(e.details.checkout_ticks)) ticks.add(t);
  }
  return ticks;
}

/**
 * "Stop news and messages from this charity" in the phone app (store-rules check, 04/12/2026: Apple 1.2 asks for a way
 * to block a source of content the app didn't write), and its Turn back on. The same choice as the stop link in that
 * charity's emails: news, appeals and thank-yous (in email and in the app) from this one charity stop, under every
 * address the person has used with us. Saved as "stop_link", the donor's own stop, as the email link saves it (no new
 * kind of opt-out, no database change).
 *
 * The rule (code review 04/12/2026): a "No news or appeals" tick made at checkout and the charity's own note are never
 * removed. Stop adds stops only where there is no row and turns only rows that are still ticks into stops (never over a
 * row made a moment earlier), then writes to the audit log exactly the rows it changed (keyed fingerprints, as the
 * table holds them), so Undo puts back exactly that. Turn back on (`stop: false`) removes only the donor's own stops:
 * where an app Stop since the last Turn back on turned a tick into a stop, the tick comes back; it too records what it
 * changed. Nothing to change (already stopped, or no stop of the donor's own) changes nothing, writes nothing and says
 * so. A failure after part of a change was saved throws NewsChangePartlySaved.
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
  const table = () => db.from("charity_email_opt_outs");

  if (stop) {
    // Already stopped (by a stop link or the charity's note), under its keyed value: nothing to add for that address.
    const stopped = new Set(rows.filter((r) => r.source !== "checkout").map(keyed));
    const toSave = [...new Map(addresses.map((a) => storedEmailHash(a)).map((h) => [h.email_hash, h])).values()].filter((h) => !stopped.has(h.email_hash));
    if (!toSave.length) return unchanged;
    // A tick under this exact (keyed) value becomes the stop; a tick under the old plain value stays beside the new stop.
    const ticked = new Set(rows.filter((r) => r.source === "checkout").map((r) => r.email_hash));
    const toTicks = toSave.filter((h) => ticked.has(h.email_hash)).map((h) => h.email_hash);
    const toAdd = toSave.filter((h) => !ticked.has(h.email_hash));
    let added: string[] = [];
    let checkoutTicks: string[] = [];
    await inOrder([
      async () => {
        if (!toAdd.length) return;
        // Only where nothing is there now: a row made since (a tick, the charity's note) is never written over.
        added = written(await table().upsert(toAdd.map((h) => ({ charity_id: charityId, ...h, source: "stop_link" })), { onConflict: "charity_id,email_hash", ignoreDuplicates: true }).select("email_hash, email_hash_v"));
      },
      async () => {
        if (!toTicks.length) return;
        checkoutTicks = written(await table().update({ source: "stop_link" }).eq("charity_id", charityId).eq("source", "checkout").in("email_hash", toTicks).select("email_hash, email_hash_v"));
      },
      async () => {
        if (!added.length && !checkoutTicks.length) return;
        await logAudit({ actorUserId: userId, action: STOP_ACTION, entityType: "charity", entityId: charityId, details: { change, checkout_ticks: checkoutTicks, added } });
      },
    ]);
    const now = strongest(await rowsFor(addresses, charityId));
    return added.length || checkoutTicks.length ? { stop: now, changed: true, undo: change } : { stop: now, changed: false, undo: null };
  }

  const own = rows.filter((r) => r.source === "stop_link");
  if (!own.length) return unchanged;
  const ticks = ticksSinceLastRestart(await appHistory(userId, charityId));
  // A tick still there under the old plain fingerprint needs no second copy: that stop is simply removed.
  const tickedNow = new Set(rows.filter((r) => r.source === "checkout").map(keyed));
  const back = unique(own.filter((r) => ticks.has(keyed(r)) && !tickedNow.has(keyed(r))).map((r) => r.email_hash));
  // Never a recorded tick in the delete list: those are turned back into ticks above, or are ticks already.
  const gone = unique(own.filter((r) => !ticks.has(keyed(r))).map((r) => r.email_hash));
  const keyOf = new Map(own.map((r) => [r.email_hash, keyed(r)]));
  let toTicks: string[] = [];
  let removed: string[] = [];
  await inOrder([
    async () => {
      if (!back.length) return;
      toTicks = written(await table().update({ source: "checkout" }).eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", back).select("email_hash, email_hash_v"));
    },
    async () => {
      if (!gone.length) return;
      removed = written(await table().delete().eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", gone).select("email_hash, email_hash_v"));
    },
    async () => {
      if (!toTicks.length && !removed.length) return;
      // By keyed fingerprint, so Undo puts each back keyed (never a plain hash again).
      const asKeyed = (list: string[]) => unique(list.map((h) => keyOf.get(h) ?? h));
      await logAudit({ actorUserId: userId, action: RESTART_ACTION, entityType: "charity", entityId: charityId, details: { change, to_ticks: asKeyed(toTicks), removed: asKeyed(removed) } });
    },
  ]);
  const now = strongest(await rowsFor(addresses, charityId));
  return toTicks.length || removed.length ? { stop: now, changed: true, undo: change } : { stop: now, changed: false, undo: null };
}

/**
 * Undo in the app (code review 04/12/2026): puts back exactly what one Stop or Turn back on of this person's, for this
 * charity, changed, by the id it answered with. Only the newest app change for this person and charity, and only for
 * NEWS_UNDO_MINUTES: an older one (something changed since, such as another Stop) or a later one is refused with
 * `tooLate`, and nothing changes. Undoing a Stop removes only the stops it added and turns back into ticks only the
 * ticks it turned into stops; undoing a Turn back on puts back only the stops it removed (never over a row that is
 * there now, such as a note the charity has made since). A row someone else has changed since is left as it is. An id
 * that isn't this person's, for this charity, changes nothing. Undoing twice changes nothing the second time.
 */
export async function undoNewsChange(userId: string, charityId: string, undo: string): Promise<NewsChange | "gone"> {
  const db = createAdminClient();
  if (!(await charityExists(charityId))) return "gone";
  const addresses = await addressesOf(userId);
  const rows = addresses.length ? await rowsFor(addresses, charityId) : [];
  const unchanged: NewsChange = { stop: strongest(rows), changed: false, undo: null };
  const history = await appHistory(userId, charityId);
  const entry = history.find((e) => e.action !== UNDO_ACTION && e.details.change === undo);
  if (!entry || !addresses.length) return unchanged;
  const at = typeof entry.created_at === "string" ? Date.parse(entry.created_at) : NaN;
  if (history[0] !== entry || !(Date.now() - at <= NEWS_UNDO_MINUTES * 60_000)) return { ...unchanged, tooLate: true };
  const details = entry.details;
  const table = () => db.from("charity_email_opt_outs");
  let first: string[] = [];
  let second: string[] = [];

  if (entry.action === STOP_ACTION) {
    const stopNow = new Set(rows.filter((r) => r.source === "stop_link").map((r) => r.email_hash));
    const toTicks = strings(details.checkout_ticks).filter((h) => stopNow.has(h));
    const remove = strings(details.added).filter((h) => stopNow.has(h));
    if (!remove.length && !toTicks.length) return unchanged;
    await inOrder([
      async () => {
        if (toTicks.length) first = written(await table().update({ source: "checkout" }).eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", toTicks).select("email_hash, email_hash_v"));
      },
      async () => {
        if (remove.length) second = written(await table().delete().eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", remove).select("email_hash, email_hash_v"));
      },
      async () => {
        if (first.length || second.length) await logAudit({ actorUserId: userId, action: UNDO_ACTION, entityType: "charity", entityId: charityId, details: { undid: undo, to_ticks: first, removed: second } });
      },
    ]);
  } else {
    // Rows that are ticks now, under any fingerprint, found by the keyed values the Turn back on recorded.
    const wanted = new Set(strings(details.to_ticks));
    const toStops = unique(rows.filter((r) => r.source === "checkout" && wanted.has(keyed(r))).map((r) => r.email_hash));
    const present = new Set(rows.map(keyed));
    const putBack = strings(details.removed).filter((h) => !present.has(h));
    if (!toStops.length && !putBack.length) return unchanged;
    await inOrder([
      async () => {
        if (toStops.length) first = written(await table().update({ source: "stop_link" }).eq("charity_id", charityId).eq("source", "checkout").in("email_hash", toStops).select("email_hash, email_hash_v"));
      },
      async () => {
        // Only where nothing is there now: a row made since (the charity's note, a new tick) is never overwritten.
        if (putBack.length)
          second = written(
            await table()
              .upsert(putBack.map((h) => ({ charity_id: charityId, email_hash: h, email_hash_v: EMAIL_HASH_VERSION, source: "stop_link" })), { onConflict: "charity_id,email_hash", ignoreDuplicates: true })
              .select("email_hash, email_hash_v"),
          );
      },
      async () => {
        if (first.length || second.length) await logAudit({ actorUserId: userId, action: UNDO_ACTION, entityType: "charity", entityId: charityId, details: { undid: undo, to_stops: first, put_back: second } });
      },
    ]);
  }
  const now = strongest(await rowsFor(addresses, charityId));
  return { stop: now, changed: first.length + second.length > 0, undo: null };
}

async function charityExists(charityId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from("charities").select("id").eq("id", charityId).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}
