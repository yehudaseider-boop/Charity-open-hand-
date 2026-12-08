import "server-only";
import { cache } from "react";
import { logAudit } from "@/lib/audit";
import { claimedUserId, getViewer } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { can, isRole, refusedFor, type Permission, type Role } from "./permissions";

/**
 * Who manages a charity and in which role (CRM step 9, 10/11/2026): owner, admin, finance, fundraiser or viewer.
 * What each role may do is in ./permissions.ts (and the same table in the database's charity_can()). A Givezy
 * platform admin counts as an owner. Every call here comes after loadCharityForManager (which itself reads the
 * person's own role alongside its access check, and uses it only once that check has passed).
 */

export type { Role } from "./permissions";
export type Member = { userId: string; email: string; role: Role; since: string };

/** The signed-in person's role at this charity ("owner" for a platform admin), or null. */
// Shared by the dashboard frame and the page within one page open (React's cache; a server action always reads afresh).
export const viewerRole = cache(async function viewerRole(charityId: string): Promise<Role | null> {
  // The person's role is read while Supabase confirms the sign-in, not after it (24/11/2026), for the person the
  // verified token names; it is used only if getViewer confirms that same person, else read again for who it is.
  const claimed = await claimedUserId();
  const early = claimed ? memberRole(charityId, claimed) : null;
  early?.catch(() => {});
  const viewer = await getViewer();
  if (!viewer) return null;
  if (viewer.isPlatformAdmin) return "owner";
  return early && claimed === viewer.userId ? early : memberRole(charityId, viewer.userId);
});

export async function memberRole(charityId: string, userId: string, opts: { teamOnly?: boolean } = {}): Promise<Role | null> {
  const db = createAdminClient();
  const [{ data, error }, { data: profile }] = await Promise.all([
    db.from("charity_admins").select("role").eq("charity_id", charityId).eq("user_id", userId).maybeSingle(),
    db.from("profiles").select("role").eq("id", userId).maybeSingle(),
  ]);
  if (error) throw error;
  // teamOnly: the s18A receipt checks count only a real place on the team (decision 1a, 30/11/2026).
  if (profile?.role === "platform_admin" && !opts.teamOnly) return "owner";
  if (!data) return null;
  // A role this code doesn't know (written by a newer version) gets the least: seeing the dashboard.
  return isRole(data.role) ? data.role : "viewer";
}

export const isOwner = async (charityId: string) => (await viewerRole(charityId)) === "owner";

/** May the signed-in person do this at this charity? (After loadCharityForManager.) */
export async function viewerCan(charityId: string, permission: Permission): Promise<boolean> {
  return can(await viewerRole(charityId), permission);
}

/** For server actions: null when allowed, otherwise the plain refusal to show (nothing was changed). */
export async function refusal(charityId: string, permission: Permission): Promise<string | null> {
  return (await viewerCan(charityId, permission)) ? null : refusedFor(permission);
}

/**
 * s18A receipts are approved by the charity's own team (Yehuda 30/11/2026, decision 1a): a Givezy platform admin
 * counts as an owner everywhere else, but here only a real place on the charity's team counts, so the person who
 * signs a list off as Givezy can't also have approved it for the charity.
 */
export const GIVEZY_CANT_APPROVE =
  "s18A receipts are approved by someone on the charity's own team, because Givezy only checks and sends them. A Givezy admin can't approve or decline them for the charity. Nothing was changed.";

/** For the s18A receipt checks: null when the person's place on the charity's team allows it, else the refusal. */
export async function receiptRefusal(charityId: string): Promise<string | null> {
  const viewer = await getViewer();
  const role = viewer ? await memberRole(charityId, viewer.userId, { teamOnly: true }) : null;
  if (can(role, "receipts")) return null;
  return viewer?.isPlatformAdmin && !role ? GIVEZY_CANT_APPROVE : refusedFor("receipts");
}

/** May the signed-in person check s18A receipts here (the page's view of receiptRefusal)? */
export async function viewerChecksReceipts(charityId: string): Promise<{ ok: boolean; givezy: boolean }> {
  const refused = await receiptRefusal(charityId);
  return { ok: !refused, givezy: refused === GIVEZY_CANT_APPROVE };
}

/**
 * Proof for gifts recorded by hand is added (and removed) by the charity's own team only (Yehuda 07/12/2026, decision 8):
 * Givezy checks that proof before the s18A receipts go out, so a Givezy admin can open it and accept or not accept it,
 * but never adds it, or Givezy would be checking its own work.
 */
export const GIVEZY_CANT_ADD_PROOF =
  "Proof is added by someone on the charity's own team, from their dashboard, because Givezy checks it before the s18A receipts go out. A Givezy admin can open it and accept or not accept it, but can't add or remove it. Nothing was changed.";

/** The line a Givezy admin sees on a charity's proof page instead of the Add proof form. */
export const GIVEZY_PROOF_NOTE = "The charity adds proof from their own dashboard. You can open each document here, and accept or not accept it when you check their s18A receipt list.";

/** The same, where a gift is recorded: shown instead of the proof file field. */
export const GIVEZY_PROOF_NOTE_RECORDING = "Proof is added by the charity's own team, from their dashboard, so there's no file to choose here.";

/** For adding or removing proof: null when the person's place on the charity's team allows it (role "gifts"), else the refusal. */
export async function proofRefusal(charityId: string): Promise<string | null> {
  const viewer = await getViewer();
  const role = viewer ? await memberRole(charityId, viewer.userId, { teamOnly: true }) : null;
  if (can(role, "gifts")) return null;
  return viewer?.isPlatformAdmin && !role ? GIVEZY_CANT_ADD_PROOF : refusedFor("gifts");
}

/** May the signed-in person add proof here (the page's view of proofRefusal)? */
export async function viewerAddsProof(charityId: string): Promise<{ ok: boolean; givezy: boolean }> {
  const refused = await proofRefusal(charityId);
  return { ok: !refused, givezy: refused === GIVEZY_CANT_ADD_PROOF };
}

/**
 * Importing a donor list, and removing an import, need a real owner on the charity's team (Yehuda 07/12/2026, decision
 * 11): the owner ticks "these people gave our charity their details" for the charity, so a Givezy admin can't do it
 * on its behalf, though Givezy counts as an owner everywhere else.
 */
export const GIVEZY_CANT_IMPORT =
  "Donor lists are imported or removed by the charity's own owner, because they confirm these people gave the charity their details. A Givezy admin can't do it for them. Nothing was changed.";

/** The line a Givezy admin sees on a charity's Import donors page instead of the import form. */
export const GIVEZY_IMPORT_NOTE =
  "Donor lists are imported by the charity's own owner, because they confirm these people gave the charity their details. A Givezy admin can't import or remove them for the charity.";

/** For importing or removing donor contacts: null when the person is the charity's own owner, else the refusal. */
export async function contactImportRefusal(charityId: string, verb: "import" | "remove"): Promise<string | null> {
  const viewer = await getViewer();
  const role = viewer ? await memberRole(charityId, viewer.userId, { teamOnly: true }) : null;
  if (role === "owner") return null;
  if (viewer?.isPlatformAdmin && !role) return GIVEZY_CANT_IMPORT;
  return verb === "import" ? "Only your charity's owner can import donors. Nothing was imported." : "Only your charity's owner can remove imported donors. Nothing was removed.";
}

/** May the signed-in person import donors here (the page's view of contactImportRefusal)? */
export async function viewerImportsContacts(charityId: string): Promise<{ ok: boolean; givezy: boolean }> {
  const refused = await contactImportRefusal(charityId, "import");
  return { ok: !refused, givezy: refused === GIVEZY_CANT_IMPORT };
}

export async function listTeam(charityId: string): Promise<Member[]> {
  const db = createAdminClient();
  const { data, error } = await db.from("charity_admins").select("user_id, role, created_at").eq("charity_id", charityId).order("created_at");
  if (error) throw error;
  const ids = (data ?? []).map((m) => m.user_id as string);
  const { data: profiles, error: pError } = ids.length ? await db.from("profiles").select("id, email").in("id", ids) : { data: [], error: null };
  if (pError) throw pError;
  const emailOf = new Map((profiles ?? []).map((p) => [p.id as string, (p.email as string | null) ?? ""]));
  return (data ?? []).map((m) => ({ userId: m.user_id as string, email: emailOf.get(m.user_id as string) ?? "", role: isRole(m.role) ? m.role : "viewer", since: m.created_at as string }));
}

/** Adding people creates sign-ins and sends email in Givezy's name: only once Givezy has approved the charity. */
export const NOT_APPROVED_YET = "You can add people once Givezy has approved your charity. Until then, adding people is switched off, because it sends them an email in Givezy's name. Nothing was changed.";

export type AddResult = { ok: true; userId: string; email: string; already: boolean } | { ok: false; message: string };

/** Give someone access as an admin. A new address gets a Givezy sign-in; one that was never confirmed is added the same way. */
export async function addMember(charityId: string, actorId: string, rawEmail: string, role: Role = "admin"): Promise<AddResult> {
  if (role === "owner") return { ok: false, message: "There is one owner. Add them in another role." };
  const email = rawEmail.trim().toLowerCase();
  const db = createAdminClient();
  // Checked here too, so no other way in can add people to a charity that isn't approved.
  const { data: charity, error: statusError } = await db.from("charities").select("status").eq("id", charityId).maybeSingle();
  if (statusError) throw statusError;
  if (charity?.status !== "approved") return { ok: false, message: NOT_APPROVED_YET };
  let { data: profile } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
  if (profile) {
    // A sign-in that was never confirmed gets the same answer as a new address (security check of 08/12/2026: refusing
    // it told the owner that someone had once started a Givezy sign-in with that email). It is not confirmed here: the
    // person still has to sign in with the code emailed to that address, and the charity's pages refuse a sign-in
    // without the second step or made with a password (has_second_step, signed_in_without_password), so whoever started
    // the unconfirmed sign-in gets nothing from it unless they hold that inbox. Only a failed read is refused.
    const existing = await db.auth.admin.getUserById(profile.id);
    if (existing.error || !existing.data.user) return { ok: false, message: "We couldn't add that person just now. Please try again in a minute. Nothing was changed." };
  } else {
    const created = await db.auth.admin.createUser({ email, email_confirm: true });
    if (created.error) return { ok: false, message: "We couldn't set up a sign-in for that email. Check it and try again." };
    profile = { id: created.data.user.id };
  }
  const { data: had } = await db.from("charity_admins").select("user_id").eq("charity_id", charityId).eq("user_id", profile.id).maybeSingle();
  if (had) return { ok: true, userId: profile.id, email, already: true };
  const { error } = await db.from("charity_admins").insert({ charity_id: charityId, user_id: profile.id, role });
  if (error) {
    if (rolesNotSetUp(error)) return { ok: false, message: ROLES_NOT_SET_UP };
    throw error;
  }
  // The person's id, not their address: the audit log is append-only and outlives an erasure.
  await logAudit({ actorUserId: actorId, action: "charity.admin_added", entityType: "charity", entityId: charityId, details: { user_id: profile.id, by: "owner", role } });
  return { ok: true, userId: profile.id, email, already: false };
}

export type RemoveResult = { ok: true; email: string } | { ok: false; message: string };

/**
 * Take away someone's access. An owner can't be removed here (ask Givezy), except an owner removing
 * themselves while another owner remains, so a charity is never left with nobody in charge.
 */
export async function removeMember(charityId: string, actorId: string, userId: string): Promise<RemoveResult> {
  const db = createAdminClient();
  const team = await listTeam(charityId);
  const target = team.find((m) => m.userId === userId);
  if (!target) return { ok: false, message: "That person no longer has access." };
  if (target.role === "owner") {
    const owners = team.filter((m) => m.role === "owner").length;
    if (userId !== actorId) return { ok: false, message: "Another owner can only be removed by Givezy. Reply to any email from us to ask." };
    if (owners < 2) return { ok: false, message: "You're the only owner, so you can't remove yourself. Ask Givezy to make someone else the owner first." };
  }
  // The database holds the team while it removes, and refuses the last owner (22/11/2026): two owners removing
  // themselves at the same moment can't leave the charity with nobody in charge.
  const { data: outcome, error } = await db.rpc("remove_charity_member", { p_charity_id: charityId, p_user_id: userId });
  if (error) throw error;
  if (outcome === "gone") return { ok: false, message: "That person no longer has access." };
  if (outcome === "last_owner") return { ok: false, message: "You're the only owner, so you can't remove yourself. Ask Givezy to make someone else the owner first." };
  await logAudit({ actorUserId: actorId, action: "charity.admin_removed", entityType: "charity", entityId: charityId, details: { user_id: userId, by: userId === actorId ? "self" : "owner" } });
  return { ok: true, email: target.email };
}

/** Before migration 20261110000009 runs, the database knows only owner and admin. */
export const ROLES_NOT_SET_UP = "Roles other than Admin aren't switched on yet. Nothing was changed. Add them as an admin for now, or try again later.";
const rolesNotSetUp = (e: { code?: string; message?: string }) => e.code === "22P02" || /invalid input value for enum/i.test(e.message ?? "");

export type RoleResult = { ok: true; email: string; before: Role; after: Role } | { ok: false; message: string };

/** Change someone's role (the owner only, after the caller checked). The owner's own role isn't changed here. */
export async function setMemberRole(charityId: string, actorId: string, userId: string, role: Role, expect?: Role): Promise<RoleResult> {
  if (role === "owner") return { ok: false, message: "There is one owner, and ownership isn't handed over here. Ask Givezy if you need to." };
  const db = createAdminClient();
  const team = await listTeam(charityId);
  const target = team.find((m) => m.userId === userId);
  if (!target) return { ok: false, message: "That person no longer has access." };
  if (target.role === "owner") return { ok: false, message: "The owner's role can't be changed here. Ask Givezy if you need to." };
  if (expect && target.role !== expect) return { ok: false, message: "Someone changed their role since. Nothing was changed. Have a look and try again." };
  if (target.role === role) return { ok: true, email: target.email, before: role, after: role };
  const { data, error } = await db.from("charity_admins").update({ role }).eq("charity_id", charityId).eq("user_id", userId).eq("role", target.role).select("user_id");
  if (error) {
    if (rolesNotSetUp(error)) return { ok: false, message: ROLES_NOT_SET_UP };
    throw error;
  }
  if (!data?.length) return { ok: false, message: "Someone changed their role since. Nothing was changed. Have a look and try again." };
  await logAudit({ actorUserId: actorId, action: "charity.role_changed", entityType: "charity", entityId: charityId, details: { user_id: userId, from: target.role, to: role } });
  return { ok: true, email: target.email, before: target.role, after: role };
}
