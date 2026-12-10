import { saIdDigits, saIdProblem } from "@/lib/sa-id";

/**
 * Adding an SA ID number to a monthly donation set up before 03/11/2026 with only an income tax number
 * (decided 03/11/2026: nudge those donors on the account page, keep s18A on their gifts). SARS's IT3(d)
 * report does not accept a donor with only a tax number, so every new monthly gift (which copies the
 * first gift's details) would carry a receipt that cannot be reported.
 *
 * The rules of who is asked and which gifts are updated live here, with no database, so they can be tested.
 */

export const NUDGE_TEXT =
  "Add your SA ID number so your s18A receipts for this monthly donation can be reported to SARS. Your income tax number alone is no longer enough.";
export const SAVED_TEXT = "Saved. From now on your monthly donations carry your ID number, and this tax year's gifts have been updated.";
export const CONFIRM_TEXT = "This replaces the details on your monthly donation. Continue?";

export type MonthlyForNudge = {
  status: string;
  wants_18a: boolean | null;
  first_donation_id: string | null;
  /** Set once an ID number was added after the first gift was receipted: new gifts already carry it. */
  id_number_carry_last4?: string | null;
};

export type SourceDetails = {
  donor_type: string;
  id_number_encrypted: string | null;
  tax_reference_encrypted: string | null;
  address_line1: string | null;
  erased_at?: string | null;
};

/**
 * A live (active or paused) s18A monthly donation of an individual whose details carry an income tax number but no
 * ID number. Not one set up with "Add my details after paying" (no ID number, no tax number, or no address): the
 * account page's "s18A details still needed" asks for those, so one gift never shows two ID forms.
 */
export function needsIdNudge(m: MonthlyForNudge, details: SourceDetails | null | undefined): boolean {
  if (m.status !== "active" && m.status !== "paused") return false;
  if (!m.wants_18a || !m.first_donation_id) return false;
  if (m.id_number_carry_last4) return false;
  if (!details || details.erased_at) return false;
  if (!details.tax_reference_encrypted || !details.address_line1?.trim()) return false;
  return details.donor_type === "individual" && !details.id_number_encrypted;
}

/** The ID number as typed, cleaned, or a plain reason it was refused. */
export function cleanSaIdNumber(raw: unknown): { ok: true; id: string } | { ok: false; message: string } {
  const typed = typeof raw === "string" ? saIdDigits(raw) : "";
  // What is wrong with it, in plain words, as at checkout and in the app (23/11/2026).
  const problem = saIdProblem(typed);
  if (problem) return { ok: false, message: problem };
  return { ok: true, id: typed };
}

export type GiftForUpdate = {
  id: string;
  recurring_id: string | null;
  donor_id: string;
  status: string;
  tax_year: number | null;
};

/**
 * Which of a monthly donation's gifts get the new ID number: this donation's own paid gifts of the current
 * tax year that belong to the signed-in person's donor records and are not on an issued s18A receipt. A
 * gift on an issued receipt is never changed: the receipt is what it was issued as.
 */
export function giftsToUpdate(
  gifts: GiftForUpdate[],
  scope: { recurringId: string; donorIds: ReadonlySet<string>; taxYear: number; onIssuedReceipt: ReadonlySet<string> },
): string[] {
  return gifts
    .filter(
      (g) =>
        g.recurring_id === scope.recurringId &&
        scope.donorIds.has(g.donor_id) &&
        g.status === "paid" &&
        g.tax_year === scope.taxYear &&
        !scope.onIssuedReceipt.has(g.id),
    )
    .map((g) => g.id);
}

/**
 * An SA ID number added after the first gift was receipted lives on the monthly donation itself ("carry"), because
 * the first gift can no longer change. Every new gift takes it, only where the copied details have no ID number.
 */
export function withCarriedId<T extends Record<string, unknown> | null>(
  details: T,
  rec: { id_number_carry_encrypted?: string | null; id_number_carry_last4?: string | null; receipt_identity_carry?: string | null },
): T {
  if (!details || !rec.id_number_carry_encrypted) return details;
  if (details.id_number_encrypted || details.erased_at || details.donor_type !== "individual") return details;
  return {
    ...details,
    id_number_encrypted: rec.id_number_carry_encrypted,
    id_number_last4: rec.id_number_carry_last4 ?? null,
    receipt_identity: rec.receipt_identity_carry ?? details.receipt_identity ?? null,
  };
}

/**
 * A tax number added later (Yehuda, 03/12/2026: added once, it counts for all of that donor's gifts): a new monthly
 * gift copies the first gift's details, and a first gift already on an issued receipt or in a closed year can no
 * longer change, so the number is taken from this donation's newest gift that has it, with the same kind of donor
 * and the same ID or registration number. Only where the copied details have none.
 */
export function withCarriedTaxNumber<T extends Record<string, unknown> | null>(
  details: T,
  source: { donor_type?: unknown; receipt_identity?: unknown; tax_reference_encrypted?: unknown; tax_reference_last4?: unknown; erased_at?: unknown } | null | undefined,
): T {
  if (!details || !source?.tax_reference_encrypted) return details;
  if (details.tax_reference_encrypted || details.erased_at || source.erased_at) return details;
  if (!details.receipt_identity || source.receipt_identity !== details.receipt_identity || source.donor_type !== details.donor_type) return details;
  return { ...details, tax_reference_encrypted: source.tax_reference_encrypted, tax_reference_last4: source.tax_reference_last4 ?? null };
}
