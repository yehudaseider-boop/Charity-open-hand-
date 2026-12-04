import "server-only";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailHashesToMatch, keyedFromStored, storedEmailHash } from "@/lib/email-fingerprint";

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

/** Every charity this person has an opt-out with, under any of their addresses, with the strongest kind for each. */
export async function newsStopsFor(userId: string): Promise<Record<string, NewsStop>> {
  const db = createAdminClient();
  const addresses = await addressesOf(userId);
  const out: Record<string, NewsStop> = {};
  for (let i = 0; i < addresses.length; i += 100) {
    const { data: rows, error: e } = await db.from("charity_email_opt_outs").select("charity_id, source").in("email_hash", emailHashesToMatch(addresses.slice(i, i + 100)));
    if (e) throw new Error(e.message);
    for (const r of rows ?? []) {
      const kind = asStop(r.source);
      if (kind) out[r.charity_id as string] = stronger(out[r.charity_id as string], kind);
    }
  }
  return out;
}

/** Every address this person has used with us (sign-in, donor records, checkouts), from the database. */
async function addressesOf(userId: string): Promise<string[]> {
  const { data, error } = await createAdminClient().rpc("user_email_addresses", { p_user_id: userId });
  if (error) throw new Error(error.message);
  return [...new Set(((data ?? []) as unknown[]).filter((e): e is string => typeof e === "string" && e.trim() !== ""))];
}

/** The audit entry a Stop from the app leaves: which of the donor's addresses had a checkout tick before it. */
const STOP_ACTION = "app.news_stopped";

/**
 * "Stop news and messages from this charity" in the phone app (store-rules check, 04/12/2026: Apple 1.2 asks for a way
 * to block a source of content the app didn't write). The same choice as the stop link in that charity's emails: news,
 * appeals and thank-yous (in email and in the app) from this one charity stop, under every address the person has used
 * with us. Saved as "stop_link", the donor's own stop, as the email link saves it (no new kind of opt-out, no database
 * change). A note the charity itself made ("charity") is left as it is.
 *
 * A "No news or appeals" tick made at checkout must come back with Undo or Turn back on (code review 04/12/2026: it is
 * the donor's own choice about direct marketing). The table keeps one row per charity and address, with no room for
 * the earlier kind, so Stop first writes to the audit log which addresses had a tick (their keyed fingerprints, as the
 * table already holds them), then turns those rows into stops. `stop: false` turns the donor's stops for this charity
 * back into ticks where the latest Stop found one, and removes the rest; ticks and the charity's note are never touched.
 *
 * Works for any charity still on Givezy, approved or not (a suspended charity's old message can still be stopped).
 * Returns "gone" when no charity has that id; otherwise the strongest kind of stop now in place for this person and
 * charity (null when none). Call only for the signed-in person, after checking their session (never a password session).
 */
export async function setNewsStopped(userId: string, charityId: string, stop: boolean): Promise<NewsStop | null | "gone"> {
  const db = createAdminClient();
  const { data: charity, error: charityError } = await db.from("charities").select("id").eq("id", charityId).maybeSingle();
  if (charityError) throw new Error(charityError.message);
  if (!charity) return "gone";
  const addresses = await addressesOf(userId);
  if (!addresses.length) return null;
  const values = emailHashesToMatch(addresses);
  const read = async () => {
    const { data, error } = await db.from("charity_email_opt_outs").select("email_hash, email_hash_v, source").eq("charity_id", charityId).in("email_hash", values);
    if (error) throw new Error(error.message);
    return (data ?? []) as (Record<"email_hash" | "source", string> & { email_hash_v: unknown })[];
  };
  const strongest = (rows: { source: string }[]) => rows.reduce<NewsStop | null>((k, r) => (asStop(r.source) ? stronger(k ?? undefined, asStop(r.source)!) : k), null);
  const rows = await read();

  if (stop) {
    const ticks = rows.filter((r) => r.source === "checkout").map((r) => keyedFromStored(r.email_hash, r.email_hash_v));
    // Already stopped (by a stop link or the charity's note), under its keyed value: nothing to add for that address.
    const stopped = new Set(rows.filter((r) => r.source !== "checkout").map((r) => keyedFromStored(r.email_hash, r.email_hash_v)));
    const toSave = addresses.map((a) => storedEmailHash(a)).filter((h) => !stopped.has(h.email_hash));
    if (!toSave.length) return strongest(rows);
    // Remembered before anything changes, so Undo can always put the ticks back.
    await logAudit({ actorUserId: userId, action: STOP_ACTION, entityType: "charity", entityId: charityId, details: { checkout_ticks: ticks } });
    // A tick saved under the old plain fingerprint stays as it is; the stop goes in under the keyed one beside it.
    const { error } = await db
      .from("charity_email_opt_outs")
      .upsert(toSave.map((h) => ({ charity_id: charityId, ...h, source: "stop_link" })), { onConflict: "charity_id,email_hash" });
    if (error) throw new Error(error.message);
    return strongest(await read());
  }

  const own = rows.filter((r) => r.source === "stop_link");
  if (!own.length) return strongest(rows);
  const { data: last, error: auditError } = await db
    .from("audit_log")
    .select("details")
    .eq("action", STOP_ACTION)
    .eq("actor_user_id", userId)
    .eq("entity_id", charityId)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (auditError) throw new Error(auditError.message);
  const saved = (last?.details as { checkout_ticks?: unknown } | null)?.checkout_ticks;
  const ticks = new Set(Array.isArray(saved) ? saved.filter((t): t is string => typeof t === "string") : []);
  // A tick still there under the old plain fingerprint needs no second copy: that stop is simply removed.
  const ticked = new Set(rows.filter((r) => r.source === "checkout").map((r) => keyedFromStored(r.email_hash, r.email_hash_v)));
  const back = own.filter((r) => ticks.has(keyedFromStored(r.email_hash, r.email_hash_v)) && !ticked.has(keyedFromStored(r.email_hash, r.email_hash_v))).map((r) => r.email_hash);
  const gone = own.filter((r) => !back.includes(r.email_hash)).map((r) => r.email_hash);
  if (back.length) {
    const { error } = await db.from("charity_email_opt_outs").update({ source: "checkout" }).eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", back);
    if (error) throw new Error(error.message);
  }
  if (gone.length) {
    const { error } = await db.from("charity_email_opt_outs").delete().eq("charity_id", charityId).eq("source", "stop_link").in("email_hash", gone);
    if (error) throw new Error(error.message);
  }
  return strongest(await read());
}
