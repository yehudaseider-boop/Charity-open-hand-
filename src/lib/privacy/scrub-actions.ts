/**
 * Erasing someone (POPIA) also takes their name out of the dashboard's action records, which the charity's Activity
 * page shows (team roles, 10/11/2026). Pure helpers; src/lib/privacy/erase.ts reads and writes the rows.
 */

/** The s18A receipt check's actions name the donor (details.name) and the next donor to check (details.nextName). */
export const CERTIFICATE_KINDS = ["certificate_approved", "certificate_edited", "certificate_declined", "certificate_reopened"] as const;
/** Team actions name a person by email address (details.email). */
export const TEAM_KINDS = ["member_added", "member_removed", "role_changed"] as const;

const norm = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ").toLowerCase() : "");

/** The names a donor gave at checkout, as the receipt check shows them: "First Last", or the organisation's name. */
export function namesFrom(rows: { first_name?: string | null; last_name?: string | null; organisation_name?: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    const person = norm(`${r.first_name ?? ""} ${r.last_name ?? ""}`);
    if (person) out.add(person);
    const org = norm(r.organisation_name);
    if (org) out.add(org);
  }
  return out;
}

/**
 * A certificate action's details with the erased donor's name replaced by "a donor", or null when nothing names them.
 * Matching by name can also blank another donor with the very same name: that only loses a name, never shows one.
 */
export function scrubCertificateDetails(details: Record<string, unknown>, names: Set<string>, keys: Set<string> = new Set()): Record<string, unknown> | null {
  let changed = false;
  const out = { ...details };
  // The certificate key on the record is the donor's own, whatever name was shown at the time.
  if ((typeof details.key === "string" && keys.has(details.key) && details.name !== "a donor") || names.has(norm(details.name))) {
    out.name = "a donor";
    changed = true;
  }
  if (names.has(norm(details.nextName))) {
    out.nextName = "the next donor";
    changed = true;
  }
  return changed ? out : null;
}

/**
 * Whether a "recorded a gift" action names an erased donor: it was recorded for one of their donor records (its
 * donorId, kept since 30/11/2026, so it is found even after the gift was taken back and is gone), or one of their gifts
 * is in its undo (older rows).
 */
export function recordedGiftNamesThem(action: { details?: unknown; undo?: unknown }, giftIds: ReadonlySet<string>, donorIds: ReadonlySet<string>): boolean {
  const donorId = ((action.details ?? {}) as { donorId?: unknown }).donorId;
  if (typeof donorId === "string" && donorIds.has(donorId)) return true;
  const undone = ((action.undo ?? {}) as { donationIds?: unknown }).donationIds;
  return Array.isArray(undone) && undone.some((d) => typeof d === "string" && giftIds.has(d));
}
