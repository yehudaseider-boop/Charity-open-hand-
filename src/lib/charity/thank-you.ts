/**
 * Thank-you emails from a charity to the people who gave in a month. DRAFT WORDING for Yehuda.
 * Givezy sends them, so the charity never handles donors' addresses. Pure helpers (tested).
 */
import { cleanDedicationName } from "@/lib/donations/dedication";
import type { EmailMessage } from "@/lib/email";
import { oneClickStopHeaders } from "@/lib/email/headers";
import { OUTSIDE_LINK_REFUSAL } from "./appeals-rules";
import { saDate } from "./dashboard";
import { hasOutsideWebAddress } from "./thank-you-note";

export const THANK_YOU_MAX = 1000;
export const THANK_YOU_MIN = 10;

/** "2026-10-01" -> "October 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** This month and the two before it, newest first, as the first day of each month (Johannesburg calendar). */
export function recentMonths(now: Date, count = 3): string[] {
  const [y, m] = saDate(now).split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const total = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`);
  }
  return out;
}

/** The month as timestamps for the database: first moment to the first moment of the next month. */
export function monthPeriod(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return { from: `${month}T00:00:00+02:00`, to: `${next}T00:00:00+02:00` };
}

/** What was typed. ownHosts: the site's own addresses (ownSiteHosts), the only links let through. */
export function checkThankYou(raw: string, ownHosts: readonly string[] = []): { ok: true; body: string } | { ok: false; message: string } {
  const body = raw
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  if (body.length < THANK_YOU_MIN) return { ok: false, message: "Write a few words of thanks." };
  if (body.length > THANK_YOU_MAX) return { ok: false, message: `Please keep it to ${THANK_YOU_MAX} characters or fewer.` };
  if (hasOutsideWebAddress(body, ownHosts)) return { ok: false, message: OUTSIDE_LINK_REFUSAL };
  return { ok: true, body };
}

/** Monday of the week (Johannesburg calendar) as "yyyy-mm-dd": a donor is thanked personally at most once in it. */
export function weekStart(now: Date): string {
  const [y, m, d] = saDate(now).split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  const back = (day.getUTCDay() + 6) % 7;
  day.setUTCDate(day.getUTCDate() - back);
  return day.toISOString().slice(0, 10);
}

/** A charity's personal thank-you to one donor. Their first name and the charity's words only. */
export function oneDonorThankYouEmail(
  to: string,
  v: { charityName: string; firstName: string | null; body: string; stopUrl: string; replyTo: string | null; oneClickUrl?: string },
): EmailMessage {
  // One line only, even for names saved before checkout cleaned them.
  const name = cleanDedicationName(v.firstName);
  return {
    to,
    subject: `A thank-you from ${v.charityName}`,
    ...(v.replyTo ? { replyTo: v.replyTo } : {}),
    ...(v.oneClickUrl ? { headers: oneClickStopHeaders(v.oneClickUrl) } : {}),
    // The charity's own words, in their own box headed with its name (13/11/2026): never links or Givezy's own cards.
    quoted: { heading: v.charityName.replace(/\s+/g, " ").trim(), body: v.body, inText: v.body },
    text: [
      name ? `Dear ${name},` : "Hello,",
      "",
      v.body,
      "",
      `From ${v.charityName}`,
      "",
      "",
      v.replyTo ? `${v.charityName} sent this through Givezy. Reply to this email to reach them.` : `${v.charityName} sent this through Givezy.`,
      `You're getting this because you gave to ${v.charityName} on Givezy. To stop thank-you emails from charities: ${v.stopUrl}`,
    ].join("\n"),
  };
}

/** One donor's thank-you. Their first name only: never amounts, other donors or anything else. */
export function thankYouEmail(
  to: string,
  v: { charityName: string; firstName: string | null; month: string; body: string; stopUrl: string; replyTo?: string | null; oneClickUrl?: string },
): EmailMessage {
  // One line only, even for names saved before checkout cleaned them.
  const name = cleanDedicationName(v.firstName);
  return {
    to,
    subject: `A thank-you from ${v.charityName}`,
    ...(v.replyTo ? { replyTo: v.replyTo } : {}),
    ...(v.oneClickUrl ? { headers: oneClickStopHeaders(v.oneClickUrl) } : {}),
    // The charity's own words, in their own box (13/11/2026): never links or Givezy's own cards.
    quoted: { heading: v.charityName.replace(/\s+/g, " ").trim(), body: v.body, inText: v.body },
    text: [
      name ? `Dear ${name},` : "Hello,",
      "",
      `${v.charityName} asked us to pass this on to everyone who gave to them in ${monthLabel(v.month)}:`,
      "",
      v.body,
      "",
      "",
      `You're getting this because you gave to ${v.charityName} on Givezy. To stop thank-you emails from charities: ${v.stopUrl}`,
      "",
      "The Givezy team",
    ].join("\n"),
  };
}
