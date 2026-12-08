import "server-only";
import { logAudit } from "@/lib/audit";
import { getEmailTransport } from "@/lib/email";
import { hashedKey } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { certificateKey } from "@/lib/receipts/review";
import { ERASE_KEPT_TEXT } from "@/lib/delete-account";
import { eraseDonorProofs } from "@/lib/charity/gift-proof-store";
import { INVITE_EMAIL_REMOVED } from "@/lib/charity/invites";
import { CERTIFICATE_KINDS, TEAM_KINDS, namesFrom, recordedGiftNamesThem, scrubCertificateDetails } from "./scrub-actions";

export type EraseSummary = {
  donors: number;
  checkout_details: number;
  monthly_stopped: number;
  giving_choices: number;
  messages: number;
  gateway_records: number;
  /**
   * Other records with their address that were removed or cleared: the launch list, "Request a charity" asks and
   * charities' imported contacts (review 03/12/2026: a guest with only these was told "nothing was erased").
   */
  other_records: number;
  /**
   * Proof documents a charity added for their gifts recorded by hand that were deleted, file and records (decision 9,
   * 07/12/2026). Proof behind an s18A receipt, or that also covers another donor's gift, is kept.
   */
  proof_documents: number;
  /** The sign-in account was deleted too. False when there was none or it could not be (see `note`). */
  accountDeleted: boolean;
  note?: string;
};

const UUID = /^[0-9a-f-]{36}$/i;
/** A table whose migration hasn't run yet: nothing in it to erase. */
const isMissingTable = (e: { code?: string } | null | undefined) => e?.code === "PGRST205" || e?.code === "42P01";

/** What stays after an erasure, in words a person can read (one source: src/lib/delete-account.ts, DRAFT for Yosef). */
export { ERASE_KEPT_TEXT };

/**
 * Erase everything that identifies a person, keeping only the records tax law requires
 * (donation amounts and dates, issued s18A receipts, and for gifts on an issued s18A receipt the
 * names, numbers and address the charity reports to SARS in its IT3(d) file). Either by their account, or, for a
 * donor who never had one, by the email address they gave with, or, for a donor a charity recorded without an email
 * (20261204000001: each such gift has a donor record of its own, with no address to find it by), by that donor record.
 *
 * Order matters: everything that finds the person by their donor records or address (charities' notes, tags,
 * follow-ups, journeys, thank-yous, activity rows, imported contact lists) is cleared first, and the database erasure, which removes that
 * address and the link to their account, comes after (13/11/2026: done the other way round, an erasure that stopped
 * part way could never be finished, since pressing again found nobody). The confirmation email follows (to the
 * address read beforehand), and the sign-in account is deleted last (deleting it also removes their open privacy
 * request, so the audit log is the lasting record). Safe to run again.
 */
export async function eraseDonor(args: {
  userId?: string;
  email?: string;
  /**
   * Donor records to erase by their id (review 04/12/2026: a donor a charity recorded without an email had no other way
   * to be found). Only for records with no address and no account: the caller checks that (Admin finds them on the
   * charity's donor page), since the address or account would find their other records too.
   */
  donorIds?: string[];
  actorUserId: string;
  /** The audit action to record (default "privacy.donor_erased"). The in-app deletion records its own. */
  auditAction?: string;
  /** The confirmation email's words, instead of the default (the in-app deletion's own, 25/11/2026). `keptForWork`: the sign-in account had to stay. */
  confirmationEmail?: (opts: { keptForWork: boolean }) => { subject: string; text: string };
  /**
   * Send the confirmation only when this run really deleted the sign-in account (the in-app deletion's email says "your
   * account has been deleted", so it is never sent while the account still exists, or a second time on a repeat).
   */
  emailOnlyWhenAccountDeleted?: boolean;
}): Promise<EraseSummary> {
  const db = createAdminClient();
  const userId = args.userId && UUID.test(args.userId) ? args.userId : undefined;
  let email = args.email?.trim().toLowerCase();
  const byId = [...new Set((args.donorIds ?? []).filter((id) => UUID.test(id)))];
  if (!userId && !email && !byId.length) throw new Error("Say whose information to erase.");
  // By record only a donor with no address and no account: those find their other records too, so erasing one record
  // alone would leave the rest (review 04/12/2026). Refused before anything changes.
  if (byId.length) {
    const { data, error } = await db.from("donors").select("id, email, user_id").in("id", byId);
    if (error) throw error;
    const found = (data ?? []).filter((d) => byId.includes(d.id as string));
    if (found.some((d) => d.user_id || (typeof d.email === "string" && !d.email.endsWith("@erased.invalid")))) {
      throw new Error("Nothing was erased: a donor with an email address or a sign-in account is erased by that, so every record of theirs goes.");
    }
  }

  if (userId && !email) {
    const { data, error } = await db.from("profiles").select("email").eq("id", userId).maybeSingle();
    if (error) throw error;
    email = (data?.email as string | undefined)?.toLowerCase();
  }

  // Every donor record that is theirs: linked to their account, or given with their address. The addresses on the
  // records linked to their account are theirs too (a charity may have imported them under any of them).
  const ids = new Set<string>(byId);
  const theirEmails = new Set<string>();
  if (userId) {
    const { data, error } = await db.from("donors").select("id, email").eq("user_id", userId);
    if (error) throw error;
    for (const d of data ?? []) {
      ids.add(d.id as string);
      if (typeof d.email === "string") theirEmails.add(d.email.trim().toLowerCase());
    }
  }
  if (email) {
    theirEmails.add(email);
    const { data, error } = await db.from("donors").select("id").eq("email", email);
    if (error) throw error;
    for (const d of data ?? []) ids.add(d.id as string);
  }

  // The names they gave and the charities they gave to, read before their details are erased: the s18A receipt
  // check's action records (shown on each charity's Activity page) name them.
  const theirNames = new Set<string>();
  const theirCharities = new Set<string>();
  // Every address they used, also those typed at a checkout, for the rate limiter's records (see below).
  const limitEmails = new Set<string>(theirEmails);
  if (ids.size) {
    const gifts = await allPages((from) => db.from("donations").select("id, charity_id").in("donor_id", [...ids]).order("id").range(from, from + 999));
    for (const g of gifts) if (typeof g.charity_id === "string") theirCharities.add(g.charity_id);
    const giftIdList = gifts.map((g) => g.id as string);
    for (let i = 0; i < giftIdList.length; i += 500) {
      const rows = await allPages((from) =>
        db.from("donation_checkout_details").select("donation_id, email, first_name, last_name, organisation_name").in("donation_id", giftIdList.slice(i, i + 500)).order("donation_id").range(from, from + 999),
      );
      for (const n of namesFrom(rows as { first_name?: string | null; last_name?: string | null; organisation_name?: string | null }[])) theirNames.add(n);
      for (const r of rows) if (typeof r.email === "string") limitEmails.add(r.email.trim().toLowerCase());
    }
  }

  let proofDocuments = 0;
  if (ids.size) {
    // What charities wrote or set about this person (notes, follow-ups, tags) goes with them.
    // Their place on charities' appeal send lists goes too (review 23/11/2026); the appeal itself stays.
    for (const table of ["charity_donor_notes", "charity_donor_reminders", "charity_donor_tags", "charity_appeal_recipients"] as const) {
      const { error: careError } = await db.from(table).delete().in("donor_id", [...ids]);
      if (careError) throw careError;
    }
    // The private note a charity wrote on a receipt decision about them (review 23/11/2026). The decision stays.
    const { error: noteError } = await db.from("receipt_plan_decisions").update({ note: null }).in("donor_id", [...ids]);
    if (noteError) throw new Error(`Could not erase: ${noteError.message}`);
    // Their place on charities' donor journeys (the send log goes with it). Until the journey's migration has run there
    // is no such table, and that must never stop an erasure.
    const { error: journeyError } = await db.from("charity_journey_enrolments").delete().in("donor_id", [...ids]);
    if (journeyError && journeyError.code !== "PGRST205" && journeyError.code !== "42P01") throw new Error(`Could not erase: ${journeyError.message}`);
    // The charities' personal thank-yous to them, and their name in the dashboard's "what just happened" rows.
    const { error: thanksError } = await db.from("charity_donor_thanks").delete().in("donor_id", [...ids]);
    if (thanksError) throw new Error(`Could not erase: ${thanksError.message}`);
    // Charities' thank-yous shown in the app to them (24/11/2026). Before that table's migration there are none.
    const { error: inAppError } = await db.from("donor_messages").delete().in("donor_id", [...ids]);
    if (inAppError && !isMissingTable(inAppError)) throw new Error(`Could not erase: ${inAppError.message}`);
    // Filtered in the database and read in pages: the history of every charity is far more than one page.
    const actions = await allPages((from) =>
      db.from("charity_actions").select("id, details").eq("kind", "donor_thanked").in("details->>donorId", [...ids]).order("id").range(from, from + 999),
    );
    for (const a of actions) {
      const details = (a.details ?? {}) as Record<string, unknown>;
      if (typeof details.donorId === "string" && ids.has(details.donorId)) {
        const { error: e } = await db.from("charity_actions").update({ details: { ...details, name: "a donor" } }).eq("id", a.id);
        if (e) throw new Error(`Could not erase: ${e.message}`);
      }
    }
    // A gift a charity recorded for them names them in its "what just happened" row too: found by the donor record it
    // was recorded for (kept on the row since 30/11/2026, so also after the gift was taken back), in any charity, and,
    // for older rows, by their gifts in the charities they gave to.
    const theirGifts = await allPages((from) => db.from("donations").select("id").in("donor_id", [...ids]).order("id").range(from, from + 999));
    const giftIds = new Set(theirGifts.map((g) => g.id as string));
    const byDonor = await allPages((from) =>
      db.from("charity_actions").select("id, details, undo").eq("kind", "gift_recorded").in("details->>donorId", [...ids]).order("id").range(from, from + 999),
    );
    const byGift = giftIds.size && theirCharities.size
      ? await allPages((from) => db.from("charity_actions").select("id, details, undo").eq("kind", "gift_recorded").in("charity_id", [...theirCharities]).order("id").range(from, from + 999))
      : [];
    const seen = new Set<string>();
    for (const a of [...byDonor, ...byGift]) {
      if (seen.has(a.id as string) || !recordedGiftNamesThem(a, giftIds, ids)) continue;
      seen.add(a.id as string);
      const { error: e } = await db.from("charity_actions").update({ details: { ...((a.details ?? {}) as Record<string, unknown>), name: "a donor" } }).eq("id", a.id);
      if (e) throw new Error(`Could not erase: ${e.message}`);
    }
    // Proof a charity added for their gifts recorded by hand (a deposit slip, an EFT confirmation): deleted, file and
    // records, unless it backs an s18A receipt (the charity's tax records) or also covers another donor's gift (decision
    // 9, 07/12/2026). Found by their gifts, which stay, so a repeat finds what is left.
    proofDocuments = (await eraseDonorProofs([...giftIds], args.actorUserId).catch((e: unknown) => {
      throw new Error(`Could not erase: ${e instanceof Error ? e.message : String(e)}`);
    })).removed;
  }
  // Their name on the s18A receipt check's records, in the charities they gave to. Found by the certificate key
  // already on each record (details.key, worked out from the charity, tax year, donor record and identity of each
  // decision), so a name spelt differently on an earlier gift is removed too; the names on their gifts still catch
  // a record whose decision has since been removed (a reopened certificate).
  const certKeys = new Set<string>();
  if (ids.size) {
    const decisions = await allPages((from) =>
      db.from("receipt_plan_decisions").select("id, charity_id, tax_year, donor_id, donor_identity").in("donor_id", [...ids]).order("id").range(from, from + 999),
    );
    for (const d of decisions) certKeys.add(certificateKey(d.charity_id as string, d.tax_year as number, d.donor_id as string, (d.donor_identity as string | null) ?? ""));
  }
  if ((theirNames.size || certKeys.size) && theirCharities.size) {
    const certs = await allPages((from) =>
      db.from("charity_actions").select("id, details").in("kind", [...CERTIFICATE_KINDS]).in("charity_id", [...theirCharities]).order("id").range(from, from + 999),
    );
    for (const a of certs) {
      const scrubbed = scrubCertificateDetails((a.details ?? {}) as Record<string, unknown>, theirNames, certKeys);
      if (scrubbed) {
        // The undo of an edited certificate holds the old and new name and address, so it goes too (13/11/2026).
        const { error: e } = await db.from("charity_actions").update({ details: scrubbed, undo: null }).eq("id", a.id);
        if (e) throw new Error(`Could not erase: ${e.message}`);
      }
    }
  }
  // If they were on a charity's team, their address goes from the team rows of "what just happened" as well.
  // Their email on the landing page's launch list (10/11/2026), if they left it there. Until that migration has run
  // there is no such table, and that must never stop an erasure.
  let otherRecords = 0;
  if (email) {
    const { error: listError, count: listCount } = await db.from("launch_list").delete({ count: "exact" }).eq("email", email);
    otherRecords += listCount ?? 0;
    if (listError && listError.code !== "PGRST205" && listError.code !== "42P01") throw new Error(`Could not erase: ${listError.message}`);
  }
  // Their "Request a charity" asks (15/11/2026): by their account, or by the email they left to hear when it joins.
  // Until that migration has run there is no such table, and that must never stop an erasure.
  {
    const gone = (code: string | undefined) => code === "PGRST205" || code === "42P01";
    if (userId) {
      const { error: e, count } = await db.from("charity_requests").delete({ count: "exact" }).eq("requested_by", userId);
      if (e && !gone(e.code)) throw new Error(`Could not erase: ${e.message}`);
      otherRecords += count ?? 0;
    }
    if (email) {
      // A request made without signing in, with their address, is all theirs and goes.
      const { error: e, count } = await db.from("charity_requests").delete({ count: "exact" }).eq("notify_email", email).is("requested_by", null);
      if (e && !gone(e.code)) throw new Error(`Could not erase: ${e.message}`);
      otherRecords += count ?? 0;
      // A request another signed-in donor made, with this address to hear back (review 23/11/2026), stays theirs: only
      // this person's address and the agreement that went with it are cleared (the same split as the data download).
      const { error: e2, count: cleared } = await db.from("charity_requests").update({ notify_email: null, consent_version: null }, { count: "exact" }).eq("notify_email", email);
      if (e2 && !gone(e2.code)) throw new Error(`Could not erase: ${e2.message}`);
      otherRecords += cleared ?? 0;
    }
  }
  // A charity's own imported copy of them (its contact list, 02/11/2026), and that contact's tags, which go with it
  // (the tags' foreign key cascades). Matched on the whole address only: an exact match, never a pattern, so a "_" or
  // "%" in an address can never reach anyone else's. Imported addresses are kept lower-case. Before the database
  // erasure, which blanks the addresses on their donor records (decided 20/11/2026, Yehuda).
  for (const address of theirEmails) {
    if (address.endsWith("@erased.invalid")) continue;
    const { error: e, count } = await db.from("charity_contacts").delete({ count: "exact" }).eq("email", address);
    if (e) throw new Error(`Could not erase: ${e.message}`);
    otherRecords += count ?? 0;
  }
  // Invitations Givezy sent to their address to list a charity (security check of 08/12/2026). Admin types the address
  // as given, so rows are found ignoring case, then kept only when the whole address matches (review 08/12/2026: a "*"
  // in an address is a wildcard to the database, so the pattern alone could reach other people's), and changed by id.
  // An unused one goes; a used one stays, as it shows which charity it started, with the address swapped for the
  // erased stand-in.
  for (const address of theirEmails) {
    if (address.endsWith("@erased.invalid")) continue;
    const exact = address.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const found = await allPages((from) => db.from("charity_invites").select("id, contact_email, used_at").ilike("contact_email", exact).order("id").range(from, from + 999));
    const mine = found.filter((r) => typeof r.contact_email === "string" && r.contact_email.trim().toLowerCase() === address);
    const unused = mine.filter((r) => !r.used_at).map((r) => r.id as string);
    const used = mine.filter((r) => r.used_at).map((r) => r.id as string);
    if (unused.length) {
      const { error: e, count } = await db.from("charity_invites").delete({ count: "exact" }).in("id", unused).is("used_at", null);
      if (e) throw new Error(`Could not erase: ${e.message}`);
      otherRecords += count ?? 0;
    }
    if (used.length) {
      const { error: e, count } = await db.from("charity_invites").update({ contact_email: INVITE_EMAIL_REMOVED }, { count: "exact" }).in("id", used);
      if (e) throw new Error(`Could not erase: ${e.message}`);
      otherRecords += count ?? 0;
    }
  }
  if (email) {
    const exact = email.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const teamRows = await allPages((from) =>
      db.from("charity_actions").select("id, details").in("kind", [...TEAM_KINDS]).ilike("details->>email", exact).order("id").range(from, from + 999),
    );
    for (const a of teamRows) {
      const details = (a.details ?? {}) as Record<string, unknown>;
      if (typeof details.email === "string" && details.email.toLowerCase() === email) {
        const { error: e } = await db.from("charity_actions").update({ details: { ...details, email: "A team member" } }).eq("id", a.id);
        if (e) throw new Error(`Could not erase: ${e.message}`);
      }
    }
  }
  // Their address in the rate limiter's short-lived records (review 23/11/2026). The limiter keeps a keyed one-way
  // stand-in, never the address ("email#…", or "email#…|ip#…" for an email together with an internet address), so it
  // is worked out here with the limiter's own key; the database can't. An exact match, or that stand-in and a "|".
  for (const address of limitEmails) {
    if (address.endsWith("@erased.invalid")) continue;
    const key = hashedKey("email", address);
    if (!key) continue;
    const { error: exactError } = await db.from("rate_limit_events").delete().eq("key", key);
    if (exactError) throw new Error(`Could not erase: ${exactError.message}`);
    const { error: pairError } = await db.from("rate_limit_events").delete().like("key", `${key.replace(/[\\%_]/g, (ch) => `\\${ch}`)}|%`);
    if (pairError) throw new Error(`Could not erase: ${pairError.message}`);
    // A gift start ("<gift id>|email#…", giving-guard.ts rememberGiftStart) pairs one of their gifts with that stand-in.
    const { error: startError } = await db.from("rate_limit_events").delete().eq("bucket", "checkout-start").like("key", `%|${key.replace(/[\\%_]/g, (ch) => `\\${ch}`)}`);
    if (startError) throw new Error(`Could not erase: ${startError.message}`);
  }
  // Last of the database steps: their details, address and the link to their account (see the order above).
  const { data: counts, error } = await db.rpc("erase_donor_data", { p_donor_ids: [...ids] });
  if (error) throw new Error(`Could not erase: ${error.message}`);
  const c = (counts ?? {}) as Record<string, number>;

  const summary: EraseSummary = {
    donors: c.donors ?? 0,
    checkout_details: c.checkout_details ?? 0,
    monthly_stopped: c.monthly_stopped ?? 0,
    giving_choices: c.giving_choices ?? 0,
    messages: c.messages ?? 0,
    gateway_records: c.gateway_records ?? 0,
    other_records: otherRecords,
    proof_documents: proofDocuments,
    accountDeleted: false,
  };

  // The sign-in account stays on purpose (they run a charity or the platform): the email says so, and only then.
  let keptForWork = false;
  /** This run deleted the sign-in account (not "it was already gone"). */
  let accountDeletedNow = false;
  if (userId) {
    // Their own records kept against the account go in every case, also when the account itself has to stay
    // (they run a charity or the platform): income log, giving elsewhere, private notes, saved charities, giving-target settings, the saved card.
    for (const table of ["maaser_income_entries", "external_giving_entries", "donation_private_notes", "favourites", "maaser_settings", "saved_cards", "card_save_requests"]) {
      const { error: ownError } = await db.from(table).delete().eq("user_id", userId);
      if (ownError) throw new Error(`Could not erase their ${table.replace(/_/g, " ")}: ${ownError.message}`);
    }
    // Charities' thank-yous shown to them in the app (24/11/2026), also any no longer tied to a donor record.
    const { error: inAppError } = await db.from("donor_messages").delete().eq("user_id", userId);
    if (inAppError && !isMissingTable(inAppError)) throw new Error(`Could not erase their messages from charities: ${inAppError.message}`);
    const blocked = await accountBlocker(userId);
    if (blocked) {
      keptForWork = true;
      summary.note = blocked;
      // The account stays for their charity or platform work, without the name they gave as a donor
      // or how they described their giving.
      const { error: nameError } = await db.from("profiles").update({ full_name: null, giver_type: null }).eq("id", userId);
      if (nameError) throw new Error(`Could not erase their name: ${nameError.message}`);
    } else {
      // Their own account agreement goes with them. A charity's declarations stay with the charity
      // (the person's link to them is cleared when the account is deleted).
      const { error: consentError } = await db.from("consents").delete().eq("user_id", userId).eq("kind", "account");
      if (consentError) throw new Error(`Could not remove their agreement records: ${consentError.message}`);
      const { error: delError } = await db.auth.admin.deleteUser(userId);
      // Running the erasure again after the account is gone is not a failure.
      if (delError && delError.status !== 404) summary.note = `Their sign-in account could not be deleted: ${delError.message}`;
      else {
        summary.accountDeleted = true;
        accountDeletedNow = !delError;
      }
    }
  }

  // Tell them once it is done and something was erased: donor records, the sign-in account itself (someone who
  // signed in but never gave was promised an email too, sweep of 18/11/2026), or other records with their address
  // (review 03/12/2026). The address is gone from our records now, so we use the one we read before.
  const sendConfirmation = args.emailOnlyWhenAccountDeleted ? accountDeletedNow : summary.donors > 0 || summary.accountDeleted || summary.other_records > 0;
  if (email && sendConfirmation) {
    try {
      const message = args.confirmationEmail
        ? args.confirmationEmail({ keptForWork })
        : {
            subject: "Your information has been erased",
            text: `As you asked, we have erased the information that identifies you from Givezy.\n\n${ERASE_KEPT_TEXT}${keptForWork ? "\n\nOne exception: your sign-in account stays, with your email address on it, because you manage a charity or run the platform." : ""}\n\nGivezy`,
          };
      await getEmailTransport().send({ to: email, ...message });
    } catch (e) {
      console.error("[erase] confirmation email not sent", e);
    }
  }

  // Counts only: no names or addresses in the audit log.
  await logAudit({
    actorUserId: args.actorUserId,
    action: args.auditAction ?? "privacy.donor_erased",
    entityType: userId ? "user" : "donor",
    entityId: userId ?? (byId.length === 1 && !email ? byId[0] : null),
    details: { ...summary },
  });
  return summary;
}

/**
 * Whether Admin can erase this donor record on its own, from the charity's donor page (review 04/12/2026). Only a record
 * with no email and no account ("recorded"): a charity recorded their gift without an email, so nothing else finds them.
 * A record with an address or an account is erased by that, on Admin, Privacy requests, so every record of theirs goes.
 */
export type DonorRecordErasure = "recorded" | "erased" | "has_email" | "has_account" | "not_found";

export async function donorRecordErasure(donorId: string, charityId: string): Promise<DonorRecordErasure> {
  if (!UUID.test(donorId) || !UUID.test(charityId)) return "not_found";
  const db = createAdminClient();
  const [{ data: donor, error }, { count, error: giftError }] = await Promise.all([
    db.from("donors").select("email, user_id, erased_at").eq("id", donorId).maybeSingle(),
    // Only a donor of the charity whose page it is on.
    db.from("donations").select("id", { count: "exact", head: true }).eq("donor_id", donorId).eq("charity_id", charityId),
  ]);
  if (error) throw error;
  if (giftError) throw giftError;
  if (!donor || !count) return "not_found";
  if (donor.erased_at || (typeof donor.email === "string" && donor.email.endsWith("@erased.invalid"))) return "erased";
  if (donor.user_id) return "has_account";
  if (donor.email) return "has_email";
  return "recorded";
}

/** Why a donor record can't be erased from its page, in plain words: nothing was erased, and where to do it instead. */
export const DONOR_RECORD_REFUSED: Record<"erased" | "has_email" | "has_account" | "not_found", string> = {
  erased: "Nothing was erased: their information has already been erased.",
  has_email:
    "Nothing was erased. This donor gave with an email address: erase them by that address on Admin, Privacy requests, so every record with it goes.",
  has_account: "Nothing was erased. This donor has a sign-in account: erase them from their delete request on Admin, Privacy requests.",
  not_found: "Nothing was erased. That donor wasn't found at this charity. They may have been removed since: open the Donors list again.",
};

/** True when an account exists for this address, so the person must be erased from their own request instead. */
export async function hasAccountFor(email: string): Promise<boolean> {
  const { count, error } = await createAdminClient()
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("email", email.trim().toLowerCase());
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Why a sign-in account must stay (it belongs to someone who runs a charity or the platform), or null. */
async function accountBlocker(userId: string): Promise<string | null> {
  const db = createAdminClient();
  const [{ data: profile }, { count: charities }] = await Promise.all([
    db.from("profiles").select("role").eq("id", userId).maybeSingle(),
    db.from("charity_admins").select("user_id", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  if (profile?.role === "platform_admin") return "Their sign-in account was kept because they are a platform admin.";
  if ((charities ?? 0) > 0) return "Their sign-in account was kept because they manage a charity. Remove them from the charity first.";
  return null;
}

/** Every row of a query, page by page (the database returns at most 1 000 rows at a time). */
async function allPages<T extends Record<string, unknown>>(page: (from: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from);
    if (error) throw new Error(`Could not erase: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
