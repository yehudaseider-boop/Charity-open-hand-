/**
 * Acting on the donors ticked on the Donors list (07/12/2026, mockup approved by Yehuda): who a thank-you or an email
 * would reach, who is left out and why, in plain words, and how many thank-yous can go within the hour's limit. Pure:
 * the server reads the facts (opt-outs, this week's messages, gifts made on Givezy) and passes them in. Sending checks
 * every donor again, so this only decides what the ask-first panel says.
 */
import { andList } from "./donor-view";
import { isErasedEmail } from "./dashboard";
import { shortName } from "./activity";
import { isolate } from "@/lib/text";

export type BulkKind = "thank" | "email";
export type LeftWhy = "erased" | "no_address" | "recorded_only" | "opted_out" | "no_news" | "this_week";

export type BulkDonor = { donor_id: string; display_name: string; email: string | null };

export type BulkFacts = {
  /** Donors with a paid gift made on Givezy itself (not only gifts the charity recorded). */
  gaveOnGivezy: ReadonlySet<string>;
  /** Addresses (lower case) that asked for no thank-yous: from this charity, or from every charity. */
  stoppedThanks: ReadonlySet<string>;
  /** Addresses (lower case) that asked for no news or appeals from this charity. */
  noNews: ReadonlySet<string>;
  /** Donors who already had a message from this charity this week. */
  thisWeek: ReadonlySet<string>;
};

/** Who gets it and who is left out, in the order chosen. The first reason that applies is the one given. */
export function screenChosen<T extends BulkDonor>(kind: BulkKind, donors: readonly T[], f: BulkFacts): { goes: T[]; left: { d: T; why: LeftWhy }[] } {
  const goes: T[] = [];
  const left: { d: T; why: LeftWhy }[] = [];
  for (const d of donors) {
    const email = (d.email ?? "").trim().toLowerCase();
    const why: LeftWhy | null = isErasedEmail(d.email)
      ? "erased"
      : !email
        ? "no_address"
        : !f.gaveOnGivezy.has(d.donor_id)
          ? "recorded_only"
          : kind === "thank" && f.stoppedThanks.has(email)
            ? "opted_out"
            : kind === "email" && f.noNews.has(email)
              ? "no_news"
              : f.thisWeek.has(d.donor_id)
                ? "this_week"
                : null;
    if (why) left.push({ d, why });
    else goes.push(d);
  }
  return { goes, left };
}

/** Why one donor is left out, short (the list in the ask-first panel). */
export function whyShort(why: LeftWhy, kind: BulkKind): string {
  switch (why) {
    case "erased": return "their details were erased at their request";
    case "no_address": return "no email address you can see";
    case "recorded_only": return "only gifts you recorded yourself, so Givezy can't email them";
    case "opted_out": return "asked not to get thank-you emails";
    case "no_news": return "asked for no news or appeals";
    case "this_week": return kind === "thank" ? "already had a message from you this week" : "messaged this week";
  }
}

/** A name for a sentence: short, and isolated so a right-to-left name doesn't reorder the words around it. */
export const bulkName = (d: BulkDonor) => isolate(shortName(isErasedEmail(d.email) ? "A donor" : d.display_name || "A donor"));

/** Names in a sentence: "Naledi M., Priya M. and 3 others". */
export function namesSentence(donors: readonly BulkDonor[], max = 5): string {
  const names = donors.slice(0, max).map(bulkName);
  const more = donors.length - names.length;
  return more > 0 ? `${names.join(", ")} and ${more === 1 ? "1 other" : `${more} others`}` : andList(names);
}

/**
 * The sentence for those left out, for the ask-first panel and the done panel: "David N. wasn't sent one: he already had
 * a message from you this week. You can thank them from Monday 14/12/2026."
 */
export function leftOutSentence(kind: BulkKind, left: readonly { d: BulkDonor; why: LeftWhy }[], nextMonday: string): string {
  if (!left.length) return "";
  const by = new Map<LeftWhy, BulkDonor[]>();
  for (const l of left) by.set(l.why, [...(by.get(l.why) ?? []), l.d]);
  const thing = kind === "thank" ? "a thank-you" : "the email";
  const out: string[] = [];
  for (const [why, ds] of by) {
    const who = namesSentence(ds);
    const isAre = ds.length === 1 ? "is" : "are";
    switch (why) {
      case "this_week":
        out.push(`${who} already had a message from you this week, so ${isAre} left out. Givezy sends each donor at most one message a week from your charity. ${kind === "thank" ? "You can thank" : "You can email"} them from Monday ${nextMonday}.`);
        break;
      case "opted_out":
        out.push(`${who} asked not to get thank-you emails, so ${ds.length === 1 ? "isn't" : "aren't"} sent ${thing}.`);
        break;
      case "no_news":
        out.push(`${who} asked not to get news or appeals from you, so ${ds.length === 1 ? "isn't" : "aren't"} sent ${thing}.`);
        break;
      case "recorded_only":
        out.push(`${who} ${ds.length === 1 ? "has" : "have"} only gifts you recorded yourself, so Givezy can't email them. Thank them directly.`);
        break;
      case "erased":
        out.push(`${who} asked for their details to be erased, so ${isAre} never emailed.`);
        break;
      case "no_address":
        out.push(`${who} ${ds.length === 1 ? "has" : "have"} no email address you can see, so ${isAre} left out.`);
        break;
    }
  }
  return out.join(" ");
}

/**
 * Thank-yous within the hour's limit (THANKS_PER_HOUR, kept by Yehuda 07/12/2026): the first `hourLeft` of those who
 * would get one go now, in the order chosen; the rest wait. Never fewer than none.
 */
export function thankPlan<T>(goes: readonly T[], hourLeft: number): { now: T[]; later: T[] } {
  const n = Math.max(0, Math.min(goes.length, Math.floor(hourLeft)));
  return { now: goes.slice(0, n), later: goes.slice(n) };
}

/** The Monday after the week of `weekStartDay` (yyyy-mm-dd, a Monday), as dd/mm/yyyy. */
export function nextMondayLabel(weekStartDay: string): string {
  const d = new Date(`${weekStartDay}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  const iso = d.toISOString().slice(0, 10);
  const [y, m, day] = iso.split("-");
  return `${day}/${m}/${y}`;
}
