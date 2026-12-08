/**
 * What a person checks before a charity is approved (18/11/2026). Money goes straight to the charity, so a charity
 * that isn't real is real money gone. Approving needs every check ticked, and a note of who at the organisation was
 * spoken to and when; both are kept in the audit trail. Kept dependency-free (shared by the form, the server action
 * and the tests). The written procedure, and what to do if a charity turns out not to be real, is
 * `docs/charity-approval-checklist.md`.
 */
export const vettingChecks = [
  {
    key: "register",
    label: "Registration: the NPO number (and the PBO number, if one is given) is on the public register, and the registered name there matches the name on the application.",
  },
  {
    key: "documents",
    label: "Documents: every uploaded document opens, is current, and is for this organisation (not another with a similar name).",
  },
  {
    key: "bank_letter",
    label: "Bank: the bank confirmation letter shows the same name as the registered name, and its account number matches the one entered.",
  },
  {
    key: "person",
    label: "A person: I spoke to a named person at the organisation, on a phone number or email found independently, not only the one on the application.",
  },
  {
    key: "online",
    label: "Real and active: its website or social pages (or a reference) show an organisation that matches the application.",
  },
] as const;

export type VettingKey = (typeof vettingChecks)[number]["key"];

/** The form field for one check. */
export const vettingField = (key: VettingKey) => `vet_${key}`;
export const SPOKE_TO_FIELD = "vet_spoke_to";
export const SPOKE_TO_MIN = 5;
export const SPOKE_TO_MAX = 300;

export type VettingResult = { ok: true; ticked: VettingKey[]; spokeTo: string } | { ok: false; message: string };

/** Reads the checks from the approval form: all of them ticked, and a note of who was spoken to. */
export function readVetting(formData: FormData): VettingResult {
  const missing = vettingChecks.filter((c) => formData.get(vettingField(c.key)) !== "on");
  if (missing.length) {
    return { ok: false, message: `Tick every check before approving. Still to tick: ${missing.map((c) => c.label.split(":")[0].toLowerCase()).join(", ")}.` };
  }
  const spokeTo = String(formData.get(SPOKE_TO_FIELD) ?? "").replace(/\s+/g, " ").trim();
  if (spokeTo.length < SPOKE_TO_MIN) {
    return { ok: false, message: "Write who you spoke to at the organisation and when (at least 5 characters)." };
  }
  return { ok: true, ticked: vettingChecks.map((c) => c.key), spokeTo: spokeTo.slice(0, SPOKE_TO_MAX) };
}

/** A check's short name, as "Still to tick" lists it ("registration", "a person"). */
const shortName = (label: string) => label.split(":")[0].toLowerCase();

/**
 * What is still to do on the approval form, checked on the page before "Approve this charity?" is asked (real-person
 * pass 02/12/2026: it asked first, and with nothing ticked the browser's popup pointed at the text box). Null when
 * everything is there. The server checks it all again (readVetting, readSameNumberNote).
 */
export function approvalStillToDo(formData: FormData, sameNumber: boolean): string | null {
  const untick = vettingChecks.filter((c) => formData.get(vettingField(c.key)) !== "on").map((c) => shortName(c.label));
  // Only charities that can issue s18A receipts are listed (Yehuda, 08/12/2026): both receipt ticks are needed too.
  if (formData.get("confirm_s18a") !== "on") untick.push("the s18A approval");
  if (formData.get("confirm_mandate") !== "on") untick.push("the signed mandate");
  const fill: string[] = [];
  if (String(formData.get(SPOKE_TO_FIELD) ?? "").replace(/\s+/g, " ").trim().length < SPOKE_TO_MIN) fill.push("who you spoke to, and when");
  if (sameNumber && String(formData.get(SAME_NUMBER_FIELD) ?? "").replace(/\s+/g, " ").trim().length < SAME_NUMBER_MIN) fill.push("why it's fine that another charity has the same number");
  const parts = [untick.length ? `Still to tick: ${untick.join(", ")}.` : "", fill.length ? `Still to fill in: ${fill.join(", ")}.` : ""].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/** A registration number reduced to its letters and digits, upper case, for comparing ("930-012 345" = "930012345"). */
export function registrationKey(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^0-9a-z]/gi, "").toUpperCase() : "";
}

/**
 * When another charity has the same NPO or PBO number, approving needs a written reason (22/11/2026: it was only a
 * warning, easy to scroll past). Kept in the audit trail.
 */
export const SAME_NUMBER_FIELD = "vet_same_number";
export const SAME_NUMBER_MIN = 10;
export const SAME_NUMBER_MAX = 500;

export type SameNumberResult = { ok: true; note: string | null } | { ok: false; message: string };

/** Reads the reason for approving despite a shared number; nothing is needed when no other charity shares it. */
export function readSameNumberNote(formData: FormData, sharedWith: string[]): SameNumberResult {
  if (!sharedWith.length) return { ok: true, note: null };
  const note = String(formData.get(SAME_NUMBER_FIELD) ?? "").replace(/\s+/g, " ").trim();
  if (note.length < SAME_NUMBER_MIN) {
    return {
      ok: false,
      message: `Another charity here has the same NPO or PBO number (${sharedWith.join(", ")}). Write why it's fine to approve this one (at least ${SAME_NUMBER_MIN} characters), then approve again. Nothing was changed.`,
    };
  }
  return { ok: true, note: note.slice(0, SAME_NUMBER_MAX) };
}
