/**
 * Givezy staff correcting the charity details that print on its s18A receipts (06/12/2026): the registered legal
 * name, NPO number, PBO reference number, s18A reference number and registered address (buildReceiptDetails in
 * src/lib/receipts/details.ts). Once a charity has been approved it can no longer change these itself (the database
 * refuses, guard_charity_admin_fields), so a typo used to need the developer.
 *
 * Receipts already issued are never changed by a correction: each keeps the snapshot it was issued with
 * (s18a_receipts.details, which the database refuses to change, guard_receipt_immutable). Receipts issued from then
 * on print the corrected details.
 *
 * Pure and dependency-light: the admin form (client) reads the labels, the server action checks and compares.
 */
import { z } from "zod";
import { addressSchema, looksLikeNpoNumber, looksLikePboNumber } from "@/lib/charity/validation";

/** The columns of public.charities that print on an s18A receipt, in the order the form shows them. */
export const RECEIPT_DETAIL_FIELDS = [
  "legal_name_en",
  "npo_number",
  "pbo_number",
  "s18a_reference",
  "address_line1",
  "address_line2",
  "suburb",
  "city",
  "postal_code",
] as const;
export type ReceiptDetailField = (typeof RECEIPT_DETAIL_FIELDS)[number];
export type ReceiptDetailValues = Record<ReceiptDetailField, string | null>;

/** The same names as the charity's own application form. */
export const RECEIPT_DETAIL_LABELS: Record<ReceiptDetailField, string> = {
  legal_name_en: "Registered legal name",
  npo_number: "NPO number",
  pbo_number: "PBO reference number",
  s18a_reference: "s18A reference number",
  address_line1: "Street address",
  address_line2: "Unit or building",
  suburb: "Suburb",
  city: "City",
  postal_code: "Postal code",
};

/** The box for what the admin checked the corrected details against (kept in the audit trail). */
export const CHECKED_AGAINST_FIELD = "checked_against";
export const CHECKED_AGAINST_MIN = 5;
export const CHECKED_AGAINST_MAX = 300;

/** The details as they stand on the form: what was shown, so a save can tell whether someone changed them since. */
export const SEEN_FIELD = "seen_details";

// The charity's own form says "your NPO certificate"; Givezy's staff copy it from the charity's documents.
export const ADMIN_NPO_FORMAT = "That doesn't look like an NPO number. Copy it from the charity's NPO certificate, for example 123-456 NPO.";
export const ADMIN_PBO_FORMAT = "That doesn't look like a PBO reference number. Copy it from the charity's PBO approval letter from SARS.";
export const S18A_REFERENCE_NEEDED =
  "This charity gives s18A receipts, so it needs its s18A reference number. To stop its receipts, use Remove s18A status further down this page.";

export const PBO_NEEDED_FOR_S18A =
  "An s18A-approved organisation must have a PBO reference number. Enter the charity's own PBO reference number from its PBO approval letter from SARS, not the s18A reference number.";

/** Refused while a receipt run is under way (charityRunUnderway): nothing was changed, and what to do. */
export const RUN_ISSUING =
  "This charity's s18A receipts are being issued right now, so nothing was changed. Wait for the run to finish, or, if it has stopped, mark it stopped on the Receipts page, then correct the details.";
export const RUN_REMAINING =
  "A receipt run for this charity stopped part-way with approved s18A receipts still to issue, so nothing was changed. Press Finish on the Receipts page until none are left, then correct the details.";

const optional = (max: number) => z.string().max(max, `Please keep it to ${max} characters or fewer`).optional();

/** The same rules as the charity's own application form (organisationSchema and addressSchema), in Givezy's words. */
export const receiptDetailsSchema = z
  .object({
    legal_name_en: z
      .string({ error: (issue) => (issue.input === undefined ? "Enter the registered legal name" : undefined) })
      .min(1, "Enter the registered legal name")
      .max(200, "Please keep it to 200 characters or fewer"),
    npo_number: optional(40).refine((v) => v === undefined || looksLikeNpoNumber(v), ADMIN_NPO_FORMAT),
    pbo_number: optional(40).refine((v) => v === undefined || looksLikePboNumber(v), ADMIN_PBO_FORMAT),
    s18a_reference: optional(40),
    ...addressSchema.shape,
    [CHECKED_AGAINST_FIELD]: z
      .string({ error: (issue) => (issue.input === undefined ? "Say what you checked the corrected details against" : undefined) })
      .min(CHECKED_AGAINST_MIN, `Say what you checked the corrected details against, in at least ${CHECKED_AGAINST_MIN} characters`)
      .max(CHECKED_AGAINST_MAX, `Please keep it to ${CHECKED_AGAINST_MAX} characters or fewer`),
  })
  .refine((v) => v.npo_number || v.pbo_number, { message: "Enter an NPO number or a PBO reference number", path: ["npo_number"] })
  .refine((v) => !v.s18a_reference || v.pbo_number, { message: PBO_NEEDED_FOR_S18A, path: ["pbo_number"] });

/** The receipt details of a charity row, blanks as null. */
export function receiptDetailValues(row: Partial<Record<ReceiptDetailField, string | null | undefined>>): ReceiptDetailValues {
  const out = {} as ReceiptDetailValues;
  // Trimmed, so a stored "Cape Town " and a typed "Cape Town" are not listed as a change.
  for (const f of RECEIPT_DETAIL_FIELDS) out[f] = row[f]?.trim() || null;
  return out;
}

/** What the form shows, as one string (hidden on the form): a save compares it with what is saved now. */
export function seenDetails(values: ReceiptDetailValues): string {
  return JSON.stringify(RECEIPT_DETAIL_FIELDS.map((f) => values[f]));
}

export type ReceiptDetailChange = { field: ReceiptDetailField; label: string; from: string | null; to: string | null };

/** Each detail that differs, in form order. Exact comparison: a corrected capital letter or space is a change. */
export function receiptDetailChanges(before: ReceiptDetailValues, after: ReceiptDetailValues): ReceiptDetailChange[] {
  return RECEIPT_DETAIL_FIELDS.filter((f) => (before[f] ?? null) !== (after[f] ?? null)).map((f) => ({
    field: f,
    label: RECEIPT_DETAIL_LABELS[f],
    from: before[f] ?? null,
    to: after[f] ?? null,
  }));
}

/** For the audit trail: { field: { from, to } } for each change. Only these public receipt details, never anything secret. */
export function changesForAudit(changes: ReceiptDetailChange[]): Record<string, { from: string | null; to: string | null }> {
  return Object.fromEntries(changes.map((c) => [c.field, { from: c.from, to: c.to }]));
}

/** Read back from an audit entry (older or odd entries give an empty list). */
export function changesFromAudit(details: unknown): ReceiptDetailChange[] {
  const raw = (details as { changes?: unknown } | null)?.changes;
  if (!raw || typeof raw !== "object") return [];
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return RECEIPT_DETAIL_FIELDS.filter((f) => Object.hasOwn(raw, f)).map((f) => {
    const c = (raw as Record<string, { from?: unknown; to?: unknown }>)[f];
    return { field: f, label: RECEIPT_DETAIL_LABELS[f], from: str(c?.from), to: str(c?.to) };
  });
}

/** One change in words: `PBO reference number: now "930012345" (was "93001234")`. A blank shows as "left blank". */
export function changeLine(c: ReceiptDetailChange): string {
  const show = (v: string | null) => (v === null ? "left blank" : `"${v}"`);
  return `${c.label}: now ${show(c.to)} (was ${show(c.from)})`;
}

/** What the saved notice says about receipts already issued, with the number when it is known. */
export function issuedReceiptsLine(issued: number | null): string {
  if (issued === null) return "s18A receipts already issued are not changed: each keeps the details it was issued with.";
  if (issued === 0) return "No s18A receipts have been issued for this charity yet, so every receipt will print the corrected details.";
  return `The ${issued === 1 ? "1 s18A receipt" : `${issued.toLocaleString("en-ZA").replace(/[\s,]/g, " ")} s18A receipts`} already issued ${issued === 1 ? "is" : "are"} not changed: each keeps the details it was issued with.`;
}

/** After a save, the address says whether the charity was told (correctReceiptDetails). */
export const CORRECTED_KEYS = ["emailed", "not-emailed", "no-contact"] as const;
export type CorrectedKey = (typeof CORRECTED_KEYS)[number];
export const isCorrectedKey = (v: unknown): v is CorrectedKey => typeof v === "string" && (CORRECTED_KEYS as readonly string[]).includes(v);

/** Whether the charity was told about a correction, and what to do when it wasn't. */
export function correctedTellLine(key: CorrectedKey): string {
  switch (key) {
    case "emailed":
      return "The charity's contact was emailed what changed.";
    case "no-contact":
      return "The charity has no contact email on record, so please tell them what changed.";
    default:
      return "We couldn't email the charity, so please tell them what changed.";
  }
}

/**
 * The details were saved but the audit entry wasn't (06/12/2026): say so plainly, so nobody saves it again (that would
 * be refused as a change made in between), and say whether the charity was told.
 */
export function auditNotWrittenMessage(changeLines: string[], told: CorrectedKey): string {
  return [
    `The corrected details were saved, and new s18A receipts will print them (${changeLines.join("; ")}).`,
    "But Givezy's record of the change (the audit trail) wasn't saved, so please tell a developer. Don't save the correction again.",
    correctedTellLine(told),
  ].join(" ");
}
