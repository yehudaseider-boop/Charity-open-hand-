/**
 * What "Report this" says in the email to Givezy (Apple guideline 1.2: a way to report content the app didn't write).
 * It names the charity and what is reported, so a person can find it: a news update, a message the charity sent the
 * donor (store-rules check, 04/12/2026), or the charity's page. Pure, so the website's tests run it.
 */
export type ReportTarget = { charityName: string; slug: string | null; updateId?: string; messageId?: string };

/** "an update from X", "a message from X" or "X's page". */
export function reportWhat(t: ReportTarget): string {
  if (t.messageId) return `a message from ${t.charityName}`;
  if (t.updateId) return `an update from ${t.charityName}`;
  return `${t.charityName}'s page`;
}

/** The email's subject, with the ids a person at Givezy needs to find it. */
export function reportSubject(t: ReportTarget): string {
  const ids = [t.slug, t.messageId ?? t.updateId].filter((x): x is string => Boolean(x));
  return `Report: ${reportWhat(t)}${ids.length ? ` (${ids.join(", ")})` : ""}`;
}

/** What a screen reader says for the link. */
export function reportLabel(t: ReportTarget): string {
  if (t.messageId) return `Report this message from ${t.charityName}`;
  if (t.updateId) return `Report this update from ${t.charityName}`;
  return `Report something on ${t.charityName}'s page`;
}
