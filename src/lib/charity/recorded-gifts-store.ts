import "server-only";
import { createHash } from "node:crypto";
import { logAudit } from "@/lib/audit";
import { encrypt, last4, receiptIdentity } from "@/lib/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { isErasedEmail } from "./dashboard";
import { dropEmptyProofs } from "./gift-proof-store";
import { dropLeftOverDonorsSafely } from "./left-over-donors";
import { erasedGiftKey, giftKey, paidAtOf, taxYearOfGift, type CleanGift } from "./recorded-gifts";

/**
 * Saving gifts a charity records itself. Every call here comes after the caller checked the signed-in person
 * manages the charity (loadCharityForManager); donations are server-only, so this uses the service role.
 */

/** Keys (see giftKey) of every gift this charity has recorded, to catch the same gift twice. */
export async function recordedKeys(charityId: string): Promise<Set<string>> {
  const db = createAdminClient();
  const keys = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("donations")
      .select("amount_cents, paid_at, external_ref, donation_checkout_details(email, donor_type, first_name, last_name, organisation_name)")
      .eq("charity_id", charityId)
      .eq("gateway", "recorded")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    for (const d of data ?? []) {
      const det = (Array.isArray(d.donation_checkout_details) ? d.donation_checkout_details[0] : d.donation_checkout_details) as
        { email: string | null; donor_type: string | null; first_name: string | null; last_name: string | null; organisation_name: string | null } | null;
      const date = String(d.paid_at).slice(0, 10);
      keys.add(giftKey({
        reference: d.external_ref as string | null,
        email: det?.email ?? null,
        amountCents: Number(d.amount_cents),
        date,
        donorType: det?.donor_type ?? null,
        firstName: det?.first_name ?? null,
        lastName: det?.last_name ?? null,
        organisationName: det?.organisation_name ?? null,
      }));
      // An erased donor's gift: its email is gone, so it is matched by amount and date (see erasedGiftKey). A gift
      // recorded without an email (04/12/2026) is not erased: it is matched by its name above.
      if (!det || isErasedEmail(det.email)) keys.add(erasedGiftKey({ amountCents: Number(d.amount_cents), date }));
    }
    if (!data || data.length < 1000) break;
  }
  return keys;
}

/** The charity's campaigns by lower-case title, to match a campaign typed in a file. */
export async function campaignsByTitle(charityId: string): Promise<Map<string, string>> {
  const { data, error } = await createAdminClient().from("campaigns").select("id, title").eq("charity_id", charityId);
  if (error) throw error;
  return new Map((data ?? []).map((c) => [String(c.title).trim().toLowerCase(), c.id as string]));
}

export type RecordResult = { ok: true; importId: string | null; ids: string[] } | { ok: false; message: string };

/**
 * Record gifts: one typed in, or a whole file (with `importOf`). One database call, one transaction: all or
 * nothing, even if the website stops part way. ID and tax numbers are encrypted here; the key never leaves
 * the server.
 */
export async function recordGifts(args: {
  charityId: string;
  userId: string;
  gifts: (CleanGift & { campaignId: string | null })[];
  importOf?: { fileName: string; fingerprint: string; confirmedAt: string };
}): Promise<RecordResult> {
  const gifts = args.gifts.map((g) => ({
    donor_type: g.donorType,
    email: g.email,
    first_name: g.firstName,
    last_name: g.lastName,
    organisation_name: g.organisationName,
    registration_number: g.registrationNumber,
    phone: g.phone,
    amount_cents: g.amountCents,
    paid_at: paidAtOf(g.date),
    tax_year: taxYearOfGift(g.date),
    method: g.method,
    wants_18a: g.wants18a,
    campaign_id: g.campaignId,
    reference: g.reference,
    ...(g.wants18a
      ? {
          receipt_identity: receiptIdentity({ donorType: g.donorType, idNumber: g.idNumber ?? undefined, taxReference: g.taxReference ?? undefined, registrationNumber: g.registrationNumber ?? undefined }),
          id_number_encrypted: g.idNumber ? encrypt(g.idNumber) : null,
          id_number_last4: g.idNumber ? last4(g.idNumber) : null,
          tax_reference_encrypted: g.taxReference ? encrypt(g.taxReference) : null,
          tax_reference_last4: g.taxReference ? last4(g.taxReference) : null,
          address_line1: g.addressLine1,
          address_line2: g.addressLine2,
          suburb: g.suburb,
          city: g.city,
          postal_code: g.postalCode,
        }
      : {}),
  }));
  // Only an approved charity may put gifts into donors' histories (the database refuses it too).
  const { data: charity } = await createAdminClient().from("charities").select("status").eq("id", args.charityId).maybeSingle();
  if (charity?.status !== "approved") return { ok: false, message: "Gifts can be recorded once Givezy has approved your charity. Nothing was recorded." };
  const { data, error } = await createAdminClient().rpc("record_gifts", {
    p_charity_id: args.charityId,
    p_user_id: args.userId,
    p_import: args.importOf ? { file_name: args.importOf.fileName.slice(0, 200) || "file.csv", file_fingerprint: args.importOf.fingerprint, confirmed_at: args.importOf.confirmedAt } : null,
    p_gifts: gifts,
  });
  if (error) {
    if (/gift_imports_once/.test(error.message)) return { ok: false, message: "You've already imported this exact file, so nothing was recorded again. It's under Earlier imports below." };
    if (/approved charity/.test(error.message)) return { ok: false, message: "Gifts can be recorded once Givezy has approved your charity. Nothing was recorded." };
    if (/donations_recorded_ref/.test(error.message)) return { ok: false, message: "One of these references is already on a gift you recorded, so nothing was recorded. Check the references and try again." };
    // The database's own look for the same gift (two saves at once, or a quick second press): the same words as the
    // website's look before saving (record-actions.ts).
    if (/recorded_gift_twice/.test(error.message)) {
      return {
        ok: false,
        message: args.gifts.length === 1
          ? args.gifts[0].email
            ? "You've already recorded a gift from this email for this amount on this date. If it's a second gift, add a reference (for example the bank reference) and record it again."
            : "You've already recorded a gift from this donor for this amount on this date. If it's a second gift, add a reference (for example the bank reference) and record it again."
          : "One of these gifts is already recorded (the same email or name, amount and date), so nothing was recorded. Check the file again to see which.",
      };
    }
    if (/AbortError|No answer from the database/.test(error.message)) {
      // Ran out of time: the database may still have finished it, so never "nothing was recorded" (review 09/12/2026).
      console.error("[recorded-gifts] no answer in time", error.message);
      return { ok: false, message: "We couldn't confirm the save in time. Check Earlier imports and the gifts list before trying again: if it's there, it saved." };
    }
    console.error("[recorded-gifts]", error.message);
    return { ok: false, message: "Something went wrong while saving, so nothing was recorded. Please try again." };
  }
  const out = data as { import_id: string | null; donation_ids: string[] };
  await logAudit({
    actorUserId: args.userId,
    action: out.import_id ? "gifts.imported" : "gift.recorded",
    entityType: "charity",
    entityId: args.charityId,
    details: { gifts: out.donation_ids.length, importId: out.import_id, cents: args.gifts.reduce((t, g) => t + g.amountCents, 0) },
  });
  return { ok: true, importId: out.import_id, ids: out.donation_ids };
}

/**
 * Proof that covers no gift any more is removed with its file, never failing the removal it follows (review 07/12/2026:
 * the gifts are already gone by then, so a failure here used to tell the charity "nothing was changed" and lose the
 * audit entry). A failure is logged and false comes back. Nothing is lost: the charity's next removal of gifts (or Undo
 * of recorded gifts) tidies it, as dropEmptyProofs looks at all the charity's proof, not only these gifts'.
 */
export async function dropEmptyProofsSafely(charityId: string): Promise<boolean> {
  try {
    await dropEmptyProofs(charityId);
    return true;
  } catch (e) {
    console.error("[recorded-gifts] proof left with no gifts not removed; the next removal tries again", e instanceof Error ? e.message : e);
    return false;
  }
}

export type RemoveResult = { ok: true; removed: number } | { ok: false; why: "gone" | "receipted" };

/** Remove recorded gifts (one, or a whole import), only while none of them is on a receipt. */
export async function removeRecorded(args: { charityId: string; userId: string; donationId?: string; importId?: string }): Promise<RemoveResult> {
  const db = createAdminClient();
  let q = db.from("donations").select("id, import_id, donor_id").eq("charity_id", args.charityId).eq("gateway", "recorded");
  q = args.importId ? q.eq("import_id", args.importId) : q.eq("id", args.donationId ?? "");
  const { data: rows, error } = await q;
  if (error) throw error;
  const ids = (rows ?? []).map((r) => r.id as string);
  if (!ids.length) return { ok: false, why: "gone" };
  const { count, error: linkError } = await db.from("s18a_receipt_donations").select("donation_id", { count: "exact", head: true }).in("donation_id", ids);
  if (linkError) throw linkError;
  if ((count ?? 0) > 0) return { ok: false, why: "receipted" };
  const { error: delError } = await db.from("donations").delete().in("id", ids).eq("gateway", "recorded");
  if (delError) {
    // A receipt was issued in between (the database refuses to remove a receipted gift).
    if (/cannot be deleted/.test(delError.message)) return { ok: false, why: "receipted" };
    throw delError;
  }
  await dropEmptyImports(args.charityId, [...new Set((rows ?? []).map((r) => r.import_id as string | null).filter((x): x is string => Boolean(x)))]);
  // A donor recorded without an email had a record of its own for this gift: it goes with it. Best effort: the gifts
  // are gone already, so a failure here never fails the removal (the nightly sweep finishes it).
  const donorsRemoved = await dropLeftOverDonorsSafely(args.charityId, rows ?? []);
  // Proof that covered only these gifts supports nothing now: removed with its file (02/12/2026). Best effort too
  // (review 07/12/2026): the gifts are gone already, so a failure never fails the removal or loses the audit entry.
  const proofLeft = !(await dropEmptyProofsSafely(args.charityId));
  await logAudit({
    actorUserId: args.userId,
    action: "gifts.removed",
    entityType: "charity",
    entityId: args.charityId,
    details: {
      removed: ids.length,
      importId: args.importId ?? null,
      donorsRemoved: donorsRemoved ?? 0,
      ...(donorsRemoved === null ? { donorsLeftForTonight: true } : {}),
      ...(proofLeft ? { emptyProofLeft: true } : {}),
    },
  });
  return { ok: true, removed: ids.length };
}

/**
 * For the "Remove" question: how many of these recorded gifts are from a donor recorded without an email (no email, no
 * account), whose record goes with the gift. Keyed by the gift id (one gift) or the import id (whole imports).
 */
export async function giftsWithoutEmail(charityId: string, scope: { donationId: string } | { importIds: string[] }): Promise<Map<string, number>> {
  const db = createAdminClient();
  const out = new Map<string, number>();
  const gifts: { id: string; import_id: string | null; donor_id: string }[] = [];
  if ("donationId" in scope) {
    const { data, error } = await db.from("donations").select("id, import_id, donor_id").eq("charity_id", charityId).eq("gateway", "recorded").eq("id", scope.donationId);
    if (error) throw error;
    gifts.push(...((data ?? []) as typeof gifts));
  } else if (scope.importIds.length) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from("donations")
        .select("id, import_id, donor_id")
        .eq("charity_id", charityId)
        .eq("gateway", "recorded")
        .in("import_id", scope.importIds)
        .order("id")
        .range(from, from + 999);
      if (error) throw error;
      gifts.push(...((data ?? []) as typeof gifts));
      if (!data || data.length < 1000) break;
    }
  }
  const donorIds = [...new Set(gifts.map((g) => g.donor_id))];
  const bare = new Set<string>();
  for (let i = 0; i < donorIds.length; i += 200) {
    const { data, error } = await db.from("donors").select("id").in("id", donorIds.slice(i, i + 200)).is("email", null).is("user_id", null);
    if (error) throw error;
    for (const d of data ?? []) bare.add(d.id as string);
  }
  for (const g of gifts) {
    if (!bare.has(g.donor_id)) continue;
    const key = "donationId" in scope ? g.id : (g.import_id ?? "");
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

/** A short fingerprint of a file's text, so "Import" records exactly the file that was checked. */
export function fileFingerprint(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

/** The charity's recent imports, newest first, with the gifts still recorded from each (some may have been removed one by one). */
export async function listImports(charityId: string) {
  const db = createAdminClient();
  const { data, error } = await db.from("gift_imports").select("id, file_name, created_at").eq("charity_id", charityId).order("created_at", { ascending: false }).limit(20);
  if (error) throw error;
  const imports = (data ?? []) as { id: string; file_name: string; created_at: string }[];
  const live = new Map<string, { gifts: number; cents: number }>();
  if (imports.length) {
    // In pages: twenty imports can hold far more than the 1 000 rows the database returns at a time.
    for (let from = 0; ; from += 1000) {
      const { data: rows, error: rowError } = await db
        .from("donations")
        .select("import_id, amount_cents")
        .eq("charity_id", charityId)
        .in("import_id", imports.map((i) => i.id))
        .order("id")
        .range(from, from + 999);
      if (rowError) throw rowError;
      for (const r of rows ?? []) {
        const t = live.get(r.import_id as string) ?? { gifts: 0, cents: 0 };
        t.gifts += 1;
        t.cents += Number(r.amount_cents);
        live.set(r.import_id as string, t);
      }
      if (!rows || rows.length < 1000) break;
    }
  }
  return imports
    .map((i) => ({ ...i, gifts: live.get(i.id)?.gifts ?? 0, total_cents: live.get(i.id)?.cents ?? 0 }))
    .filter((i) => i.gifts > 0);
}

/**
 * Imports with no gifts left (removed as a whole, or one by one) are cleared away, so the corrected file can be
 * imported again. An import that still has gifts is kept.
 */
export async function dropEmptyImports(charityId: string, importIds: string[]) {
  const db = createAdminClient();
  for (const id of importIds) {
    const { count, error } = await db.from("donations").select("id", { count: "exact", head: true }).eq("import_id", id);
    if (error) throw error;
    if (!count) {
      const del = await db.from("gift_imports").delete().eq("id", id).eq("charity_id", charityId);
      if (del.error) throw del.error;
    }
  }
}
