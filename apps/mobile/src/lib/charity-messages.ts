import { postedWhen } from "./charity-news";
import { currentStops, subscribeStops } from "./news-stops-store";
import type { NewsStop, NewsStopResult } from "./pay-api";

/** How long Undo stays possible after a Stop or Turn back on: the same as our server allows. */
export const NEWS_UNDO_MINUTES = 15;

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
 * After Turn back on, by what is in place afterwards (code review 04/12/2026). Turn back on removes only the donor's
 * own stop: a "No news or appeals" tick from checkout stays (only thank-yous return then), and so does the charity's
 * own block (nothing returns then, so it never says "Turned back on").
 */
export function restartedLine(charityName: string, now: NewsStop | null): string {
  if (now === "charity") return `Your stop is off, but ${charityName} has stopped sending you news and messages itself, so none will come.`;
  if (now === "checkout") return `Turned back on. Thank-yous from ${charityName} can reach you again. News and appeals stay off, as you chose when you gave.`;
  return `Turned back on. News and messages from ${charityName} can reach you again.`;
}

/**
 * When Stop or Turn back on changed nothing (code review 04/12/2026: the screen was out of date, or the charity's own
 * block was in place): what is true now, and that nothing was changed. No Undo then.
 */
export function unchangedLine(charityName: string, stop: boolean, now: NewsStop | null): string {
  if (now === "charity") return `${charityName} has stopped sending you news and messages, and only the charity can change that. Nothing was changed.`;
  // Stop with no stop in place and nothing saved: there was no address on the account to stop it under.
  if (stop && now === null) return `We couldn't find an email address on your account to stop these under. Nothing was changed.`;
  if (stop && now === "checkout") return "Nothing was changed. Please look at this message again in a moment.";
  if (stop) return `News and messages from ${charityName} were already stopped. Nothing was changed.`;
  if (now === "checkout") return `Thank-yous from ${charityName} can already reach you. News and appeals stay off, as you chose when you gave. Nothing was changed.`;
  if (now === "stop_link") return `News and messages from ${charityName} are still stopped. Nothing was changed. Please try again.`;
  return `News and messages from ${charityName} can already reach you. Nothing was changed.`;
}

/** After Undo, by what is in place once the earlier change is put back exactly as it was. */
export function undoneLine(charityName: string, changed: boolean, now: NewsStop | null, tooLate = false): string {
  if (tooLate) return `It's too late to undo that: it has changed since, or it was more than ${NEWS_UNDO_MINUTES} minutes ago. Nothing was changed.`;
  if (!changed && now === "charity") return `${charityName} has stopped sending you news and messages itself, and only the charity can change that. Nothing was changed.`;
  if (!changed) return "That was already put back. Nothing was changed.";
  if (now === "charity") return `Undone. ${charityName} has stopped sending you news and messages itself.`;
  if (now === "stop_link") return `Undone. News and messages from ${charityName} are stopped again.`;
  if (now === "checkout") return `Undone. Thank-yous from ${charityName} can reach you. News and appeals stay off, as you chose when you gave.`;
  return `Undone. News and messages from ${charityName} can reach you again.`;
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

/** What the screen's Undo bar shows (the same shape as UndoMessage, kept here so this file imports nothing from screens). */
type UndoMessage = { text: string; label?: string; run?: () => void };
/** The screen's Undo bar setter (a React state setter, so a bar can be cleared only while it is still the one showing). */
type Show = (u: UndoMessage | null | ((current: UndoMessage | null) => UndoMessage | null)) => void;

type SetStop = (charityId: string, change: boolean | { undo: string }) => Promise<NewsStopResult>;

/**
 * Calls `done` once, when the shared stops change after `at` (another Stop, Undo or reload, on any screen) or after
 * NEWS_UNDO_MINUTES; returns a function that stops watching.
 */
function untilStopsChange(at: number, done: () => void): () => void {
  let unsubscribe = () => {};
  const finish = () => {
    clearTimeout(timer);
    unsubscribe();
  };
  const timer = setTimeout(() => (finish(), done()), NEWS_UNDO_MINUTES * 60_000);
  unsubscribe = subscribeStops(() => {
    if (currentStops().changes !== at) {
      finish();
      done();
    }
  });
  return finish;
}

/**
 * What a card's Stop or Turn back on does on a screen: saves it, then shows what just happened with Undo (the
 * dashboard's pattern), or what went wrong. Undo puts back exactly what that change did (code review 04/12/2026), so a
 * checkout "No news or appeals" tick or the charity's own block is never lost or added. The Undo bar goes away once
 * anything else changes the stops, or after NEWS_UNDO_MINUTES (our server refuses an older Undo too). When nothing
 * changed, it says so, with no Undo. An Undo that fails offers Try again. Home and Messages both use it.
 */
export function stopWithUndo(setStop: SetStop, show: Show) {
  const undoIt = async (m: CharityMessage, charityId: string, undo: string): Promise<void> => {
    const u = await setStop(charityId, { undo });
    if (u.ok) return show({ text: undoneLine(m.charityName, u.changed, u.stop, u.tooLate === true) });
    const retry: UndoMessage = {
      text: u.message,
      label: "Try again",
      run: () => {
        show(null);
        void undoIt(m, charityId, undo);
      },
    };
    show(retry);
  };
  return async (m: CharityMessage, stop: boolean): Promise<void> => {
    const charityId = m.charityId;
    if (!charityId) return;
    const r = await setStop(charityId, stop);
    if (!r.ok) return show({ text: r.message });
    if (!r.changed) return show({ text: unchangedLine(m.charityName, stop, r.stop) });
    const text = stop ? stoppedLine(m.charityName) : restartedLine(m.charityName, r.stop);
    const undo = r.undo;
    if (!undo) return show({ text });
    let stopWatching = () => {};
    const mine: UndoMessage = {
      text,
      label: "Undo",
      run: () => {
        stopWatching();
        show(null);
        void undoIt(m, charityId, undo);
      },
    };
    stopWatching = untilStopsChange(currentStops().changes, () => show((current) => (current === mine ? null : current)));
    show(mine);
  };
}
