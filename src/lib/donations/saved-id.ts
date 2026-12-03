import "server-only";
import { decrypt } from "@/lib/crypto";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A signed-in donor's SA ID number (and the income tax number given with it) from their last s18A gift, so they
 * don't retype them.
 * Read on the server from the encrypted copy kept for that gift's receipt: the full number is
 * never sent to the browser or the phone, only its last four digits. Only for the person whose
 * account (confirmed by signing in with an emailed code) the earlier gifts belong to.
 *
 * Only from a gift this same account started while signed in (`started_by_user`, security review of 12/11/2026):
 * never from a guest gift, a gift a charity recorded, or one started while signed in with another email. A donor
 * record is found by email, so anyone could otherwise pay a small gift with someone else's email and an ID number
 * of their choosing and have it offered to that person as "Use my ID ending 1234", with its address.
 */
export type SavedAddress = { address_line1: string; address_line2: string | null; suburb: string | null; city: string; postal_code: string };

async function latest(userId: string): Promise<{ encrypted: string; last4: string; taxEncrypted: string; address: SavedAddress | null } | null> {
  const db = createAdminClient();
  const { data: donors } = await db.from("donors").select("id").eq("user_id", userId).eq("donor_type", "individual").is("erased_at", null);
  const donorIds = (donors ?? []).map((d) => d.id as string);
  if (!donorIds.length) return null;
  // Paid gifts only: anyone can start a gift with someone else's email and an ID number of their choosing, so an
  // unpaid one must never become "Use my ID ending 1234" for the real owner of that email (review of 11/11/2026).
  const { data: gifts } = await db.from("donations").select("id").in("donor_id", donorIds).eq("wants_18a", true).eq("status", "paid").order("created_at", { ascending: false }).limit(20);
  const giftIds = (gifts ?? []).map((g) => g.id as string);
  if (!giftIds.length) return null;
  const { data: details } = await db
    .from("donation_checkout_details")
    .select("donation_id, id_number_encrypted, id_number_last4, tax_reference_encrypted, address_line1, address_line2, suburb, city, postal_code")
    .in("donation_id", giftIds)
    .eq("started_by_user", userId)
    .not("id_number_encrypted", "is", null)
    // With its income tax number (required for an s18A receipt since 03/12/2026): an older gift without one isn't
    // offered, so the donor types both once and the next gift offers them.
    .not("tax_reference_encrypted", "is", null)
    .is("erased_at", null);
  // The newest gift that has one.
  const byGift = new Map((details ?? []).map((d) => [d.donation_id as string, d]));
  for (const id of giftIds) {
    const d = byGift.get(id);
    if (d?.id_number_encrypted && d.id_number_last4 && d.tax_reference_encrypted) {
      const address = d.address_line1 && d.city && d.postal_code
        ? { address_line1: d.address_line1 as string, address_line2: (d.address_line2 as string | null) ?? null, suburb: (d.suburb as string | null) ?? null, city: d.city as string, postal_code: d.postal_code as string }
        : null;
      return { encrypted: d.id_number_encrypted as string, last4: d.id_number_last4 as string, taxEncrypted: d.tax_reference_encrypted as string, address };
    }
  }
  return null;
}

/** The last four digits to show ("Use my ID ending 1234"), or null. */
export async function savedIdLast4(userId: string): Promise<string | null> {
  return (await latest(userId).catch(() => null))?.last4 ?? null;
}

/** The full number, for this donation's own encrypted copy. Server only. */
export async function savedIdNumber(userId: string): Promise<string | null> {
  const found = await latest(userId);
  return found ? decrypt(found.encrypted) : null;
}

/** The income tax number given with that same last s18A gift. Server only. */
export async function savedTaxNumber(userId: string): Promise<string | null> {
  const found = await latest(userId);
  return found ? decrypt(found.taxEncrypted) : null;
}

/** The address given with that same last s18A gift, if it had one. Server only. */
export async function savedAddress(userId: string): Promise<SavedAddress | null> {
  return (await latest(userId))?.address ?? null;
}
