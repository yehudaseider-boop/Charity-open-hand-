import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { ownSiteHosts } from "@/lib/request-origin";
import { mentionsWebAddress, webAddressesIn } from "./thank-you-note";

/**
 * Charities' emails to donors whose words have a web address in them (Yehuda, 07/12/2026, decision 10; "Security check
 * of 18/11/2026", point 1): flagged for Givezy to look at, not blocked. Givezy doesn't review an email before it goes,
 * so Admin lists them after: news and appeals, monthly thank-yous and personal thank-yous of the last FLAG_DAYS days,
 * and every saved donor journey email, however long ago it was saved (they keep going out). Links to Givezy's own addresses are safe and not listed.
 * The charity sees the same flag before it sends. Read with the service role, for Givezy's admins only.
 */

export const FLAG_DAYS = 90;
/** Rows are read in pages of this many, newest first, until the 90 days are covered. */
export const PAGE = 1000;
/** At most this many of one kind are read; the page says so when that is reached. */
export const READ_CAP = 10_000;
const DAY = 86_400_000;
/**
 * A wide net for the database (Postgres regex, any case): everything mentionsWebAddress could flag has one of these,
 * and most plain thank-yous have none, so one bulk send of 600 plain thank-yous doesn't crowd the others out.
 */
export const MAYBE_ADDRESS = String.raw`[a-z0-9-]\.[a-z0-9]|://|www\.|\(dot\)|\[dot\]|\sdot\s|\s\.\s`;

export type FlagKind = "appeal" | "thank_you" | "personal_thank_you" | "journey";
export const FLAG_KIND_LABEL: Record<FlagKind, string> = {
  appeal: "News or appeal",
  thank_you: "Monthly thank-you",
  personal_thank_you: "Personal thank-you",
  journey: "Donor journey email",
};
export type SentWords = { kind: FlagKind; charityId: string; sentAt: string; subject: string | null; body: string };
export type FlaggedEmail = SentWords & { addresses: string[]; copies: number };

/**
 * The ones to look at, newest first. A personal thank-you sent to several donors with the same words is one line, with
 * how many went. Pure.
 */
export function flagged(rows: SentWords[], ownHosts: readonly string[] = []): FlaggedEmail[] {
  const byKey = new Map<string, FlaggedEmail>();
  for (const r of rows) {
    const words = `${r.subject ?? ""}\n${r.body}`;
    if (!mentionsWebAddress(words, ownHosts)) continue;
    const key = r.kind === "personal_thank_you" ? `${r.kind}\n${r.charityId}\n${r.body}` : `${r.kind}\n${r.charityId}\n${r.sentAt}\n${words}`;
    const seen = byKey.get(key);
    if (seen) {
      seen.copies++;
      if (r.sentAt > seen.sentAt) seen.sentAt = r.sentAt;
      continue;
    }
    byKey.set(key, { ...r, addresses: webAddressesIn(words, 5, ownHosts), copies: 1 });
  }
  return [...byKey.values()].sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

export type FlaggedRead = { emails: FlaggedEmail[]; names: Map<string, string>; mayBeMore: boolean };

type Row = Record<string, unknown>;
type Page = { data: Row[] | null; error: unknown };

/** Every row a query gives, a page at a time, up to READ_CAP. `capped`: there may be more than were read. */
async function readAll(query: (from: number, to: number) => PromiseLike<Page>): Promise<{ rows: Row[]; capped: boolean }> {
  const rows: Row[] = [];
  while (rows.length < READ_CAP) {
    const { data, error } = await query(rows.length, rows.length + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) return { rows, capped: false };
  }
  return { rows, capped: true };
}

/** Throws when something can't be read: the page says so plainly. */
export async function loadFlaggedEmails(now = new Date(), ownHosts: readonly string[] = ownSiteHosts()): Promise<FlaggedRead> {
  const db = createAdminClient();
  const since = new Date(now.getTime() - FLAG_DAYS * DAY).toISOString();
  // Journey emails keep going out, so every saved one counts, however long ago it was saved. Narrowed like the
  // thank-yous: once by its words and once by its subject (one query each, so the pattern needs no quoting).
  const steps = (column: "body" | "subject") => (a: number, b: number) =>
    db
      .from("charity_journey_steps")
      .select("journey_id, position, charity_id, subject, body, updated_at")
      .filter(column, "imatch", MAYBE_ADDRESS)
      .order("updated_at", { ascending: false })
      .order("journey_id")
      .order("position")
      .range(a, b);
  const [appeals, thanks, personal, journeyBody, journeySubject] = await Promise.all([
    readAll((a, b) => db.from("charity_appeals").select("id, charity_id, subject, body, created_at").gte("created_at", since).order("created_at", { ascending: false }).order("id").range(a, b)),
    readAll((a, b) => db.from("charity_thank_yous").select("id, charity_id, body, sent_at").gte("sent_at", since).filter("body", "imatch", MAYBE_ADDRESS).order("sent_at", { ascending: false }).order("id").range(a, b)),
    readAll((a, b) => db.from("charity_donor_thanks").select("id, charity_id, body, sent_at").eq("kind", "thank_you").gte("sent_at", since).filter("body", "imatch", MAYBE_ADDRESS).order("sent_at", { ascending: false }).order("id").range(a, b)),
    readAll(steps("body")),
    readAll(steps("subject")),
  ]);
  const journeyRows = new Map<string, Row>();
  for (const j of [...journeyBody.rows, ...journeySubject.rows]) journeyRows.set(`${String(j.journey_id)}\n${String(j.position)}`, j);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const rows: SentWords[] = [
    ...appeals.rows.map((a) => ({ kind: "appeal" as const, charityId: text(a.charity_id), sentAt: text(a.created_at), subject: text(a.subject), body: text(a.body) })),
    ...thanks.rows.map((t) => ({ kind: "thank_you" as const, charityId: text(t.charity_id), sentAt: text(t.sent_at), subject: null, body: text(t.body) })),
    ...personal.rows.map((t) => ({ kind: "personal_thank_you" as const, charityId: text(t.charity_id), sentAt: text(t.sent_at), subject: null, body: text(t.body) })),
    ...[...journeyRows.values()].map((j) => ({ kind: "journey" as const, charityId: text(j.charity_id), sentAt: text(j.updated_at), subject: text(j.subject), body: text(j.body) })),
  ];
  const emails = flagged(rows, ownHosts);
  const ids = [...new Set(emails.map((e) => e.charityId))];
  const names = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("charities").select("id, name_en").in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const c of data ?? []) names.set(c.id as string, c.name_en as string);
  }
  const mayBeMore = [appeals, thanks, personal, journeyBody, journeySubject].some((r) => r.capped);
  return { emails, names, mayBeMore };
}
