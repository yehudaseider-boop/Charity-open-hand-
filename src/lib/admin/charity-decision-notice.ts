/**
 * What Admin, Charities, an application says after Approve or Send back for changes (real-person pass 02/12/2026).
 * The Decision box is only shown while an application waits for review, so a message kept in that box vanished with
 * it the moment the status changed. The action now ends on the charity's page with a key in the address
 * (`?done=sent_back`), and the page shows the matching words at the top. Only keys listed here are shown, so nothing
 * typed into the address is ever repeated on the page.
 */

export type CharityDecisionKey =
  | "approved"
  | "approved_no_contact"
  | "approved_not_emailed"
  | "sent_back"
  | "sent_back_no_contact"
  | "sent_back_not_emailed";

type Tone = "success" | "warning";

const WORDS: Record<CharityDecisionKey, { tone: Tone; text: string }> = {
  approved: { tone: "success", text: "Approved. The charity has been emailed." },
  approved_no_contact: { tone: "warning", text: "Approved. (No contact email on file, so nobody was emailed.)" },
  approved_not_emailed: { tone: "warning", text: "Approved. We couldn't email the charity, so please let them know." },
  sent_back: { tone: "success", text: "Sent back to the charity, and they've been emailed what to fix." },
  sent_back_no_contact: { tone: "warning", text: "Sent back to the charity. (No contact email on file, so nobody was emailed.)" },
  sent_back_not_emailed: { tone: "warning", text: "Sent back to the charity. We couldn't email them what to fix, so please let them know." },
};

/** The words for the page, or null when the address carries nothing we sent. */
export function charityDecisionNotice(key: unknown): { tone: Tone; text: string } | null {
  return typeof key === "string" && Object.hasOwn(WORDS, key) ? WORDS[key as CharityDecisionKey] : null;
}

/** Which outcome an approval or a send-back had, from whether there was a contact email and whether the email went. */
export function decisionKey(kind: "approved" | "sent_back", contactEmail: string | null | undefined, emailed: boolean): CharityDecisionKey {
  if (!contactEmail) return `${kind}_no_contact`;
  return emailed ? kind : `${kind}_not_emailed`;
}
