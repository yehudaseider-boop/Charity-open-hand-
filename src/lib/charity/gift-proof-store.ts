import "server-only";
import { logAudit } from "@/lib/audit";
import { alertGivezy } from "@/lib/ops/alert";
import { legalConfig } from "@/config/legal";
import { isRealDocument } from "@/lib/charity/file-check";
import { receiptDonorName } from "@/lib/receipts/details";
import { createAdminClient } from "@/lib/supabase/admin";
import { coveredByProof, PROOF_EXT, proofFileProblem, type ProofStatus } from "./gift-proof";
import { RECORDED_METHODS, type RecordedMethod } from "./recorded-gifts";

/**
 * Proof for gifts a charity records by hand (02/12/2026), read and written by the server (service role). Every call
 * comes after the caller checked who the person is and that their role may record gifts (refusal(charityId, "gifts"))
 * or that they are a Givezy admin. The files are in the private gift-proofs bucket, which only the server reaches.
 */

export const PROOF_BUCKET = "gift-proofs";

/** The proof tables' migration (20261202000002_gift_proofs) hasn't run yet on this database. */
export class ProofsNotSetUp extends Error {
  constructor() {
    super("Proof for gifts recorded by hand isn't switched on yet");
  }
}
const isMissing = (e: { code?: string; message?: string } | null | undefined) =>
  e?.code === "PGRST205" || e?.code === "42P01" || e?.code === "PGRST202" || (/gift_proof|add_gift_proof/.test(e?.message ?? "") && /does not exist|schema cache/.test(e?.message ?? ""));

/** A gift recorded by hand that asked for an s18A receipt, as the proof pages list it. */
export type ProofGift = {
  id: string;
  paidAt: string;
  amountCents: number;
  method: string;
  methodLabel: string;
  reference: string | null;
  donorName: string;
  /** Givezy's note on a document for this gift that it didn't accept (the latest), if any. */
  notAcceptedNote: string | null;
};

type Row = Record<string, unknown>;

/**
 * Delete a proof file. Storage says a delete failed in its answer rather than by throwing, so the answer is read (review
 * 03/12/2026: a failure was silent). A file left behind is logged with its path, to be swept; the person's action still
 * stands, as its record is already gone. True when the file is gone (a file already gone counts: storage doesn't refuse
 * a path it doesn't have), so a caller that must not lose track of it (eraseDonorProofs) can stop.
 */
async function removeFile(path: string): Promise<boolean> {
  try {
    const { error } = await createAdminClient().storage.from(PROOF_BUCKET).remove([path]);
    if (error) console.error("[gift-proof] file left behind", path, error.message);
    return !error;
  } catch (e) {
    console.error("[gift-proof] file left behind", path, e instanceof Error ? e.message : e);
    return false;
  }
}
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

const issuedOn = (db: ReturnType<typeof createAdminClient>, slice: string[]) =>
  db.from("s18a_receipt_donations").select("donation_id, s18a_receipts!inner(status)").in("donation_id", slice).eq("s18a_receipts.status", "issued");
const proofsOn = (db: ReturnType<typeof createAdminClient>, slice: string[]) =>
  db.from("gift_proof_donations").select("donation_id, gift_proofs!inner(status, review_note, created_at)").in("donation_id", slice);

/**
 * The charity's gifts recorded by hand that ask for an s18A receipt, are paid, aren't on an issued receipt and whose
 * donor wasn't erased, with whether each is covered by proof. Read in pages: a charity can record thousands.
 */
async function receiptableRecorded(charityId: string): Promise<(ProofGift & { covered: boolean })[]> {
  const db = createAdminClient();
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("donations")
      .select("id, paid_at, amount_cents, recorded_method, external_ref, donation_checkout_details!inner(donor_type, first_name, last_name, organisation_name, erased_at)")
      .eq("charity_id", charityId)
      .eq("gateway", "recorded")
      .eq("status", "paid")
      .eq("wants_18a", true)
      .is("donation_checkout_details.erased_at", null)
      .order("paid_at", { ascending: false })
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const ids = rows.map((r) => r.id as string);
  const issued = new Set<string>();
  const statuses = new Map<string, { status: ProofStatus; note: string | null; at: string }[]>();
  // In 200s, up to four lots at a time rather than one after the other (review 05/12/2026: the dashboard's notice waited
  // on each lot in turn).
  const slices: string[][] = [];
  for (let i = 0; i < ids.length; i += 200) slices.push(ids.slice(i, i + 200));
  const answers: { r: Awaited<ReturnType<typeof issuedOn>>; p: Awaited<ReturnType<typeof proofsOn>> }[] = [];
  for (let i = 0; i < slices.length; i += 4) {
    answers.push(...(await Promise.all(slices.slice(i, i + 4).map(async (slice) => {
      const [r, p] = await Promise.all([issuedOn(db, slice), proofsOn(db, slice)]);
      return { r, p };
    }))));
  }
  for (const { r, p } of answers) {
    if (r.error) throw r.error;
    if (p.error) throw isMissing(p.error) ? new ProofsNotSetUp() : p.error;
    for (const x of r.data ?? []) issued.add(x.donation_id as string);
    for (const x of p.data ?? []) {
      const proof = one(x.gift_proofs as Row | Row[]);
      if (!proof) continue;
      const list = statuses.get(x.donation_id as string) ?? [];
      list.push({ status: proof.status as ProofStatus, note: (proof.review_note as string | null) ?? null, at: String(proof.created_at) });
      statuses.set(x.donation_id as string, list);
    }
  }
  return rows
    .filter((r) => !issued.has(r.id as string))
    .map((r) => {
      const det = one(r.donation_checkout_details as Row | Row[]) as Parameters<typeof receiptDonorName>[0] | null;
      const s = (statuses.get(r.id as string) ?? []).sort((a, b) => b.at.localeCompare(a.at));
      const method = String(r.recorded_method ?? "other");
      return {
        id: r.id as string,
        paidAt: String(r.paid_at ?? ""),
        amountCents: Number(r.amount_cents),
        method,
        methodLabel: RECORDED_METHODS[method as RecordedMethod] ?? "Other",
        reference: (r.external_ref as string | null) ?? null,
        donorName: (det && receiptDonorName(det)) || "Name missing",
        notAcceptedNote: s.find((x) => x.status === "not_accepted")?.note ?? null,
        covered: coveredByProof(s.map((x) => x.status)),
      };
    });
}

/**
 * The charity's hand-recorded s18A gifts still waiting for proof (none added, or Givezy didn't accept it), newest
 * first. Throws ProofsNotSetUp before the migration has run.
 */
export async function giftsWaitingForProof(charityId: string): Promise<ProofGift[]> {
  return (await receiptableRecorded(charityId)).filter((g) => !g.covered).map(({ covered: _covered, ...g }) => g);
}

/** How many are waiting, or null when that can't be read (not switched on yet, or the database didn't answer). */
export async function countWaitingForProof(charityId: string): Promise<number | null> {
  try {
    return (await giftsWaitingForProof(charityId)).length;
  } catch (e) {
    if (!(e instanceof ProofsNotSetUp)) console.error("[gift-proof] couldn't count gifts waiting for proof", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Is proof switched on here (the migration has run)? */
export async function proofsSwitchedOn(): Promise<boolean> {
  const { error } = await createAdminClient().from("gift_proofs").select("id", { head: true, count: "exact" }).limit(1);
  if (error && isMissing(error)) return false;
  if (error) throw error;
  return true;
}

export type ProofDocument = {
  id: string;
  fileName: string;
  createdAt: string;
  status: ProofStatus;
  note: string | null;
  gifts: { id: string; paidAt: string; amountCents: number; donorName: string; onReceipt: boolean }[];
};

/** The documents the charity added, newest first, with the gifts each covers. */
export async function listProofs(charityId: string, limit = 50): Promise<ProofDocument[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("gift_proofs")
    .select("id, file_name, created_at, status, review_note, gift_proof_donations(donation_id)")
    .eq("charity_id", charityId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw isMissing(error) ? new ProofsNotSetUp() : error;
  const docs = (data ?? []) as Row[];
  const giftIds = [...new Set(docs.flatMap((d) => ((d.gift_proof_donations as Row[] | null) ?? []).map((l) => l.donation_id as string)))];
  const gifts = new Map<string, ProofDocument["gifts"][number]>();
  for (let i = 0; i < giftIds.length; i += 200) {
    const slice = giftIds.slice(i, i + 200);
    const [g, r] = await Promise.all([
      db.from("donations").select("id, paid_at, amount_cents, donation_checkout_details(donor_type, first_name, last_name, organisation_name)").in("id", slice),
      db.from("s18a_receipt_donations").select("donation_id").in("donation_id", slice),
    ]);
    if (g.error) throw g.error;
    if (r.error) throw r.error;
    const onReceipt = new Set((r.data ?? []).map((x) => x.donation_id as string));
    for (const x of g.data ?? []) {
      const det = one(x.donation_checkout_details as Row | Row[]) as Parameters<typeof receiptDonorName>[0] | null;
      gifts.set(x.id as string, { id: x.id as string, paidAt: String(x.paid_at ?? ""), amountCents: Number(x.amount_cents), donorName: (det && receiptDonorName(det)) || "Name missing", onReceipt: onReceipt.has(x.id as string) });
    }
  }
  return docs.map((d) => ({
    id: d.id as string,
    fileName: String(d.file_name),
    createdAt: String(d.created_at),
    status: d.status as ProofStatus,
    note: (d.review_note as string | null) ?? null,
    gifts: ((d.gift_proof_donations as Row[] | null) ?? [])
      .map((l) => gifts.get(l.donation_id as string))
      .filter((x): x is ProofDocument["gifts"][number] => Boolean(x))
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt)),
  }));
}

/** The ids of the charity's gifts recorded by hand among these (a document may cover only those). */
export async function ownRecordedIds(charityId: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const db = createAdminClient();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("donations").select("id").eq("charity_id", charityId).eq("gateway", "recorded").in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const r of data ?? []) out.add(r.id as string);
  }
  return out;
}

export type SaveProofResult = { ok: true; proofId: string } | { ok: false; field?: "file"; message: string; notSetUp?: boolean };

/** Is this file one we keep as proof (a real PDF, JPG or PNG of at most 4 MB)? Null when it is. */
export async function checkProofFile(file: File): Promise<string | null> {
  const problem = proofFileProblem(file);
  if (problem) return problem;
  if (!(await isRealDocument(file))) return "That file isn't a PDF, JPG or PNG";
  return null;
}

/**
 * Keep one document as proof for these gifts (already checked to be the charity's own hand-recorded gifts, and the file
 * checked with checkProofFile): the file goes into the private bucket, then the record and its links in one
 * transaction. If the record can't be written, the file is removed again: never a file without its record.
 */
export async function saveProof(args: { charityId: string; userId: string; file: File; donationIds: string[] }): Promise<SaveProofResult> {
  const db = createAdminClient();
  const type = args.file.type as keyof typeof PROOF_EXT;
  const path = `${args.charityId.toLowerCase()}/${crypto.randomUUID()}.${PROOF_EXT[type]}`;
  const up = await db.storage.from(PROOF_BUCKET).upload(path, args.file, { contentType: args.file.type, upsert: false });
  if (up.error) {
    console.error("[gift-proof] upload", up.error.message);
    if (/bucket not found/i.test(up.error.message)) return { ok: false, notSetUp: true, message: "Adding proof isn't switched on yet." };
    return { ok: false, field: "file", message: "The upload didn't work, so no proof was added. Please try again." };
  }
  const { data, error } = await db.rpc("add_gift_proof", {
    p_charity_id: args.charityId,
    p_user_id: args.userId,
    p_storage_path: path,
    p_file_name: args.file.name.replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "proof",
    p_content_type: args.file.type,
    p_size_bytes: args.file.size,
    p_donation_ids: args.donationIds,
  });
  if (error) {
    await removeFile(path);
    if (isMissing(error)) return { ok: false, notSetUp: true, message: "Adding proof isn't switched on yet." };
    console.error("[gift-proof] save", error.message);
    if (/recorded by hand/.test(error.message)) return { ok: false, message: "One of the chosen gifts isn't one of your gifts recorded by hand any more, so no proof was added. Refresh the page and choose again." };
    return { ok: false, message: "That didn't save, so no proof was added. Please try again." };
  }
  await logAudit({ actorUserId: args.userId, action: "gift_proof.added", entityType: "charity", entityId: args.charityId, details: { proofId: data, gifts: args.donationIds.length } });
  return { ok: true, proofId: data as string };
}

export type RemoveProofResult = { ok: true; fileName: string } | { ok: false; why: "gone" | "receipted" | "awaiting_sign_off" | "awaiting_finish" };

/**
 * Why a document can't be removed while Givezy is still issuing the receipts on the list it signed off (code review,
 * 04/12/2026): the charity can't take that approval back, so it is told when it can change it, and how to reach a person.
 */
export function awaitingFinishMessage(): string {
  const email = legalConfig.supportEmail;
  return `Givezy is still issuing the s18A receipts on the list you approved, and this proof is part of it. Nothing was removed. You can change it once they've gone out, or ${email ? `contact us at ${email}` : "reply to any email we've sent you"}.`;
}

/**
 * Whether any of these gifts is in a tax year whose s18A receipt list the charity has approved and Givezy hasn't
 * finished signing off (review 03/12/2026): "sign_off" while it waits for sign-off (or is being issued), "finish" when
 * Givezy signed it off but the run stopped for time with approved receipts still to issue (04/12/2026), else null.
 * Givezy checks the proof on that list before it signs off; removing a document then (and adding another) would let
 * receipts go out on proof Givezy never saw, with nothing in the list itself changing. Read here rather than from
 * receipts/runs, which reads this file.
 */
async function onListAwaitingSignOff(charityId: string, donationIds: string[]): Promise<"sign_off" | "finish" | null> {
  if (!donationIds.length) return null;
  const db = createAdminClient();
  // In 200s, like every other id list here (review 05/12/2026: up to 1 000 ids in one request made a very long address).
  const found = new Set<number>();
  for (let i = 0; i < donationIds.length; i += 200) {
    const { data: gifts, error } = await db.from("donations").select("tax_year").in("id", donationIds.slice(i, i + 200));
    if (error) throw error;
    for (const g of gifts ?? []) if (g.tax_year !== null) found.add(g.tax_year as number);
  }
  const years = [...found];
  if (!years.length) return null;
  const { count, error: runError } = await db
    .from("receipt_runs")
    .select("id", { count: "exact", head: true })
    .eq("charity_id", charityId)
    .in("tax_year", years)
    .in("status", ["charity_approved", "issuing"]);
  if (runError) throw runError;
  if ((count ?? 0) > 0) return "sign_off";
  // A sign-off that stopped for time is "done" with approved receipts still to issue: Finish issues them on the proof
  // Givezy checked, so until none are left the proof stays as it is.
  const { data: done, error: doneError } = await db
    .from("receipt_runs")
    .select("remaining:summary->remaining")
    .eq("charity_id", charityId)
    .in("tax_year", years)
    .eq("status", "done");
  if (doneError) throw doneError;
  return (done ?? []).some((r) => Number((r as { remaining?: unknown }).remaining ?? 0) > 0) ? "finish" : null;
}

/**
 * Remove a document the charity added, while none of its gifts is on an s18A receipt, and none is on a list waiting for
 * Givezy's sign-off. Its file goes with it.
 */
export async function removeProof(args: { charityId: string; userId: string | null; proofId: string }): Promise<RemoveProofResult> {
  const db = createAdminClient();
  const { data: proof, error } = await db
    .from("gift_proofs")
    .select("id, storage_path, file_name, gift_proof_donations(donation_id)")
    .eq("id", args.proofId)
    .eq("charity_id", args.charityId)
    .maybeSingle();
  if (error) throw error;
  if (!proof) return { ok: false, why: "gone" };
  const covered = ((proof.gift_proof_donations as Row[] | null) ?? []).map((l) => l.donation_id as string);
  const waiting = await onListAwaitingSignOff(args.charityId, covered);
  if (waiting) return { ok: false, why: waiting === "finish" ? "awaiting_finish" : "awaiting_sign_off" };
  const del = await db.from("gift_proofs").delete().eq("id", args.proofId).eq("charity_id", args.charityId).select("id");
  if (del.error) {
    if (/is kept/.test(del.error.message)) return { ok: false, why: "receipted" };
    throw del.error;
  }
  if (!del.data?.length) return { ok: false, why: "gone" };
  await removeFile(proof.storage_path as string);
  await logAudit({ actorUserId: args.userId, action: "gift_proof.removed", entityType: "charity", entityId: args.charityId, details: { proofId: args.proofId } });
  return { ok: true, fileName: String(proof.file_name) };
}

/** dropEmptyProofs failed part-way: `removed` documents were deleted before it stopped (their files with them). */
export class DropProofsError extends Error {
  constructor(
    message: string,
    readonly removed: number,
  ) {
    super(message);
  }
}

/**
 * Documents that cover no gift any more (their gifts were removed) are removed with their files, like an empty import:
 * they support nothing. A document that still covers a gift is kept. Quiet before the migration has run.
 *
 * `deadline` (milliseconds since 1970, optional): stop once it has passed, between documents, and say so (`finished`
 * false); the rest are removed next time. The nightly sweep passes its own, so one charity with many documents can't
 * run the job past its time (review 07/12/2026). `removed`: the documents this call deleted. Each file goes before
 * its record, so a failed file removal keeps the record and the next night tries again. A failure part-way throws
 * a DropProofsError that still says how many were deleted before it, so the count and audit stay true.
 */
export async function dropEmptyProofs(charityId: string, deadline?: number): Promise<{ removed: number; finished: boolean }> {
  const out = { removed: 0, finished: true };
  const db = createAdminClient();
  const { data, error } = await db.from("gift_proofs").select("id, storage_path, gift_proof_donations(donation_id)").eq("charity_id", charityId);
  if (error) {
    if (isMissing(error)) return out;
    throw error;
  }
  for (const p of data ?? []) {
    if (((p.gift_proof_donations as Row[] | null) ?? []).length) continue;
    if (deadline !== undefined && Date.now() >= deadline) {
      out.finished = false;
      break;
    }
    // The file goes first, then the record (as in eraseDonorProofs): the record is what finds the file again, so a
    // storage hiccup keeps both and the next night tries again, instead of leaving a file nothing points to.
    if (!(await removeFile(p.storage_path as string))) throw new DropProofsError("The document's file could not be removed", out.removed);
    const del = await db.from("gift_proofs").delete().eq("id", p.id as string).eq("charity_id", charityId).select("id");
    if (del.error) throw new DropProofsError(del.error.message, out.removed);
    if (del.data?.length) out.removed++;
  }
  return out;
}

/**
 * Erasing a donor (Yehuda 07/12/2026, decision 9): the proof documents for their gifts go, the file and its records, as
 * they may show the donor's name or bank details. Two kinds stay:
 * - a document that backs an s18A receipt: the charity's tax records. That is an issued receipt, and also a withdrawn
 *   one, which the database keeps proof for in the same way (guard_gift_proof), so it is never tried;
 * - a document that also covers another donor's gift (a deposit slip for several donors), which still supports theirs.
 *   Its link to the erased donor's gift stays too, as the gift itself does: erasure keeps every gift's amount and date,
 *   and only clears who gave it.
 * The donor's gift ids are passed in (all of them; only gifts recorded by hand have proof). Quiet before the proof
 * tables exist. Safe to run again: a document already gone is skipped.
 *
 * The file goes first, then the record (review 07/12/2026): the record is what finds the file again, so a file storage
 * couldn't remove keeps its record, and this throws; the erasure then says it didn't finish (as for any other part)
 * and running it again tries that file again. Never a record gone with its file left behind for good. A file already
 * gone counts as removed, so a run cut off between the two finishes the record next time.
 */
export async function eraseDonorProofs(giftIds: string[], actorUserId: string | null): Promise<{ removed: number; kept: number }> {
  const out = { removed: 0, kept: 0 };
  if (!giftIds.length) return out;
  const db = createAdminClient();
  const theirs = new Set(giftIds);
  const proofIds = new Set<string>();
  for (let i = 0; i < giftIds.length; i += 200) {
    const { data, error } = await db.from("gift_proof_donations").select("proof_id").in("donation_id", giftIds.slice(i, i + 200));
    if (error) {
      if (isMissing(error)) return out;
      throw error;
    }
    for (const r of data ?? []) proofIds.add(r.proof_id as string);
  }
  const ids = [...proofIds];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("gift_proofs").select("id, charity_id, storage_path, gift_proof_donations(donation_id)").in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const p of (data ?? []) as Row[]) {
      const covered = ((p.gift_proof_donations as Row[] | null) ?? []).map((l) => l.donation_id as string);
      if (covered.some((d) => !theirs.has(d))) {
        out.kept++;
        continue;
      }
      let onReceipt = false;
      for (let j = 0; j < covered.length && !onReceipt; j += 200) {
        const { count, error: receiptError } = await db.from("s18a_receipt_donations").select("donation_id", { count: "exact", head: true }).in("donation_id", covered.slice(j, j + 200));
        if (receiptError) throw receiptError;
        onReceipt = (count ?? 0) > 0;
      }
      if (onReceipt) {
        out.kept++;
        continue;
      }
      if (!(await removeFile(p.storage_path as string))) {
        throw new Error("A proof document's file could not be removed, so its record is kept to try again");
      }
      const del = await db.from("gift_proofs").delete().eq("id", p.id as string).select("id");
      if (del.error) {
        // Put on a receipt in the moment between the check above and now: the database keeps the record, but its file
        // is already gone. Very unlikely (a receipt issued in the same second as the erasure); a person asks the charity
        // for the document again.
        if (/is kept/.test(del.error.message)) {
          out.kept++;
          await alertGivezy("a proof file behind an s18A receipt was removed", [
            `While a donor was being erased, a proof document was put on an s18A receipt in the same moment. The record is kept, but its file was already removed (document ${String(p.id)}).`,
            "Ask the charity to add that proof again on its \"Proof for gifts recorded by hand\" page.",
          ]).catch((e: unknown) => console.error("[gift-proof] alert", e instanceof Error ? e.message : e));
          continue;
        }
        throw del.error;
      }
      if (!del.data?.length) continue;
      out.removed++;
      // Ids only: no names or file names in the audit log.
      await logAudit({ actorUserId, action: "gift_proof.removed", entityType: "charity", entityId: p.charity_id as string, details: { proofId: p.id, why: "donor_erased" } });
    }
  }
  return out;
}

/** Each gift's documents, for Givezy's sign-off: id, file name, status and note. */
export async function proofsForGifts(ids: string[]): Promise<Map<string, { id: string; fileName: string; status: ProofStatus; note: string | null }[]>> {
  const out = new Map<string, { id: string; fileName: string; status: ProofStatus; note: string | null }[]>();
  const db = createAdminClient();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("gift_proof_donations").select("donation_id, gift_proofs!inner(id, file_name, status, review_note)").in("donation_id", ids.slice(i, i + 200));
    if (error) {
      if (isMissing(error)) return out;
      throw error;
    }
    for (const r of data ?? []) {
      const p = one(r.gift_proofs as Row | Row[]);
      if (!p) continue;
      const list = out.get(r.donation_id as string) ?? [];
      list.push({ id: p.id as string, fileName: String(p.file_name), status: p.status as ProofStatus, note: (p.review_note as string | null) ?? null });
      out.set(r.donation_id as string, list);
    }
  }
  return out;
}

/**
 * Before Givezy marks a document not accepted (review 03/12/2026): whose it is, whether it can still be marked, and
 * whether a gift it covers is already on an issued s18A receipt. A document can cover gifts on several lists (a bank
 * statement for gifts across years); marking it not accepted would not take back a receipt already issued on it, so that
 * case is refused and the receipt is withdrawn instead. Null when it is gone.
 */
export async function proofBeforeReview(proofId: string): Promise<{ charityId: string; status: ProofStatus; onIssuedReceipt: boolean; taxYears: number[] } | null> {
  const db = createAdminClient();
  const { data, error } = await db.from("gift_proofs").select("charity_id, status, gift_proof_donations(donation_id)").eq("id", proofId).maybeSingle();
  if (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  if (!data) return null;
  const ids = ((data.gift_proof_donations as Row[] | null) ?? []).map((l) => l.donation_id as string);
  let onIssuedReceipt = false;
  for (let i = 0; i < ids.length && !onIssuedReceipt; i += 200) {
    const { count, error: linkError } = await db
      .from("s18a_receipt_donations")
      .select("donation_id, s18a_receipts!inner(status)", { count: "exact", head: true })
      .in("donation_id", ids.slice(i, i + 200))
      .eq("s18a_receipts.status", "issued");
    if (linkError) throw linkError;
    onIssuedReceipt = (count ?? 0) > 0;
  }
  // The tax years of the gifts it covers: every list of those years waiting for Givezy goes back when it isn't accepted
  // (decision 10, 07/12/2026), as a bank statement can cover gifts on several lists.
  const years = new Set<number>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: gifts, error: giftError } = await db.from("donations").select("tax_year").in("id", ids.slice(i, i + 200));
    if (giftError) throw giftError;
    for (const g of gifts ?? []) if (typeof g.tax_year === "number") years.add(g.tax_year);
  }
  return { charityId: data.charity_id as string, status: data.status as ProofStatus, onIssuedReceipt, taxYears: [...years].sort((a, b) => a - b) };
}

/** Givezy marks a document "not accepted" with a note: its gifts wait for proof again. False if it was already. */
export async function markProofNotAccepted(args: { proofId: string; userId: string; note: string }): Promise<{ ok: true; charityId: string; gifts: number } | { ok: false; why: "gone" | "already" }> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("gift_proofs")
    .update({ status: "not_accepted", reviewed_by: args.userId, reviewed_at: new Date().toISOString(), review_note: args.note })
    .eq("id", args.proofId)
    .eq("status", "submitted")
    .select("id, charity_id, gift_proof_donations(donation_id)");
  if (error) throw error;
  if (!data?.length) {
    const { data: exists } = await db.from("gift_proofs").select("id").eq("id", args.proofId).maybeSingle();
    return { ok: false, why: exists ? "already" : "gone" };
  }
  const row = data[0] as Row;
  const gifts = ((row.gift_proof_donations as Row[] | null) ?? []).length;
  await logAudit({ actorUserId: args.userId, action: "gift_proof.not_accepted", entityType: "charity", entityId: row.charity_id as string, details: { proofId: args.proofId, gifts, note: args.note } });
  return { ok: true, charityId: row.charity_id as string, gifts };
}

/** A 60-second signed link to one document, after the caller checked who may see it. Null when it is gone. */
export async function proofLink(proofId: string): Promise<{ url: string; charityId: string } | null> {
  const db = createAdminClient();
  const { data, error } = await db.from("gift_proofs").select("charity_id, storage_path").eq("id", proofId).maybeSingle();
  if (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  if (!data) return null;
  const signed = await db.storage.from(PROOF_BUCKET).createSignedUrl(data.storage_path as string, 60);
  if (signed.error || !signed.data) return null;
  return { url: signed.data.signedUrl, charityId: data.charity_id as string };
}

/** The charity a document belongs to, to check who may open it. */
export async function proofCharity(proofId: string): Promise<string | null> {
  const { data, error } = await createAdminClient().from("gift_proofs").select("charity_id").eq("id", proofId).maybeSingle();
  if (error) return null;
  return (data?.charity_id as string | undefined) ?? null;
}
