/**
 * Emails from a charity to its donors: news and appeals (Yehuda, 21/10/2026). DRAFT WORDING for Yehuda
 * and Yosef. Pure helpers (tested): checking what was typed, choosing who it goes to, and the email itself.
 */
import { cleanDedicationName } from "@/lib/donations/dedication";
import type { EmailMessage } from "@/lib/email";
import { oneClickStopHeaders } from "@/lib/email/headers";
import { isDonorGroup, type DonorGroup } from "./insights";
import { hasOutsideWebAddress } from "./thank-you-note";
import { shownEmail } from "./dashboard";
import { EMAIL_IDS_IN_ADDRESS, parseView, viewQuery } from "./donor-view";

/**
 * A donor who asked not to get this charity's news and appeals (its stop link, the checkout tick, the charity noting
 * it, or "no emails from charities" overall): the column in the donor and donation downloads and the Donors page's
 * label (review 02/12/2026), so a charity that mails its list from elsewhere leaves them out too.
 */
export const NO_NEWS_LABEL = "No news or appeals";

/** "Yes" or "No" for the downloads; empty when there is no address to check (erased, or not shown to this role). */
export function noNewsText(email: string | null | undefined, stopped: ReadonlySet<string>): "Yes" | "No" | "" {
  const e = shownEmail(email);
  if (!e) return "";
  return stopped.has(e.trim().toLowerCase()) ? "Yes" : "No";
}

export const APPEAL_SUBJECT_MAX = 120;
export const APPEAL_BODY_MAX = 5000;
/** At most this many emails from one charity to one donor in 30 days (the database enforces it too). */
export const APPEALS_PER_MONTH = 4;

const clean = (s: string) =>
  s
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, "")
    .trim();

/** Why an email with an outside link is refused (review 02/12/2026). */
export const OUTSIDE_LINK_REFUSAL = "Leave out web addresses, apart from your page on Givezy: these emails can't carry links to other sites. Nothing was sent.";

/** What was typed. ownHosts: the site's own addresses (ownSiteHosts), the only links let through. */
export function checkAppeal(raw: { subject: unknown; body: unknown }, ownHosts: readonly string[] = []):
  | { ok: true; subject: string; body: string }
  | { ok: false; fieldErrors: { subject?: string; body?: string } } {
  // A subject is one line.
  const subject = clean(String(raw.subject ?? "")).replace(/\s+/g, " ");
  const body = clean(String(raw.body ?? ""));
  const fieldErrors: { subject?: string; body?: string } = {};
  if (subject.length < 3) fieldErrors.subject = "Give your email a subject, for example: Winter parcels, how you helped";
  else if (subject.length > APPEAL_SUBJECT_MAX) fieldErrors.subject = `Keep the subject to ${APPEAL_SUBJECT_MAX} characters or fewer`;
  else if (hasOutsideWebAddress(subject, ownHosts)) fieldErrors.subject = OUTSIDE_LINK_REFUSAL;
  if (body.length < 10) fieldErrors.body = "Write your message: a few sentences is enough";
  else if (body.length > APPEAL_BODY_MAX) fieldErrors.body = `Keep it to ${APPEAL_BODY_MAX.toLocaleString("en-ZA").replace(/ |,/g, " ")} characters or fewer`;
  else if (hasOutsideWebAddress(body, ownHosts)) fieldErrors.body = OUTSIDE_LINK_REFUSAL;
  return fieldErrors.subject || fieldErrors.body ? { ok: false, fieldErrors } : { ok: true, subject, body };
}

/** Who an email is for: every donor, one group, one tag, a saved list, or the people who gave to a campaign. */
export type Audience =
  | { kind: "all" }
  | { kind: "group"; group: DonorGroup }
  | { kind: "tag"; tagId: string }
  | { kind: "segment"; segmentId: string }
  | { kind: "campaign"; campaignId: string }
  /** A Keeping donors list (23/11/2026): who gave in the year before the chosen tax year, or earlier, and not since. */
  | { kind: "keeping"; list: KeepingAudienceList; year: "this" | "last" }
  /** Donors with a paid gift this calendar month, or this tax year (24/11/2026, for thank-yous Givy prepares). */
  | { kind: "gave"; period: GavePeriod }
  /** Donors with a monthly donation running now (24/11/2026). */
  | { kind: "monthly" }
  /** Donors who asked for an s18A receipt on at least one gift (24/11/2026), as the Donors page's s18A filter. */
  | { kind: "s18a" }
  /**
   * One donor (24/11/2026: a thank-you to one named donor that Givy prepared). Only ever resolved on the server
   * against this charity's own donor list (pickAudience), so an id from another charity finds nobody.
   */
  | { kind: "donor"; donorId: string }
  /**
   * Donors ticked on the Donors list (07/12/2026), up to EMAIL_IDS_IN_ADDRESS. Resolved on the server against this
   * charity's own list only, so an id that isn't one of its donors finds nobody.
   */
  | { kind: "chosen"; donorIds: string[] }
  /**
   * "Choose all in this view" on the Donors list (07/12/2026): the view's filters, worked out again when checking and
   * when sending (no ids, so any number of donors, with no new table). `query` is the view in one fixed order.
   */
  | { kind: "view"; query: string };

export type GavePeriod = "this_month" | "this_tax_year";

/** What the 24/11/2026 audiences are called in the form and on the sent email's line. */
export const WHEN_GAVE_LABELS = {
  "gave:this_month": "Gave this month",
  "gave:this_tax_year": "Gave this tax year",
  monthly: "Give every month",
  "s18a:asked": "Asked for an s18A receipt",
} as const;

/** What a one-donor audience is called in the form and on the sent email's line (a typed name, kept short). */
export function oneDonorLabel(name: string | null | undefined): string {
  const n = (name ?? "").replace(/\s+/g, " ").trim() || "a donor";
  return `Only ${n.length > 80 ? `${n.slice(0, 80)}…` : n}`;
}

/** Whether an email also shows in donors' Givezy app: a thank-you prepared with Givy (kept on the email's audience). */
export function showsInApp(audience: unknown): boolean {
  return Boolean(audience && typeof audience === "object" && (audience as { inApp?: unknown }).inApp === true);
}

/** The Keeping donors lists that can be emailed: the donors who haven't given since. */
export type KeepingAudienceList = "lybunt" | "sybunt";

/** What a Keeping donors audience is called in the form and on the sent email's line. */
export function keepingAudienceLabel(list: KeepingAudienceList, year: "this" | "last"): string {
  if (list === "sybunt") return year === "this" ? "Gave in an earlier year, not since" : "Gave before the tax year before last, not since";
  return year === "this" ? "Gave last tax year, not since" : "Gave the tax year before last, not since";
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The audience as chosen in the form ("all", "group:lapsed", "tag:<id>", "segment:<id>", "campaign:<id>",
 * "keeping:lybunt" or "keeping:sybunt", with ":last" when looking back from last tax year).
 */
export function parseAudience(v: unknown): Audience | null {
  const s = String(v ?? "");
  if (s.startsWith("chosen:")) {
    const raw = s.slice(7).split(",");
    const ids = [...new Set(raw.map((x) => x.trim().toLowerCase()))];
    if (!ids.length || ids.length > EMAIL_IDS_IN_ADDRESS || ids.some((x) => !uuid.test(x))) return null;
    return { kind: "chosen", donorIds: ids };
  }
  if (s.startsWith("view:")) {
    // Read as an address would be, then written back in one order (tag ids are checked against the charity later).
    const sp = Object.fromEntries(new URLSearchParams(s.slice(5, 2000)));
    // A search never travels in an Email donors address (a searched email address would): the Donors list doesn't
    // offer it, and a view with one is refused rather than widened to everyone the other filters match.
    if (sp.q) return null;
    const { view } = parseView(sp, { taxYear: true });
    return { kind: "view", query: viewQuery(view, { sort: false }) };
  }
  if (s === "all") return { kind: "all" };
  if (s === "gave:this_month") return { kind: "gave", period: "this_month" };
  if (s === "gave:this_tax_year") return { kind: "gave", period: "this_tax_year" };
  if (s === "monthly") return { kind: "monthly" };
  if (s === "s18a:asked") return { kind: "s18a" };
  const parts = s.split(":");
  const [kind, id, extra] = parts;
  if (kind === "group" && isDonorGroup(id)) return { kind: "group", group: id };
  if (kind === "keeping" && parts.length <= 3 && (id === "lybunt" || id === "sybunt") && (extra === undefined || extra === "last")) return { kind: "keeping", list: id, year: extra ? "last" : "this" };
  if (!uuid.test(id ?? "")) return null;
  if (kind === "tag") return { kind: "tag", tagId: id.toLowerCase() };
  if (kind === "segment") return { kind: "segment", segmentId: id.toLowerCase() };
  if (kind === "campaign") return { kind: "campaign", campaignId: id.toLowerCase() };
  if (kind === "donor" && parts.length === 2) return { kind: "donor", donorId: id.toLowerCase() };
  return null;
}

export function audienceValue(a: Audience): string {
  switch (a.kind) {
    case "all": return "all";
    case "group": return `group:${a.group}`;
    case "tag": return `tag:${a.tagId}`;
    case "segment": return `segment:${a.segmentId}`;
    case "campaign": return `campaign:${a.campaignId}`;
    case "keeping": return `keeping:${a.list}${a.year === "last" ? ":last" : ""}`;
    case "gave": return `gave:${a.period}`;
    case "monthly": return "monthly";
    case "s18a": return "s18a:asked";
    case "donor": return `donor:${a.donorId}`;
    case "chosen": return `chosen:${a.donorIds.join(",")}`;
    case "view": return `view:${a.query}`;
  }
}

/** The first name to greet a donor by: a person's first name; nothing for a company or trust. */
export function greetingName(d: { donor_type: string; display_name: string }): string | null {
  if (d.donor_type !== "individual") return null;
  return cleanDedicationName(d.display_name.trim().split(/\s+/)[0] ?? null);
}

/**
 * One donor's copy. Their first name and the charity's words only: never amounts or other donors.
 * oneClickUrl (a donor's real copy, not a test) adds the mail app's own one-click stop.
 */
export function appealEmail(
  to: string,
  v: { charityName: string; firstName: string | null; subject: string; body: string; stopUrl: string; replyTo: string | null; oneClickUrl?: string },
): EmailMessage {
  return {
    to,
    subject: v.subject,
    ...(v.replyTo ? { replyTo: v.replyTo } : {}),
    ...(v.oneClickUrl ? { headers: oneClickStopHeaders(v.oneClickUrl) } : {}),
    // The charity's own words, in their own box headed with its name (13/11/2026): escaped, and nothing in them becomes
    // a link, a button or one of Givezy's lilac cards, so an appeal can never pass itself off as a message from Givezy.
    quoted: { heading: v.charityName.replace(/\s+/g, " ").trim(), body: v.body, inText: v.body },
    text: [
      v.firstName ? `Dear ${v.firstName},` : "Hello,",
      "",
      v.body,
      "",
      `From ${v.charityName}`,
      "",
      "",
      v.replyTo ? `${v.charityName} sent this through Givezy. Reply to this email to reach them.` : `${v.charityName} sent this through Givezy.`,
      `You're getting this because you gave to ${v.charityName} on Givezy. To stop emails from ${v.charityName}: ${v.stopUrl}`,
    ].join("\n"),
  };
}
