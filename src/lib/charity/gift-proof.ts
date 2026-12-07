/**
 * Proof for gifts a charity records by hand (Yehuda, 02/12/2026: "Proof for hand-recorded gifts", "all, build it").
 * A gift the charity recorded itself (EFT, cash, a cheque, a debit order) goes on an s18A receipt only once the charity
 * has added proof the money came in: a deposit slip, an EFT confirmation or a bank statement line, as a PDF or a
 * picture. Every such gift, whatever the amount. One document can cover several gifts. Givezy can mark a document "not
 * accepted" with a short note; its gifts then wait for proof again. Pure: the words and checks, no database.
 */
import { DOCUMENT_MIME, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "@/lib/charity/upload-limits";

export type ProofStatus = "submitted" | "not_accepted";

/** The most gifts one document can cover, as many as one import (the database refuses more). */
export const MAX_GIFTS_PER_PROOF = 1000;
/** Givezy's note when a document isn't accepted. */
export const PROOF_NOTE_MAX = 300;

const count = (n: number) => n.toLocaleString("en-ZA").replace(/[  ,]/g, " ");

/** The message where the charity manages receipts and recorded gifts; empty when nothing is waiting. */
export function proofWaitingMessage(n: number): string {
  if (n <= 0) return "";
  return n === 1
    ? "Add proof for this gift so it can go on an s18A receipt."
    : `Add proof for these ${count(n)} gifts so they can go on s18A receipts.`;
}

/** What counts as proof, in the charity's words. */
export const PROOF_KINDS = "a deposit slip, an EFT confirmation or the line on your bank statement";

/** Shown wherever the charity uploads proof: other people's payments stay private. */
export const PROOF_COVER_ADVICE =
  "Before you upload, cover or crop out every line that isn't about these gifts, such as other people's payments and your balance. We only need to see the date, the amount and the reference or name of each gift.";

/** Who can see proof, in plain words. */
export const PROOF_PRIVACY =
  "Only people on your team who can record gifts (owner, admin and finance) and Givezy's team can open it. It's kept for as long as the s18A receipt it supports.";

/** A gift is covered while at least one of its documents isn't marked "not accepted". */
export function coveredByProof(statuses: readonly string[]): boolean {
  return statuses.includes("submitted");
}

/** What is wrong with an uploaded file, or null. The same limits as every other document (4 MB, PDF, JPG or PNG). */
export function proofFileProblem(file: { size: number; type: string }): string | null {
  if (!file.size) return "Choose a file";
  if (file.size > MAX_UPLOAD_BYTES) return `Files must be ${MAX_UPLOAD_MB} MB or smaller`;
  if (!(DOCUMENT_MIME as readonly string[]).includes(file.type)) return "Upload a PDF, JPG or PNG";
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The gifts chosen for a document: at least one, each one of the charity's own hand-recorded gifts (`allowed`), once. */
export function checkChosenGifts(values: readonly string[], allowed: ReadonlySet<string>): { ok: true; ids: string[] } | { ok: false; message: string } {
  const ids = [...new Set(values.map((v) => v.trim().toLowerCase()).filter(Boolean))];
  if (!ids.length) return { ok: false, message: "Choose the gifts this document is proof for." };
  if (ids.length > MAX_GIFTS_PER_PROOF) return { ok: false, message: `One document can cover at most ${count(MAX_GIFTS_PER_PROOF)} gifts. Add it in two parts.` };
  if (ids.some((id) => !UUID.test(id) || !allowed.has(id))) {
    return { ok: false, message: "One of the chosen gifts isn't one of your gifts recorded by hand any more. Refresh the page and choose again." };
  }
  return { ok: true, ids };
}

/** Givezy's note when it doesn't accept a document: needed, and short. */
export function checkNotAcceptedNote(raw: string): { ok: true; note: string } | { ok: false; message: string } {
  const note = raw.replace(/\s+/g, " ").trim();
  if (!note) return { ok: false, message: "Say in a few words why, so the charity knows what to send instead" };
  if (note.length > PROOF_NOTE_MAX) return { ok: false, message: `Keep it to ${PROOF_NOTE_MAX} characters or fewer` };
  return { ok: true, note };
}

/** The file's extension in storage, by its checked type. */
export const PROOF_EXT: Record<(typeof DOCUMENT_MIME)[number], string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

/** How many lists went back when a proof document wasn't accepted, for the page (`lists` is the count, or "failed"). */
export function listsSentBackText(lists: string): string | null {
  if (lists === "failed") {
    return "This list went back to the charity, but the other lists with gifts on the same document couldn't be sent back just now. None of them can be issued on this document: each goes back to the charity as changed when you sign it off.";
  }
  const n = Number(lists);
  if (!Number.isInteger(n) || n < 1) return null;
  return n === 1
    ? "1 list went back to the charity: this one. No other list waiting for your check had gifts on this document."
    : `${n} lists went back to the charity: this one and ${n - 1} more waiting for your check with gifts on the same document, each with your note.`;
}
