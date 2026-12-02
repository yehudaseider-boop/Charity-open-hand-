/**
 * Receipt settings. The receipt wording and printed fields are decided by the
 * attorney (Yosef), so they are kept here, in one place, and receipts cannot
 * be issued for real until they are confirmed.
 */
export const receiptConfig = {
  /**
   * DRAFT wording. Not confirmed by the attorney. Until RECEIPT_WORDING_CONFIRMED=yes
   * is set, receipts are previews only: they carry a DRAFT mark and the issuing
   * job refuses to write anything.
   */
  wording: {
    title: "Section 18A receipt",
    /** {charity} and {period} are filled in. */
    statement:
      "This receipt is issued by {charity} for the purposes of section 18A of the Income Tax Act, 1962, for the donations listed on this receipt, received during {period}. {charity} confirms that these donations have been or will be used exclusively for the objects of the organisation in carrying on its public benefit activities.",
  },
  // Donor ID and tax numbers are printed as the last 4 digits only ("•••• 1234")
  // until the attorney says SARS requires the full number. Printing the full
  // number would mean decrypting it at issue time and keeping it in the receipt.
} as const;

/**
 * Keep the donor's FULL ID and income tax numbers in each new receipt's snapshot (encrypted as stored at checkout,
 * never in the clear), so they could be printed later without re-issuing (02/12/2026). Off unless
 * RECEIPT_KEEP_FULL_ID_NUMBERS=yes: keeping them is a POPIA decision for Yehuda and Yosef, and SARS's need for the full
 * numbers on the receipt is for Yosef to confirm. Nothing is printed differently either way.
 */
export function keepFullIdNumbersOnReceipts(): boolean {
  return process.env.RECEIPT_KEEP_FULL_ID_NUMBERS === "yes";
}

/**
 * Keep the donor's email address and phone number in each new receipt's snapshot (02/12/2026; SARS lists the donor's
 * contact details for an s18A receipt). Off unless RECEIPT_KEEP_DONOR_CONTACT=yes: an issued receipt can never be
 * changed, so these would outlive an erasure, which clears them from the gift (erase_donor_data). For Yosef and
 * Yehuda. Nothing is printed differently either way.
 */
export function keepDonorContactOnReceipts(): boolean {
  return process.env.RECEIPT_KEEP_DONOR_CONTACT === "yes";
}

export function receiptWordingConfirmed(): boolean {
  return process.env.RECEIPT_WORDING_CONFIRMED === "yes";
}

/** The job only writes real receipts when this is switched on (and the wording is confirmed). */
export function receiptsEnabled(): boolean {
  return process.env.RECEIPTS_ENABLED === "yes" && receiptWordingConfirmed();
}
