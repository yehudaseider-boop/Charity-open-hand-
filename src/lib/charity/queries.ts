import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/auth";
import { requireSecondStep } from "@/lib/mfa";
import { currentNext } from "@/lib/current-path";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { createPublicClient } from "@/lib/supabase/public";
import type { DocumentType } from "./validation";
import { can } from "./permissions";
import { viewerRole } from "./team";
import { UPDATE_VIDEO_COLUMNS, withUpdateVideos, type ProfileVideo } from "./video";

export const CHARITY_FIELDS =
  "id, slug, quickgive_code, name_en, legal_name_en, description_en, funds_use_en, thank_you_en, impact_en, impact_unit_cents, impact_unit_one, impact_unit_many, suggested_amounts_cents, website, logo_path, cover_path, npo_number, pbo_number, s18a_reference, address_line1, address_line2, suburb, city, postal_code, status, rejection_reason, is_verified, verified_at, is_s18a, s18a_confirmed_at, mandate_signed_at, mandate_document_path, gateway, gateway_subaccount_ref, approved_at, created_at, updated_at";

export const PRIVATE_FIELDS =
  "charity_id, contact_name, contact_email, contact_phone, bank_name, bank_account_holder, bank_account_last4, bank_branch_code, bank_verified_at, notify_donations";
/**
 * What the dashboard reads for every member, by the server after the access check (07/12/2026; it was read as the
 * person, but a viewer can no longer read the row: migration 20261207000020). The contact columns are blanked for a role
 * without "details" (a viewer); the bank columns are closed to browsers (migration 20261110000009).
 */
const MEMBER_PRIVATE_FIELDS = "charity_id, contact_name, contact_email, contact_phone, notify_donations";
const NO_CONTACT = { contact_name: null, contact_email: null, contact_phone: null };
const BANK_FIELDS = "bank_name, bank_account_holder, bank_account_last4, bank_branch_code, bank_verified_at";
const NO_BANK = { bank_name: null, bank_account_holder: null, bank_account_last4: null, bank_branch_code: null, bank_verified_at: null };

export type PrivateRow = {
  charity_id: string; contact_name: string | null; contact_email: string | null; contact_phone: string | null;
  bank_name: string | null; bank_account_holder: string | null; bank_account_last4: string | null; bank_branch_code: string | null;
  bank_verified_at: string | null; notify_donations: boolean | null;
  /** A bank account is saved (the account itself is only filled in for the owner and finance). */
  bank_set: boolean;
  /** A contact person and email are saved (the details themselves are left out for a viewer). */
  contact_set: boolean;
};

export type CharityDocument = {
  id: string;
  document_type: DocumentType;
  file_name: string;
  storage_path: string;
  signed_on: string | null;
  uploaded_at: string;
};

/**
 * Everything about one charity, read as the signed-in person. Row-level
 * security decides access: a stranger gets "not found".
 */
export const loadCharityForManager = cache(async function loadCharityForManager(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const admin = createAdminClient();
  // The access checks and the person's role start at once, while Supabase confirms the sign-in (24/11/2026: one
  // trip for all three, where the sign-in and then the checks were two, on every dashboard page). They run as the
  // person the verified sign-in token names (the database checks that signature itself), and nothing about the
  // charity is read, and none of their answers used, until the sign-in is confirmed, the second step passed (admins
  // prove it first: until then the database shows them nothing) and the check says they may manage it.
  const access = Promise.all([supabase.rpc("is_charity_admin", { target: id }), supabase.rpc("is_platform_admin")]);
  access.catch(() => {});
  const roleStarted = viewerRole(id).then((role) => ({ role }), (error: unknown) => ({ error }));
  const viewer = await getViewer();
  if (viewer && (viewer.isPlatformAdmin || viewer.managedCharityIds.includes(id))) {
    // Back to the page asked for (not just the overview) once the code is in.
    await requireSecondStep(await currentNext(`/charity-admin/${id}`));
  }
  // Confirm management rights before reading anything private. The person's own role here is about them, not the
  // charity, and used only once the check has passed. A failure to read it is raised after the check, so a stranger
  // still gets "not found".
  const [[manageRead, adminRead], roleRead] = await Promise.all([access, roleStarted]);
  // Load test 10/12/2026: a database too busy to answer read as "may not manage it", so a charity's own team saw "not
  // found". A failed check is the page's error screen (Try again), never "not found" and never let through.
  if (viewer && (manageRead.error || adminRead.error)) throw manageRead.error ?? adminRead.error;
  const canManage = manageRead.data;
  const isAdmin = adminRead.data;
  if (!viewer || (!canManage && !isAdmin)) notFound();
  if ("error" in roleRead) throw roleRead.error;
  // The bank account: the owner and finance (and Givezy) only (team roles, 10/11/2026), read by the server after
  // that check. Everyone else gets the same shape with the bank left empty, and pages say who can see it.
  // Whether a bank account is saved (for the application's checklist) is known to everyone; the account itself isn't.
  const canBank = can(roleRead.role, "bank_view");
  // The charity's own contact person, email and phone: everyone but a viewer (Yehuda, 07/12/2026). Whether they are
  // saved (the application's checklist) is known to everyone, as with the bank account.
  const canDetails = can(roleRead.role, "details");

  // The rest in one trip, side by side (24/11/2026: the bank row and the bank letter used to wait for the others and
  // then for each other, three trips where one does).
  const [charity, priv, docs, cats, bankRow, letter] = await Promise.all([
    // Gateway and mandate fields are closed to every client, so the server reads
    // the charity row itself, now that it knows this person manages it.
    admin.from("charities").select(CHARITY_FIELDS).eq("id", id).maybeSingle(),
    admin.from("charity_private").select(MEMBER_PRIVATE_FIELDS).eq("charity_id", id).maybeSingle(),
    // The documents themselves: everyone but a viewer (Yehuda, 07/12/2026), read as the person (row-level security
    // decides, and keeps the bank letter to the owner and finance). For a viewer, only which kinds are uploaded (the
    // checklist), read by the server: that works the same before and after 20261207000021 closes them to viewers.
    canDetails
      ? supabase
          .from("charity_documents")
          .select("id, document_type, file_name, storage_path, signed_on, uploaded_at")
          .eq("charity_id", id)
          .order("uploaded_at")
      : admin.from("charity_documents").select("document_type").eq("charity_id", id),
    supabase.from("charity_categories").select("category_id").eq("charity_id", id),
    admin.from("charity_private").select(BANK_FIELDS).eq("charity_id", id).maybeSingle(),
    // Which documents are uploaded, for the application's checklist: the bank confirmation letter is only shown to
    // the owner and finance (team roles), but everyone who may submit needs to know it's there.
    canBank || !canDetails ? null : admin.from("charity_documents").select("id").eq("charity_id", id).eq("document_type", "bank_confirmation").limit(1),
  ]);
  if (charity.error) throw charity.error;
  if (!charity.data) notFound();

  if (priv.error) throw priv.error;
  let bank: Record<string, unknown> = NO_BANK;
  let bankSet = false;
  const contactSet = Boolean(priv.data?.contact_name && priv.data?.contact_email);
  if (priv.data) {
    if (bankRow.error) throw bankRow.error;
    const data = bankRow.data as Record<string, unknown> | null;
    bankSet = Boolean(data?.bank_account_last4 && data?.bank_branch_code);
    if (canBank) bank = data ?? NO_BANK;
  }

  if (docs.error) throw docs.error;
  const documents = canDetails ? ((docs.data ?? []) as CharityDocument[]) : [];
  let documentTypes = canDetails ? documents.map((d) => d.document_type) : [...new Set(((docs.data ?? []) as { document_type: DocumentType }[]).map((d) => d.document_type))];
  if (letter) {
    if (letter.error) throw letter.error;
    if (letter.data?.length && !documentTypes.includes("bank_confirmation")) documentTypes = [...documentTypes, "bank_confirmation"];
  }

  return {
    charity: charity.data,
    documentTypes,
    priv: priv.data ? ({ ...priv.data, ...(canDetails ? {} : NO_CONTACT), ...bank, bank_set: bankSet, contact_set: contactSet } as Record<string, unknown> as PrivateRow) : null,
    canBank,
    canDetails,
    documents,
    categoryIds: (cats.data ?? []).map((c) => c.category_id as string),
  };
});

export async function loadCategories() {
  // Public for everyone, so it never reads the request (the home page is served from cache).
  const supabase = createPublicClient();
  const { data, error } = await supabase
    .from("categories")
    .select("id, slug, name_en")
    .order("sort_order")
    .order("name_en");
  if (error) throw error;
  return data;
}

export function publicImageUrl(path: string | null): string | null {
  if (!path) return null;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/charity-public/${path}`;
}

export type CharityPhoto = { id: string; storage_path: string; caption_en: string | null; created_at: string };
export type CharityUpdate = { id: string; body_en: string; photo_path: string | null; created_at: string; video: ProfileVideo | null };

/** A charity's photos (oldest first) and latest updates, read under row-level security. */
export async function loadStories(charityId: string, updatesLimit = 20, client?: Awaited<ReturnType<typeof createClient>> | ReturnType<typeof createPublicClient>) {
  const supabase = client ?? (await createClient());
  const [photos, updates] = await Promise.all([
    supabase.from("charity_photos").select("id, storage_path, caption_en, created_at").eq("charity_id", charityId).order("created_at"),
    supabase.from("charity_updates").select("id, body_en, photo_path, created_at").eq("charity_id", charityId).order("created_at", { ascending: false }).limit(updatesLimit),
  ]);
  // A failed read is an error, never "none yet" (review 30/11/2026: the public page kept an empty list for a minute,
  // and the dashboard said "nothing yet").
  if (photos.error) throw photos.error;
  if (updates.error) throw updates.error;
  const rows = (updates.data ?? []) as Omit<CharityUpdate, "video">[];
  // An update's video is a bonus, read on its own: before its database change runs (or if it can't be read), every
  // update still shows, without one.
  const videos = rows.length
    ? await supabase.from("charity_updates").select(UPDATE_VIDEO_COLUMNS).in("id", rows.map((u) => u.id))
    : { data: [], error: null };
  return { photos: (photos.data ?? []) as CharityPhoto[], updates: withUpdateVideos(rows, videos.error ? null : videos.data) as CharityUpdate[] };
}
