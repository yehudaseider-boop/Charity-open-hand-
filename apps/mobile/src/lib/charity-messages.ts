import { postedWhen } from "./charity-news";
import type { NewsStop } from "./pay-api";

/**
 * "From your charities" (24/11/2026, Yehuda: donors see a charity's thank-you "inside the Givezy app (a message in the
 * app, no phone push notification)"). A charity's thank-you, sent from its dashboard by a person on its team, reaches
 * a donor who uses the app by email and here. Only donors whose email went get it, so the same "stop these emails"
 * choice covers both. Pure, so it is tested without a phone.
 */

export type CharityMessage = {
  id: string;
  charityName: string;
  /** The charity's id, for "Stop news and messages from this charity" (null on an old row without it). */
  charityId: string | null;
  /** The charity's page in the app, when it is listed. */
  slug: string | null;
  subject: string;
  body: string;
  sentAt: Date;
  read: boolean;
};

/** A row as the database gives it (donor_messages with the charity's name), read through row-level security. */
export type MessageRow = {
  id: string;
  subject: string;
  body: string;
  sent_at: string;
  read_at: string | null;
  charity_id?: string | null;
  charities: { name_en: string; slug: string } | { name_en: string; slug: string }[] | null;
};

/** How many Home shows; the rest are on the Messages page. */
export const HOME_MESSAGES = 2;
/** How many are read at once (newest first). */
export const MESSAGES_LIMIT = 50;
/** A long message is shortened on Home and in the list until "Read all" is pressed. */
export const SHORT_LINES = 4;

/** Whether a message is longer than the shortened view (about 40 characters a line on a phone, or several paragraphs). */
export function isLongMessage(body: string): boolean {
  return body.length > SHORT_LINES * 40 || body.split("\n").length > SHORT_LINES;
}

export function toMessages(rows: MessageRow[]): CharityMessage[] {
  return rows
    .map((r) => {
      const c = Array.isArray(r.charities) ? (r.charities[0] ?? null) : r.charities;
      return {
        id: r.id,
        charityName: c?.name_en?.trim() || "A charity you gave to",
        charityId: r.charity_id ?? null,
        slug: c?.slug ?? null,
        subject: r.subject.trim(),
        body: r.body.trim(),
        sentAt: new Date(r.sent_at),
        read: r.read_at !== null,
      };
    })
    .filter((m) => m.body.length > 0 && !Number.isNaN(m.sentAt.getTime()))
    .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
}

export function unreadCount(messages: CharityMessage[]): number {
  return messages.filter((m) => !m.read).length;
}

/** "Today", "Yesterday" or dd/mm/yyyy, as for news. */
export function sentWhen(m: CharityMessage, today: Date): string {
  return postedWhen(m.sentAt, today);
}

/** Marks one read in a list (what the screen shows straight away, before the server answers). */
export function markedRead(messages: CharityMessage[], id: string): CharityMessage[] {
  return messages.map((m) => (m.id === id ? { ...m, read: true } : m));
}

/** Whether the table isn't there yet (the database change hasn't run): then there are simply no messages. */
export function isMissingTable(e: { code?: string } | null | undefined): boolean {
  return e?.code === "PGRST205" || e?.code === "42P01";
}

/**
 * After "Stop news and messages from this charity" (store-rules check, 04/12/2026): what just happened, for the Undo bar.
 * The same choice as the stop link in the charity's emails, so it names everything that stops.
 */
export function stoppedLine(charityName: string): string {
  return `Stopped. No more news, appeals or thank-yous from ${charityName}, in the app or by email.`;
}

/**
 * After Undo or Turn back on, by what is in place afterwards (code review 04/12/2026): a "No news or appeals" tick from
 * checkout comes back with it, so only thank-yous return then.
 */
export function restartedLine(charityName: string, now: NewsStop | null): string {
  if (now === "checkout") return `Turned back on. Thank-yous from ${charityName} can reach you again. News and appeals stay off, as you chose when you gave.`;
  return `Turned back on. News and messages from ${charityName} can reach you again.`;
}

/**
 * What a message card says and offers about stopping, by the strongest stop in place for its charity:
 * - the charity's own block: say so plainly; nothing to offer (only the charity can lift it);
 * - the donor's own stop: say it is stopped, offer Turn back on;
 * - a checkout tick alone, or nothing: say nothing (thank-yous still come), offer Stop.
 */
export function stopOnCard(now: NewsStop | null | undefined): { line: string | null; action: "stop" | "restart" | null } {
  if (now === "charity") return { line: "This charity has stopped sending you news and messages.", action: null };
  if (now === "stop_link") return { line: "News and messages from this charity are stopped.", action: "restart" };
  return { line: null, action: "stop" };
}

/** The stops with one charity's changed (what the screen shows once the server has saved it). */
export function withStop(stops: ReadonlyMap<string, NewsStop>, charityId: string, now: NewsStop | null): Map<string, NewsStop> {
  const next = new Map(stops);
  if (now) next.set(charityId, now);
  else next.delete(charityId);
  return next;
}
