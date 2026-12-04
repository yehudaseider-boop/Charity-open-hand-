import "server-only";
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
  const db = createAdminClient();
  const addresses = await addressesOf(userId);
  const out = new Set<string>();
  for (let i = 0; i < addresses.length; i += 100) {
    const { data: rows, error: e } = await db.from("charity_email_opt_outs").select("charity_id").in("email_hash", emailHashesToMatch(addresses.slice(i, i + 100)));
    if (e) throw new Error(e.message);
    for (const r of rows ?? []) out.add(r.charity_id as string);
  }
  return [...out];
}

/** Every address this person has used with us (sign-in, donor records, checkouts), from the database. */
async function addressesOf(userId: string): Promise<string[]> {
  const { data, error } = await createAdminClient().rpc("user_email_addresses", { p_user_id: userId });
  if (error) throw new Error(error.message);
  return [...new Set(((data ?? []) as unknown[]).filter((e): e is string => typeof e === "string" && e.trim() !== ""))];
}

/**
 * "Stop news and messages from this charity" in the phone app (store-rules check, 04/12/2026: Apple 1.2 asks for a way
 * to block a source of content the app didn't write). The same choice as the stop link in that charity's emails: news,
 * appeals and thank-yous (in email and in the app) from this one charity stop, under every address the person has used
 * with us. Saved as "stop_link", the donor's own stop, as the email link saves it (no new kind of opt-out, no database
 * change). An earlier "No news or appeals" tick at checkout becomes a stop, as the stop link does. A note the charity
 * itself made ("charity") is left as it is.
 *
 * `stop: false` (Turn back on, and the app's Undo) removes the donor's own stops for this charity: their stop links
 * and checkout ticks, never the charity's note. Returns false when there is no approved charity with that id.
 * Call only for the signed-in person, after checking their session (never a password session).
 */
export async function setNewsStopped(userId: string, charityId: string, stop: boolean): Promise<boolean> {
  const db = createAdminClient();
  const { data: charity, error: charityError } = await db.from("charities").select("id").eq("id", charityId).eq("status", "approved").maybeSingle();
  if (charityError) throw new Error(charityError.message);
  if (!charity) return false;
  const addresses = await addressesOf(userId);
  if (!addresses.length) return true;
  const values = emailHashesToMatch(addresses);
  if (!stop) {
    const { error } = await db.from("charity_email_opt_outs").delete().eq("charity_id", charityId).in("source", ["stop_link", "checkout"]).in("email_hash", values);
    if (error) throw new Error(error.message);
    return true;
  }
  const { data: rows, error: readError } = await db.from("charity_email_opt_outs").select("email_hash, email_hash_v, source").eq("charity_id", charityId).in("email_hash", values);
  if (readError) throw new Error(readError.message);
  // Already stopped (by a stop link or the charity's note), under its keyed value: nothing to add for that address.
  const stopped = new Set((rows ?? []).filter((r) => r.source !== "checkout").map((r) => keyedFromStored(r.email_hash as string, r.email_hash_v)));
  const toSave = addresses.map((a) => storedEmailHash(a)).filter((h) => !stopped.has(h.email_hash));
  if (!toSave.length) return true;
  const { error } = await db
    .from("charity_email_opt_outs")
    .upsert(toSave.map((h) => ({ charity_id: charityId, ...h, source: "stop_link" })), { onConflict: "charity_id,email_hash" });
  if (error) throw new Error(error.message);
  return true;
}
