"use server";

import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { recordAction } from "@/lib/charity/charity-actions";
import { loadCharityForManager } from "@/lib/charity/queries";
import { refusal } from "@/lib/charity/team";
import { checkThankYou, weekStart } from "@/lib/charity/thank-you";
import { optedOut, sendDonorThankYou } from "@/lib/charity/thank-you-send";
import { donorsWhoGaveOnGivezy, noNewsEmails } from "@/lib/charity/appeals";
import { messagedThisWeek } from "@/lib/charity/weekly-limit";
import { loadDonors, type DonorRow } from "@/lib/charity/dashboard-queries";
import { donorIdsInView } from "@/lib/charity/donor-view-store";
import { EMAIL_IDS_IN_ADDRESS, TAG_CAP, THANKS_PER_HOUR, chosenIds, viewQuery } from "@/lib/charity/donor-view";
import { bulkName, leftOutSentence, namesSentence, nextMondayLabel, screenChosen, thankPlan, whyShort, type BulkKind } from "@/lib/charity/donor-bulk";
import { checkTagName } from "@/lib/charity/donor-care-rules";
import { TooManyTags, tagDonors, tagNamed } from "@/lib/charity/donor-care";
import { isErasedEmail } from "@/lib/charity/dashboard";
import { forgetAttempts, rateLimitUsed, takeAttempt } from "@/lib/rate-limit";
import { ownSiteHosts } from "@/lib/request-origin";
import { safeNextPath } from "@/lib/safe-path";
import type { FormState } from "@/lib/form";

/**
 * Acting on the donors ticked on the Donors list (07/12/2026, mockup approved by Yehuda): check who a thank-you or an
 * email would reach (asked first on the page), thank them, or tag them. Each press works out again who it is for:
 * "Choose all in this view" from the view's filters, never ids from the browser alone, and ticked ids only if they are
 * this charity's own donors. Win-back adding goes through the win-back page, and email through Email donors, with all
 * their own checks.
 */

export type ChosenCheck =
  | { state: "idle" }
  | { state: "refused"; message: string }
  | {
      state: "checked";
      kind: BulkKind;
      chosen: number;
      /** Who gets it (names for the panel, the first few), and how many. */
      goes: string[];
      goesCount: number;
      /** Who is left out and why (the first few), and how many. */
      left: { name: string; why: string }[];
      leftCount: number;
      /** The plain sentence about those left out. */
      leftSentence: string;
      /** Thank: how many can go now within the hour's limit. */
      now?: number;
      /** Email: the audience for Email donors (chosen ids, or the view). */
      emailTo?: string;
    };

const SHOWN = 12;
/** Most donors one check or press screens (the list's own pages are 25; "all in this view" can be more). */
const SCREEN_CAP = 5_000;

/** The donors this press is for, in the list's order: worked out again here. Null with a message when it can't be. */
async function chosenRows(charityId: string, formData: FormData): Promise<{ rows: DonorRow[]; all: boolean; query: string } | { message: string }> {
  const all = formData.get("all") === "1";
  const query = String(formData.get("view") ?? "").slice(0, 2000);
  try {
    if (all) {
      const { ids, data, view } = await donorIdsInView(charityId, query);
      const pick = new Set(chosenIds({ all: true, ids: [] }, ids, new Set(data.rows.map((d) => d.donor_id.toLowerCase()))));
      return { rows: data.rows.filter((d) => pick.has(d.donor_id.toLowerCase())), all, query: viewQuery(view, { sort: false }) };
    }
    const list = await loadDonors(charityId);
    const pick = new Set(chosenIds({ all: false, ids: formData.getAll("donor") }, [], new Set(list.map((d) => d.donor_id.toLowerCase()))));
    return { rows: list.filter((d) => pick.has(d.donor_id.toLowerCase())), all, query };
  } catch (e) {
    console.error("[donors] chosen donors not read", e instanceof Error ? e.message : e);
    return { message: "We couldn't read your donor list just now. Nothing was sent or changed, and your choice is still ticked. Please try again in a moment." };
  }
}

/** The facts the ask-first panel and the send need, read side by side. */
async function factsFor(charityId: string, rows: DonorRow[]) {
  const emailed = rows.flatMap((d) => (d.email && !isErasedEmail(d.email) ? [{ donorId: d.donor_id, email: d.email }] : []));
  const emails = emailed.map((d) => d.email);
  const [gaveOnGivezy, stopped, noNews, thisWeek] = await Promise.all([
    donorsWhoGaveOnGivezy(charityId),
    optedOut(emails, charityId),
    noNewsEmails(charityId, emails),
    messagedThisWeek(charityId, emailed),
  ]);
  return { gaveOnGivezy, stoppedThanks: stopped, noNews, thisWeek };
}

const nextMonday = (now = new Date()) => nextMondayLabel(weekStart(now));
const thanksKey = (charityId: string) => [`charity:${charityId}`];

/** The checks every press starts with: signed in, manages the charity, may message donors, page live. */
async function ready(charityId: string): Promise<{ refused: string } | { refused: null; userId: string; charity: { name_en: string }; replyTo: string | null }> {
  const viewer = await requireViewer();
  // Throws unless the signed-in person (with their second step) manages this charity.
  const { charity, priv } = await loadCharityForManager(charityId);
  const refused = await refusal(charityId, "message");
  if (refused) return { refused };
  if (charity.status !== "approved") return { refused: "You can thank, tag or email donors once your page is live. Nothing was changed." };
  return { refused: null, userId: viewer.userId, charity, replyTo: priv?.contact_email ?? null };
}

/** Step 1 of Thank and Email: who it would reach and who is left out, and why. Sends nothing. */
export async function checkChosen(charityId: string, kind: BulkKind, _prev: ChosenCheck, formData: FormData): Promise<ChosenCheck> {
  const r = await ready(charityId);
  if (r.refused !== null) return { state: "refused", message: r.refused };
  const picked = await chosenRows(charityId, formData);
  if ("message" in picked) return { state: "refused", message: picked.message };
  const { rows, all, query } = picked;
  if (!rows.length) return { state: "refused", message: "None of the donors chosen are on your list any more. Nothing was sent. Choose again." };
  if (rows.length > SCREEN_CAP) return { state: "refused", message: `That's ${rows.length.toLocaleString("en-ZA").replace(/[,  ]/g, " ")} donors, more than we can check at once. Nothing was sent. Narrow the list with a filter first.` };
  // A search isn't carried into Email donors' address (a searched email address would travel in more links): with a
  // search on, "choose all" can't be emailed; tick donors instead, or take the search off.
  if (kind === "email" && all && /(^|&)q=/.test(query)) {
    return { state: "refused", message: "Take the search off to email everyone in this view, or tick the donors you want instead. Nothing was sent, and your choice is still ticked." };
  }
  // Email by hand-ticked ids goes in the page address, so only up to EMAIL_IDS_IN_ADDRESS; more go by the view.
  if (kind === "email" && !all && rows.length > EMAIL_IDS_IN_ADDRESS) {
    return { state: "refused", message: `Email donors takes up to ${EMAIL_IDS_IN_ADDRESS} donors ticked one by one. Nothing was sent, and your choice is still ticked. To email more, choose all in this view, or tag the ones you ticked and email the tag.` };
  }
  let facts;
  try {
    facts = await factsFor(charityId, rows);
  } catch (e) {
    console.error("[donors] chosen donors not checked", e instanceof Error ? e.message : e);
    return { state: "refused", message: "We couldn't check who would get it just now. Nothing was sent, and your choice is still ticked. Please try again in a moment." };
  }
  const { goes, left } = screenChosen(kind, rows, facts);
  const out: ChosenCheck = {
    state: "checked",
    kind,
    chosen: rows.length,
    goes: goes.slice(0, SHOWN).map(bulkName),
    goesCount: goes.length,
    left: left.slice(0, SHOWN).map((l) => ({ name: bulkName(l.d), why: whyShort(l.why, kind) })),
    leftCount: left.length,
    leftSentence: leftOutSentence(kind, left, nextMonday()),
  };
  if (kind === "thank") {
    let used = 0;
    try {
      used = await rateLimitUsed("donor-thank", thanksKey(charityId), 60);
    } catch {
      used = 0; // Sending checks the limit again for each thank-you.
    }
    out.now = thankPlan(goes, THANKS_PER_HOUR - used).now.length;
  } else {
    out.emailTo = all ? `view:${query}` : `chosen:${rows.map((d) => d.donor_id).join(",")}`;
  }
  return out;
}

/**
 * Thank: the same personal thank-you to each chosen donor who can get one, through sendDonorThankYou and all its checks
 * (opt-outs, one message a week, erased, gifts only recorded). At most THANKS_PER_HOUR an hour, as one at a time.
 * Asked first on the page: an email can't be called back, so there is no Undo.
 */
export async function thankChosen(charityId: string, back: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const r = await ready(charityId);
  if (r.refused !== null) return { ok: false, message: r.refused };
  const checked = checkThankYou(String(formData.get("body") ?? ""), ownSiteHosts());
  if (!checked.ok) return { ok: false, fieldErrors: { body: checked.message } };
  const picked = await chosenRows(charityId, formData);
  if ("message" in picked) return { ok: false, message: picked.message };
  const rows = picked.rows.slice(0, SCREEN_CAP);
  if (!rows.length) return { ok: false, message: "None of the donors chosen are on your list any more. Nothing was sent. Choose again." };
  const keys = thanksKey(charityId);
  let facts;
  let used;
  try {
    [facts, used] = await Promise.all([factsFor(charityId, rows), rateLimitUsed("donor-thank", keys, 60)]);
  } catch (e) {
    console.error("[donors] thank-you check failed", e instanceof Error ? e.message : e);
    return { ok: false, message: "We couldn't check who would get it just now. Nothing was sent, and your choice and your words are kept. Please try again in a moment." };
  }
  const { goes, left } = screenChosen("thank", rows, facts);
  const monday = nextMonday();
  if (!goes.length) return { ok: false, message: `Nobody chosen can get a thank-you from you now. Nothing was sent. ${leftOutSentence("thank", left, monday)}` };
  const plan = thankPlan(goes, THANKS_PER_HOUR - used);
  if (!plan.now.length) {
    return { ok: false, message: `You've sent ${THANKS_PER_HOUR} thank-yous in the last hour, the most for one hour. Nothing was sent, and your words are kept. Please try again later, or use Email donors for a larger group.` };
  }
  const sent: DonorRow[] = [];
  const refusedHere: string[] = [];
  let overHour = plan.later.length;
  for (let i = 0; i < plan.now.length; i++) {
    const d = plan.now[i];
    // Counted for each one before it goes, as one at a time: two presses together can't go over the hour's limit. Only
    // thank-yous that went, or may have gone, keep their place (review 07/12/2026): one over the limit or refused at sending is taken back.
    const attempt = await takeAttempt("donor-thank", keys, THANKS_PER_HOUR, 60);
    if (attempt.limited) {
      await forgetAttempts(attempt.ids);
      overHour += plan.now.length - i;
      break;
    }
    try {
      const res = await sendDonorThankYou({ charityId, charityName: r.charity.name_en, donorId: d.donor_id, body: checked.body, userId: r.userId, replyTo: r.replyTo });
      if (res.ok) sent.push(d);
      else if (res.mayHaveSent) {
        // It may have reached them, so it keeps its place in the hour's limit (review 07/12/2026).
        refusedHere.push(`We couldn't send to ${bulkName(d)} just now, and can't tell whether it went. They won't get it twice this week.`);
      } else {
        await forgetAttempts(attempt.ids);
        // The send's own refusal names the donor in full; the record and the panel use the short name only.
        refusedHere.push(`${bulkName(d)} wasn't sent one: a check just before sending stopped it (for example, they asked not to get thank-you emails, or had a message from you this week).`);
      }
    } catch (e) {
      // It may have gone, so it keeps its place in the hour's limit.
      console.error("[donors] one thank-you not sent", e instanceof Error ? e.message : e);
      refusedHere.push(`We couldn't send to ${bulkName(d)} just now, and can't tell whether it went. They won't get it twice this week.`);
    }
  }
  const leftWords = [
    leftOutSentence("thank", left, monday),
    overHour ? `${overHour === 1 ? "1 more donor" : `${overHour} more donors`} would get one, but ${THANKS_PER_HOUR} thank-yous an hour is the most: thank them after an hour, or use Email donors for a larger group.` : "",
    ...refusedHere,
  ].filter(Boolean).join(" ");
  if (!sent.length) return { ok: false, message: `No thank-yous were sent. ${leftWords}` };
  const later = left.length === 1 && left[0].why === "this_week" && !overHour ? left[0].d : null;
  const done = await recordAction(
    charityId,
    r.userId,
    "donors_thanked",
    {
      sent: sent.length,
      chosen: rows.length,
      sentNames: namesSentence(sent),
      leftOut: leftWords.slice(0, 1500),
      overHour,
      replyTo: r.replyTo,
      ...(later ? { laterId: later.donor_id, laterName: bulkName(later) } : {}),
    },
    null,
  );
  redirect(withDone(charityId, back, done));
}

/** Tag: one tag on every chosen donor (made if it doesn't exist). Undo takes it off those this press tagged, for 30 minutes. */
export async function tagChosen(charityId: string, back: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const r = await ready(charityId);
  if (r.refused !== null) return { ok: false, message: r.refused };
  const name = checkTagName(formData.get("name"));
  if (!name.ok) return { ok: false, fieldErrors: { name: name.error } };
  const picked = await chosenRows(charityId, formData);
  if ("message" in picked) return { ok: false, message: picked.message };
  const rows = picked.rows;
  if (!rows.length) return { ok: false, message: "None of the donors chosen are on your list any more. Nothing was tagged. Choose again." };
  if (rows.length > TAG_CAP) return { ok: false, message: `You can tag up to ${TAG_CAP.toLocaleString("en-ZA").replace(/[,  ]/g, " ")} donors at a time. Nothing was tagged. Narrow the list with a filter first.` };
  let tag;
  let added: string[];
  try {
    tag = await tagNamed(charityId, name.value);
    added = await tagDonors(charityId, rows.map((d) => d.donor_id), tag.id);
  } catch (e) {
    if (e instanceof TooManyTags) return { ok: false, fieldErrors: { name: "You have 100 tags already. Use one of them, or remove one you no longer need under Settings below." } };
    console.error("[donors] tagging failed", e instanceof Error ? e.message : e);
    return { ok: false, message: "We couldn't tag them just now. Anyone tagged before it stopped keeps the tag, and nobody is tagged twice, so you can safely try again." };
  }
  const addedSet = new Set(added);
  const newly = rows.filter((d) => addedSet.has(d.donor_id));
  const done = await recordAction(
    charityId,
    r.userId,
    "donors_tagged",
    { tag: tag.name, tagId: tag.id, added: newly.length, had: rows.length - newly.length, names: newly.length ? namesSentence(newly) : null },
    newly.length ? { type: "untag", tagId: tag.id, donorIds: newly.map((d) => d.donor_id) } : null,
  );
  redirect(withDone(charityId, back, done));
}

function withDone(charityId: string, back: string, done: string): string {
  const fallback = `/charity-admin/${charityId}/donors`;
  const safe = safeNextPath(back, fallback);
  const page = safe.startsWith(fallback) ? safe : fallback;
  return `${page}${page.includes("?") ? "&" : "?"}done=${done}`;
}
