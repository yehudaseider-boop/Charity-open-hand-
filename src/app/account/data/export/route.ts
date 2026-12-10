import { NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { decrypt } from "@/lib/crypto";
import { emailHashesToMatch } from "@/lib/email-fingerprint";
import { loadSavedCardInfo } from "@/lib/donations/saved-card";
import { hitRateLimit } from "@/lib/rate-limit";
import { signedInWithPassword } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Stops the download and goes back to the Your information page, which says so in plain words (week 1 break-it,
 * 10/12/2026: a bare line of text with no way back, and nothing logged, so nobody could tell which read had failed).
 * `part` names the read that failed, for the log only.
 */
function failed(request: Request, part: string, error?: unknown): NextResponse {
  const why = error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : error === undefined ? "" : String(error);
  console.error(`[data export] ${part} could not be read${why ? `: ${why}` : ""}`);
  return NextResponse.redirect(new URL("/account/data?export=failed", request.url), { status: 303 });
}

/** Every row of a read, page by page: the database returns at most 1 000 rows at a time and a silent cut would look complete. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) return { data: [], error };
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return { data: out, error: null };
}

/**
 * "Download my information" (POPIA section 23): everything we hold about the
 * signed-in person, read through row-level security so it can only ever be
 * their own. Encrypted values are decrypted for them; card details we never had.
 * Two things only the server may read are added for their own donations: the
 * details typed at checkout and the agreements ticked there.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // Givezy signs people in with an emailed code only; a password session gets nothing (src/lib/auth.ts).
  // An expired session gets the sign-in page, not a bare line of text.
  if (!user || (await signedInWithPassword(supabase))) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent("/account/data")}`, request.url), { status: 303 });
  // A limit that can't be checked refuses, with the same plain message as a failed read (crash check 08/12/2026).
  const limited = await hitRateLimit("data-export", [`user:${user.id}`], 5, 60).catch((e: unknown) => {
    console.error("[data export] limit not checked", e instanceof Error ? e.message : e);
    return null;
  });
  if (limited === null) return failed(request, "the download limit");
  if (limited) return NextResponse.redirect(new URL("/account/data?export=limit", request.url), { status: 303 });

  const [profile, donors, consents, requests, favourites, givingTarget, income, external, notes] = await Promise.all([
    supabase.from("profiles").select("email, full_name, giver_type, created_at").eq("id", user.id).maybeSingle(),
    supabase.from("donors").select("id, email, donor_type, first_name, last_name, phone, organisation_name, registration_number, contact_person, id_number_last4, tax_reference_last4, address_line1, address_line2, suburb, city, postal_code, age_confirmed_18_at, popia_consent_at, created_at").eq("user_id", user.id),
    supabase.from("consents").select("kind, policy_version, accepted_at").eq("user_id", user.id).order("accepted_at"),
    supabase.from("data_requests").select("kind, details, status, response, created_at, closed_at").eq("user_id", user.id),
    supabase.from("favourites").select("created_at, charities(name_en)").eq("user_id", user.id),
    supabase.from("maaser_settings").select("target_percent_ppm, updated_at").eq("user_id", user.id),
    supabase.from("maaser_income_entries").select("entry_date, amount_encrypted, note_encrypted, created_at").eq("user_id", user.id),
    supabase.from("external_giving_entries").select("entry_date, amount_cents, recipient_text, label, created_at").eq("user_id", user.id),
    supabase.from("donation_private_notes").select("donation_id, note, created_at").eq("user_id", user.id),
  ]);

  // A download with a missing part would look complete, so any read that fails stops it.
  const parts = { profile, donors, consents, requests, favourites, givingTarget, income, external, notes };
  const broken = Object.entries(parts).find(([, r]) => r.error);
  if (broken) return failed(request, broken[0], broken[1].error);

  // Filter by this person's own donor records: a platform admin's access to
  // everyone's donations must not end up in their personal download.
  const donorIds = (donors.data ?? []).map((d) => d.id as string);
  const donations: Record<string, unknown>[] = [];
  for (let page = 0; donorIds.length; page += 1000) {
    const { data, error } = await supabase
      .from("donations")
      .select("id, created_at, paid_at, status, amount_cents, refunded_cents, contribution_cents, total_charged_cents, wants_18a, is_anonymous, message, dedication_kind, dedication_name, tax_year, popia_consent_at, age_confirmed_at, charities(name_en)")
      .in("donor_id", donorIds)
      .order("created_at")
      .order("id")
      .range(page, page + 999);
    if (error) return failed(request, "donations", error);
    donations.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  // Charities' personal thank-you notes and s18A details reminders to this person (a server-only table; `kind` says which).
  const thanks = donorIds.length
    ? await readAll((from, to) => createAdminClient().from("charity_donor_thanks").select("kind, body, sent_at, charities(name_en)").in("donor_id", donorIds).order("sent_at").order("id").range(from, to))
    : { data: [], error: null };
  if (thanks.error) return failed(request, "thank-you notes", thanks.error);
  // Charities' donor journeys this person is on (a server-only table), with each email's step and dates: their own
  // rows only, by the donor ids established above. Before the journey's migration has run there are none.
  // Which journey (the charity's general one, a campaign's, or win-back) once journeys have kinds (20261110000011).
  const readJourneys = (withKind: boolean) =>
    createAdminClient()
      .from("charity_journey_enrolments")
      .select(
        `source, enrolled_at, status, stopped_reason, next_step, next_due_at, journey:charity_journeys(${withKind ? "kind, " : ""}charity:charities(name_en)), emails:charity_journey_sends(position, status, created_at, sent_at)`,
      )
      .in("donor_id", donorIds)
      .order("enrolled_at");
  let journeys = donorIds.length ? await readJourneys(true) : { data: [], error: null };
  if (journeys.error && (journeys.error.code === "42703" || journeys.error.code === "PGRST204" || journeys.error.code === "PGRST200")) journeys = await readJourneys(false);
  const journeysMissing = journeys.error && (journeys.error.code === "PGRST205" || journeys.error.code === "42P01");
  if (journeys.error && !journeysMissing) return failed(request, "donor journeys", journeys.error);
  const [myReceipts, monthly] = donorIds.length
    ? await Promise.all([
        readAll((from, to) => supabase.from("s18a_receipts").select("id, tax_year, amount_cents, issued_at, status, reference:details->>receipt_reference, donor_as_printed:details->donor").in("donor_id", donorIds).order("id").range(from, to)),
        readAll((from, to) =>
          supabase
            .from("recurring_donations")
            .select("id, created_at, status, amount_cents, contribution_cents, charge_day, next_charge_at, card_brand, card_last4, card_exp, wants_18a, is_anonymous, message, dedication_kind, dedication_name, ended_reason, charities(name_en)")
            .in("donor_id", donorIds)
            .order("id")
            .range(from, to),
        ),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  if (myReceipts.error || monthly.error) return failed(request, myReceipts.error ? "s18A receipts" : "monthly donations", myReceipts.error ?? monthly.error);

  // Per-donation details and checkout agreements are platform-admin-only tables, so they are read with
  // the service role, strictly for the donation ids established above as this person's own.
  const donationIds = donations.map((d) => d.id as string);
  const checkoutDetails: Record<string, unknown>[] = [];
  const checkoutAgreements: Record<string, unknown>[] = [];
  const admin = createAdminClient();
  for (let i = 0; i < donationIds.length; i += 500) {
    const ids = donationIds.slice(i, i + 500);
    const [details, agreements] = await Promise.all([
      admin
        .from("donation_checkout_details")
        .select("donation_id, donor_type, email, first_name, last_name, organisation_name, registration_number, contact_person, phone, id_number_last4, tax_reference_last4, address_line1, address_line2, suburb, city, postal_code, created_at")
        .in("donation_id", ids)
        .is("erased_at", null),
      admin.from("consents").select("kind, policy_version, accepted_at, donation_id").in("donation_id", ids).order("accepted_at"),
    ]);
    if (details.error || agreements.error) return failed(request, details.error ? "checkout details" : "checkout agreements", details.error ?? agreements.error);
    checkoutDetails.push(...((details.data ?? []) as Record<string, unknown>[]));
    checkoutAgreements.push(...((agreements.data ?? []) as Record<string, unknown>[]));
  }
  // Their private giving-kind choices, for their own donations, in pages of donation ids.
  const kinds: Record<string, unknown>[] = [];
  for (let i = 0; i < donationIds.length; i += 500) {
    const ids = donationIds.slice(i, i + 500);
    const r = await readAll((from, to) => supabase.from("donation_giving_kinds").select("donation_id, kind, label").in("donation_id", ids).order("donation_id").range(from, to));
    if (r.error) return failed(request, "giving kinds", r.error);
    kinds.push(...(r.data as Record<string, unknown>[]));
  }
  const open = (v: string | null) => {
    if (!v) return null;
    try {
      return decrypt(v);
    } catch {
      return "[could not be read]";
    }
  };

  // What charities keep about this person (review 20/11/2026: these were missing, though erasure removes them): their
  // notes, follow-ups and tags, the emails ("appeals") they were sent, and any copy of them a charity imported from its
  // own list (found by the account's email). Server-only tables, read with the service role for this person only.
  // A tag is joined by its own link (tag_id): the database also links the two tables through (tag_id, charity_id), and
  // without naming one it refuses the read, which stopped every donor's download until 10/12/2026.
  const accountEmailForCharities = (profile.data?.email as string | undefined)?.toLowerCase() ?? user.email?.toLowerCase() ?? null;
  const fromCharities = await Promise.all([
    donorIds.length ? readAll((from, to) => admin.from("charity_donor_notes").select("body, created_at, edited_at, charities(name_en)").in("donor_id", donorIds).order("created_at").order("id").range(from, to)) : { data: [], error: null },
    donorIds.length ? readAll((from, to) => admin.from("charity_donor_reminders").select("what, due_on, created_at, done_at, charities(name_en)").in("donor_id", donorIds).order("created_at").order("id").range(from, to)) : { data: [], error: null },
    donorIds.length ? readAll((from, to) => admin.from("charity_donor_tags").select("created_at, tag:charity_tags!charity_donor_tags_tag_id_fkey(name), charities(name_en)").in("donor_id", donorIds).order("tag_id").order("donor_id").range(from, to)) : { data: [], error: null },
    donorIds.length ? readAll((from, to) => admin.from("charity_appeal_recipients").select("status, sent_at, appeal:charity_appeals(subject, body, created_at), charities(name_en)").in("donor_id", donorIds).order("appeal_id").order("donor_id").range(from, to)) : { data: [], error: null },
    accountEmailForCharities
      ? admin.from("charity_contacts").select("first_name, last_name, organisation_name, email, phone, address_line1, address_line2, suburb, city, postal_code, note, created_at, charities(name_en)").eq("email", accountEmailForCharities) // imports store addresses in lower case (contacts.ts); exact, so "_" or "%" in an address never matches anyone else
      : { data: [], error: null },
  ]);
  const charityPart = fromCharities.findIndex((r) => r.error);
  if (charityPart >= 0) return failed(request, ["charity notes", "charity follow-ups", "charity tags", "charity emails", "charity imports"][charityPart], fromCharities[charityPart].error);
  const [charityNotes, charityFollowUps, charityTags, charityEmails, charityImported] = fromCharities.map((r) => r.data ?? []);

  // Their email choices (review 20/11/2026): thank-you emails stopped, and charities they asked to stop emailing them.
  // Kept by a hash of the address, never the address, so found by the hashes of the account's and their donor
  // records' addresses: only this person's own addresses, so never someone else's choices.
  const ownAddresses = [accountEmailForCharities, ...((donors.data ?? []) as { email?: string | null }[]).map((d) => d.email ?? null)].filter((e): e is string => Boolean(e?.trim()));
  // Keyed and, until every row is converted, the plain hash too (24/11/2026).
  const hashes = emailHashesToMatch(ownAddresses);
  const choices = hashes.length
    ? await Promise.all([
        admin.from("thank_you_opt_outs").select("created_at").in("email_hash", hashes),
        admin.from("charity_email_opt_outs").select("source, created_at, charities(name_en)").in("email_hash", hashes).order("created_at"),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  const choicePart = choices.findIndex((r) => r.error);
  if (choicePart >= 0) return failed(request, choicePart === 0 ? "thank-you email choice" : "charity email choices", choices[choicePart].error);
  const emailChoices = {
    // Since when every charity's thank-you emails are stopped for your address (empty if you never stopped them).
    thank_you_emails_stopped: choices[0].data ?? [],
    // Charities you asked not to email you (source: "checkout" when you ticked it while giving, "stop_link" from an
    // email's stop link, "charity" when the charity recorded your request).
    charities_you_stopped_emails_from: choices[1].data ?? [],
  };

  // Charities' thank-yous shown to them in the Givezy app (24/11/2026): read as them, so only their own. Before that
  // table's migration has run there are none.
  const inApp = await readAll((from, to) => supabase.from("donor_messages").select("subject, body, sent_at, read_at, charities(name_en)").eq("user_id", user.id).order("sent_at").order("id").range(from, to));
  const inAppMissing = inApp.error && ["PGRST205", "42P01"].includes((inApp.error as { code?: string }).code ?? "");
  if (inApp.error && !inAppMissing) return failed(request, "app messages", inApp.error);

  // Their place on the landing page's launch list (10/11/2026), found by the account's email; nothing before that
  // migration has run.
  const accountEmail = (profile.data?.email as string | undefined)?.toLowerCase() ?? user.email?.toLowerCase();
  const launch = accountEmail ? await createAdminClient().from("launch_list").select("email, consent_version, source, created_at").eq("email", accountEmail) : null;
  // Only a table that isn't there yet (before its migration) may be left out: any other failed read stops the download,
  // as everywhere on this route, so a section is never silently missing (review 30/11/2026).
  const tableMissing = (e: { code?: string } | null | undefined) => Boolean(e) && ["PGRST205", "42P01"].includes(e?.code ?? "");
  if (launch?.error && !tableMissing(launch.error)) return failed(request, "launch list", launch.error);
  const launchList = launch && !launch.error ? (launch.data ?? []) : [];

  // Their "Request a charity" asks (15/11/2026): by account, or by the email they left to hear when it joins.
  const requestCols = "name, town, link, note, notify_email, consent_version, came_from, status, notified_at, created_at";
  const [byAccount, byEmail] = await Promise.all([
    createAdminClient().from("charity_requests").select(requestCols).eq("requested_by", user.id),
    // Found by email only: someone else may have typed this address, so only what concerns this person (the charity
    // asked about, the address and the agreement), never the other person's town, link or note.
    accountEmail ? createAdminClient().from("charity_requests").select("name, notify_email, consent_version, status, created_at").eq("notify_email", accountEmail) : null,
  ]);
  for (const r of [byAccount, byEmail]) if (r?.error && !tableMissing(r.error)) return failed(request, "charity requests", r.error);
  const charityRequests = [...(byAccount.error ? [] : (byAccount.data ?? [])), ...(byEmail && !byEmail.error ? (byEmail.data ?? []) : [])].filter(
    (r, i, all) => all.findIndex((o) => o.created_at === r.created_at && o.name === r.name) === i,
  );

  // The saved card, as brand, last four digits and expiry only. The stored token is never included.
  let savedCard: Awaited<ReturnType<typeof loadSavedCardInfo>>;
  try {
    savedCard = await loadSavedCardInfo(user.id);
  } catch (e) {
    return failed(request, "the saved card", e);
  }

  const body = {
    about: "Everything Givezy holds about you, as at the time of download. Amounts are in cents (R1 = 100). A donation's refunded_cents is the part of it refunded to you: what the charity kept is amount_cents less refunded_cents. Times are in UTC, the standard for data files: South African time is 2 hours ahead (a time of 08:00 UTC is 10:00 in South Africa).",
    downloaded_at: new Date().toISOString(),
    account: profile.data,
    // ID and tax numbers as their last 4 digits only: a donor record can be shared by everyone who gave with one email.
    donor_details: donors.data ?? [],
    donations,
    // What was typed with each donation (for its s18A receipt and the donor's own record).
    donation_details: checkoutDetails,
    monthly_donations: monthly.data ?? [],
    saved_card: savedCard,
    giving_kinds: kinds,
    s18a_receipts: myReceipts.data ?? [],
    agreements: [...(consents.data ?? []), ...checkoutAgreements],
    thank_you_notes_from_charities: thanks.data ?? [],
    donor_journeys_from_charities: journeysMissing ? [] : (journeys.data ?? []),
    emails_from_charities: charityEmails,
    messages_from_charities_in_the_app: inAppMissing ? [] : inApp.data,
    charities_notes_about_you: charityNotes,
    charities_follow_ups_about_you: charityFollowUps,
    charities_tags_on_you: charityTags,
    charities_imported_lists_with_you: charityImported,
    email_choices: emailChoices,
    requests: requests.data ?? [],
    saved_charities: favourites.data ?? [],
    giving_target_settings: givingTarget.data ?? [],
    income_entries: (income.data ?? []).map((r) => ({
      entry_date: r.entry_date,
      amount: open(r.amount_encrypted as string | null),
      note: open(r.note_encrypted as string | null),
      created_at: r.created_at,
    })),
    giving_elsewhere: external.data ?? [],
    private_notes: notes.data ?? [],
    launch_list: launchList,
    charity_requests: charityRequests,
  };

  await logAudit({ actorUserId: user.id, action: "privacy.data_downloaded", entityType: "user", entityId: user.id });
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="my-givezy-information.json"',
      "Cache-Control": "no-store",
    },
  });
}
