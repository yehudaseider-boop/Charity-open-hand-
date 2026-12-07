import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { logAudit } from "@/lib/audit";
import { getEmailTransport, isTemporaryRefusal } from "@/lib/email";
import { oneClickStopUrl } from "@/lib/email/headers";
import { JOB_SEND_TIMEOUT_MS, mayHaveSent } from "@/lib/email/retry-plan";
import { createAdminClient } from "@/lib/supabase/admin";
import { WHEN_GAVE_LABELS, oneDonorLabel, showsInApp, appealEmail, audienceValue, greetingName, keepingAudienceLabel, type Audience } from "./appeals-rules";
import { keepingListRows, keepingWindow } from "./keeping-donors";
import { loadKeepingDonors } from "./keeping-donors-queries";
import { isErasedEmail, thisMonth, thisTaxYear } from "./dashboard";
import { loadDonors, loadMonthlyDonations, loadMonthlyGifts, type DonorRow } from "./dashboard-queries";
import { lapsedDaysFor, listSegments, listTags, tagsByDonor } from "./donor-care";
import { viewFromSegment, viewWords } from "./donor-view";
import { donorIdsInView, loadViewData, rowsInView } from "./donor-view-store";
import { donorGroup, donorGroupsFor, monthlyByDonor } from "./insights";
import { writeInAppMessages } from "./donor-messages";
import { EMAIL_HASH_VERSION, emailHash, emailHashesToMatch, keyedFromStored, storedEmailHash } from "@/lib/email-fingerprint";
import { messagedThisWeek } from "./weekly-limit";
import { inboxKey, onePerAddress } from "./one-per-address";
import { nothingLeft } from "@/lib/donations/what-is-left";

/**
 * Emails from a charity to its donors. Every call here comes after loadCharityForManager and the owner
 * check; the tables are server-only, so this uses the service role and always filters by the charity.
 */

const db = () => createAdminClient();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export type AudiencePick = {
  /** Who it would go to: donors with a usable address who haven't said no. */
  donors: DonorRow[];
  /** Donors in the audience who asked not to get news and appeals (from this charity, or thank-yous from any). */
  stopped: number;
  /** Donors left out because they already had a message from this charity this week (one a week, 09/11/2026). */
  thisWeek: number;
  /**
   * Donors whose only gifts are ones the charity recorded (EFT, cash, an import): they never saw the "no news"
   * box at checkout, and the import confirmation covers receipts only, so they are left out until Yosef
   * confirms otherwise (21/10/2026).
   */
  recordedOnly: number;
  label: string;
};

/** Everyone the chosen audience means, less those who said no. Null when the choice is no longer there. */
export async function pickAudience(charityId: string, audience: Audience, now = new Date()): Promise<AudiencePick | null> {
  // Only donors with an address the owner can see (never erased).
  const listed = await loadDonors(charityId);
  const all = listed.filter((d): d is DonorRow & { email: string } => Boolean(d.email) && !isErasedEmail(d.email));
  let donors: (DonorRow & { email: string })[];
  let label: string;
  switch (audience.kind) {
    case "all":
      donors = all;
      label = "All your donors";
      break;
    case "group": {
      const lapsedDays = await lapsedDaysFor(charityId);
      donors = all.filter((d) => donorGroup(d, now, lapsedDays) === audience.group);
      label = donorGroupsFor(lapsedDays).find((g) => g.key === audience.group)?.label ?? "A group of donors";
      break;
    }
    case "tag": {
      const [tags, byDonor] = await Promise.all([listTags(charityId), tagsByDonor(charityId)]);
      const tag = tags.find((t) => t.id === audience.tagId);
      if (!tag) return null;
      donors = all.filter((d) => (byDonor.get(d.donor_id) ?? []).includes(tag.id));
      label = `Tagged "${tag.name}"`;
      break;
    }
    case "segment": {
      const segment = (await listSegments(charityId)).find((s) => s.id === audience.segmentId);
      if (!segment) return null;
      // A saved list may hold the Donors list's quick filters too (07/12/2026): worked out the same way as the list.
      const f = segment.filters;
      const view = viewFromSegment(f);
      const data = await loadViewData(charityId, { missing: view.s18a === "details_missing" }, now);
      // A list kept "this tax year" before the tax-year totals were there can't be worked out yet: nobody, not everyone.
      if (view.over?.period === "tax_year" && !data.taxYear) return null;
      const ids = new Set(rowsInView(view, data, now).map((d) => d.donor_id));
      donors = all.filter((d) => ids.has(d.donor_id));
      label = `Your list "${segment.name}"`;
      break;
    }
    case "chosen": {
      // Ticked on the Donors list: only this charity's own donors, read as the person asking (07/12/2026).
      const ids = new Set(audience.donorIds);
      donors = all.filter((d) => ids.has(d.donor_id.toLowerCase()));
      label = `${donors.length === 1 ? "1 donor" : `${donors.length} donors`} you chose on your Donors list`;
      break;
    }
    case "view": {
      // "Choose all in this view": the view worked out again now, never ids from the browser (07/12/2026).
      const { ids, data, view } = await donorIdsInView(charityId, audience.query, now);
      const inList = new Set(ids);
      donors = all.filter((d) => inList.has(d.donor_id));
      const words = viewWords(view, { tagName: data.tags.find((t) => t.id === view.tag)?.name, groupLabel: donorGroupsFor(data.lapsedDays).find((g) => g.key === view.group)?.label });
      label = words ? `Donors who ${words}` : "Everyone on your Donors list";
      break;
    }
    case "campaign": {
      const { data: campaign, error } = await db().from("campaigns").select("id, title").eq("id", audience.campaignId).eq("charity_id", charityId).maybeSingle();
      if (error) throw error;
      if (!campaign) return null;
      const gave = new Set<string>();
      for (let from = 0; ; from += 1000) {
        const { data, error: e } = await db().from("donations").select("donor_id, amount_cents, refunded_cents").eq("charity_id", charityId).eq("campaign_id", campaign.id).eq("status", "paid").order("id").range(from, from + 999);
        if (e) throw e;
        // A gift refunded in full in part refunds is a refund, not a gift (21/11/2026).
        for (const r of data ?? []) if (!nothingLeft(r)) gave.add(r.donor_id as string);
        if (!data || data.length < 1000) break;
      }
      donors = all.filter((d) => gave.has(d.donor_id));
      label = `Gave to "${campaign.title}"`;
      break;
    }
    case "keeping": {
      // The same list as the Keeping donors page shows, worked out again now (someone may have given since).
      const rows = await loadKeepingDonors(charityId, keepingWindow(audience.year, now));
      const listed = new Set(keepingListRows(rows, audience.list).flatMap((r) => (r.donor_id ? [r.donor_id] : [])));
      donors = all.filter((d) => listed.has(d.donor_id));
      label = keepingAudienceLabel(audience.list, audience.year);
      break;
    }
    case "gave": {
      // A paid gift since the first moment of this month, or of this tax year (Johannesburg time).
      const from = Date.parse(audience.period === "this_month" ? thisMonth(now).from : thisTaxYear(now).from);
      donors = all.filter((d) => Date.parse(d.last_paid_at) >= from);
      label = WHEN_GAVE_LABELS[`gave:${audience.period}`];
      break;
    }
    case "monthly": {
      // A monthly donation running now (not paused, ended or being set up), as the Donors page shows it.
      const [gifts, monthly] = await Promise.all([loadMonthlyGifts(charityId), loadMonthlyDonations(charityId)]);
      const running = monthlyByDonor(gifts, monthly);
      donors = all.filter((d) => running.get(d.donor_id) === "active");
      label = WHEN_GAVE_LABELS.monthly;
      break;
    }
    case "s18a":
      donors = all.filter((d) => d.wants_18a);
      label = WHEN_GAVE_LABELS["s18a:asked"];
      break;
    case "donor": {
      // One donor (24/11/2026): found only in this charity's own list, read as the person asking, so another
      // charity's donor id finds nobody. Someone erased at their request is never emailed. Every check below (said
      // no, one a week, one per inbox, gifts the charity only recorded) applies as for any group.
      const one = listed.find((d) => d.donor_id === audience.donorId);
      if (!one || isErasedEmail(one.email)) return null;
      donors = all.filter((d) => d.donor_id === one.donor_id);
      label = oneDonorLabel(one.display_name);
      break;
    }
  }
  const gaveOnGivezy = await donorsWhoGaveOnGivezy(charityId);
  const reachable = donors.filter((d) => gaveOnGivezy.has(d.donor_id));
  const stopped = await noNewsEmails(charityId, reachable.map((d) => d.email));
  const allowed = reachable.filter((d) => !stopped.has(d.email.trim().toLowerCase()));
  const recent = await messagedThisWeek(charityId, allowed.map((d) => ({ donorId: d.donor_id, email: d.email })), now);
  // One email per inbox: someone who is two donors (themselves and their company) gets it once.
  const kept = onePerAddress(allowed.filter((d) => !recent.has(d.donor_id)), (d) => d.email);
  return { donors: kept, stopped: reachable.length - allowed.length, thisWeek: allowed.length - kept.length, recordedOnly: donors.length - reachable.length, label };
}

/** Donors with at least one paid gift made on Givezy itself (not recorded by the charity), with something left after part refunds. */
export async function donorsWhoGaveOnGivezy(charityId: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("donations").select("donor_id, amount_cents, refunded_cents").eq("charity_id", charityId).eq("status", "paid").neq("gateway", "recorded").order("id").range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) if (!nothingLeft(r)) out.add(r.donor_id as string);
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Which of these addresses said no: to this charity's news and appeals, or to thank-yous from any charity. */
export async function noNewsEmails(charityId: string, emails: string[]): Promise<Set<string>> {
  const list = emails.filter((e) => e && e.trim());
  const byHash = new Map(list.map((e) => [emailHash(e), e.trim().toLowerCase()]));
  const out = new Set<string>();
  // 100 addresses a read: each is looked up keyed and, until every row is converted, by its plain hash (24/11/2026).
  for (let i = 0; i < list.length; i += 100) {
    const chunk = emailHashesToMatch(list.slice(i, i + 100));
    const [mine, any] = await Promise.all([
      db().from("charity_email_opt_outs").select("email_hash, email_hash_v").eq("charity_id", charityId).in("email_hash", chunk),
      db().from("thank_you_opt_outs").select("email_hash, email_hash_v").in("email_hash", chunk),
    ]);
    if (mine.error) throw mine.error;
    if (any.error) throw any.error;
    for (const r of [...(mine.data ?? []), ...(any.data ?? [])]) {
      const e = byHash.get(keyedFromStored(r.email_hash as string, r.email_hash_v));
      if (e) out.add(e);
    }
  }
  return out;
}

/** Save the email and list its recipients ('waiting'). Nothing is sent yet. */
/**
 * The same email (subject and words) to the same people (the audience chosen) this charity created in the last few
 * minutes, if any. Pressing Send again after a dropped connection must not email everyone a second time: the page
 * points to "Send the rest" instead. The same words to a different group is a new email (review 30/11/2026: it was
 * refused as "already sent"); the one-message-a-week rule still keeps any donor in both groups from getting it twice.
 */
export async function recentSameAppeal(charityId: string, subject: string, body: string, audience: string, minutes = 15): Promise<string | null> {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const { data, error } = await db()
    .from("charity_appeals")
    .select("id")
    .eq("charity_id", charityId)
    .eq("subject", subject)
    .eq("body", body)
    .eq("audience->>value", audience)
    .gte("created_at", since)
    .limit(1);
  if (error) throw error;
  return (data?.[0]?.id as string | undefined) ?? null;
}

export async function createAppeal(args: { charityId: string; userId: string; subject: string; body: string; audience: Audience; pick: AudiencePick; inApp?: boolean }): Promise<string> {
  const { data, error } = await db()
    .from("charity_appeals")
    .insert({
      charity_id: args.charityId,
      subject: args.subject,
      body: args.body,
      // `inApp`: a thank-you prepared with Givy also shows in the app (24/11/2026). Kept here, so no new column is needed.
      audience: { value: audienceValue(args.audience), ...(args.inApp ? { inApp: true } : {}) },
      audience_label: args.pick.label.slice(0, 200),
      created_by: args.userId,
    })
    .select("id")
    .single();
  if (error) throw error;
  const rows = args.pick.donors.map((d) => ({ appeal_id: data.id, charity_id: args.charityId, donor_id: d.donor_id }));
  for (let i = 0; i < rows.length; i += 500) {
    const ins = await db().from("charity_appeal_recipients").insert(rows.slice(i, i + 500));
    if (ins.error) {
      await db().from("charity_appeals").delete().eq("id", data.id);
      throw ins.error;
    }
  }
  await logAudit({ actorUserId: args.userId, action: "charity.appeal_created", entityType: "charity", entityId: args.charityId, details: { appealId: data.id, recipients: rows.length } });
  return data.id as string;
}

export type SendProgress = { sent: number; failed: number; skipped: number; waiting: number };

/** One run's result: the email's progress, what this run sent, and whether the email service said "not now". */
export type AppealRun = SendProgress & { sentThisRun: number; refused?: true };

type Recipient = { donor_type: string; display_name: string; email: string | null };

/**
 * The address and name of everyone still waiting for this email, for the daily job (no signed-in person, so the
 * server's own client). Each donor's details are those typed with their latest paid gift, as on the dashboard's donor
 * list; an erased donor has no address and is skipped by the sender.
 */
async function recipientsForJob(charityId: string, appealId: string): Promise<Map<string, Recipient>> {
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("charity_appeal_recipients").select("donor_id").eq("appeal_id", appealId).eq("status", "waiting").order("donor_id").range(from, from + 999);
    if (error) throw error;
    ids.push(...(data ?? []).map((r) => r.donor_id as string));
    if (!data || data.length < 1000) break;
  }
  const out = new Map<string, Recipient>();
  for (let i = 0; i < ids.length; i += 200) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db()
        .from("donations")
        .select("donor_id, amount_cents, refunded_cents, donation_checkout_details(donor_type, first_name, last_name, organisation_name, email, erased_at)")
        .eq("charity_id", charityId)
        .eq("status", "paid")
        .in("donor_id", ids.slice(i, i + 200))
        .order("paid_at", { ascending: false })
        .order("id")
        .range(from, from + 999);
      if (error) throw error;
      for (const g of data ?? []) {
        const id = g.donor_id as string;
        // A gift refunded in full in part refunds is a refund, not a gift: a donor with only those has no address here and is skipped.
        if (out.has(id) || nothingLeft(g)) continue;
        const raw = g.donation_checkout_details as unknown;
        const d = (Array.isArray(raw) ? raw[0] : raw) as { donor_type: string | null; first_name: string | null; last_name: string | null; organisation_name: string | null; email: string | null; erased_at: string | null } | null;
        if (!d) continue;
        const type = d.donor_type ?? "individual";
        out.set(id, {
          donor_type: type,
          display_name: type === "individual" ? `${d.first_name ?? ""} ${d.last_name ?? ""}`.trim() : (d.organisation_name ?? ""),
          email: d.erased_at ? null : d.email,
        });
      }
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

/** Audiences defined by "has not given since": the Keeping donors lists and the lapsed group. */
export function staysOnList(value: unknown): boolean {
  return typeof value === "string" && (value.startsWith("keeping:") || value === "group:lapsed");
}

/**
 * Marks as skipped everyone still waiting for this email who has given (a paid gift with something left) since the
 * email was made. Read with the server's own client so it works for the daily job too.
 */
async function skipWhoGaveSince(charityId: string, appealId: string, since: string): Promise<void> {
  const waiting: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("charity_appeal_recipients").select("donor_id").eq("appeal_id", appealId).eq("status", "waiting").order("donor_id").range(from, from + 999);
    if (error) throw error;
    waiting.push(...(data ?? []).map((r) => r.donor_id as string));
    if (!data || data.length < 1000) break;
  }
  const gave = new Set<string>();
  for (let i = 0; i < waiting.length; i += 200) {
    const chunk = waiting.slice(i, i + 200);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db().from("donations").select("donor_id, amount_cents, refunded_cents").eq("charity_id", charityId).eq("status", "paid").gte("paid_at", since).in("donor_id", chunk).order("id").range(from, from + 999);
      if (error) throw error;
      for (const r of data ?? []) if (!nothingLeft(r)) gave.add(r.donor_id as string);
      if (!data || data.length < 1000) break;
    }
  }
  const out = [...gave];
  for (let i = 0; i < out.length; i += 200) {
    const { error } = await db().from("charity_appeal_recipients").update({ status: "skipped" }).eq("appeal_id", appealId).eq("status", "waiting").in("donor_id", out.slice(i, i + 200));
    if (error) throw error;
  }
}

/**
 * Send what is still waiting, until the time runs out (a web request can't run for ever). Each donor is
 * claimed in the database first, so pressing again, or two people pressing, never emails anyone twice.
 * Each email is looked up fresh: someone who said no in the meantime, or had another message from the charity this
 * week, is skipped. Also what the daily job calls to carry an unfinished email on by itself (`userId` null, `auto`
 * true; see ./carry-on-sends). The time is checked before each donor, so a run ends close to its budget.
 */
export async function sendAppeal(args: { charityId: string; appealId: string; charityName: string; replyTo: string | null; userId: string | null; budgetMs?: number; auto?: boolean }): Promise<AppealRun | null> {
  const started = Date.now();
  const budget = args.budgetMs ?? 40_000;
  const { data: appeal, error } = await db().from("charity_appeals").select("id, subject, body, audience, created_at").eq("id", args.appealId).eq("charity_id", args.charityId).maybeSingle();
  if (error) throw error;
  if (!appeal) return null;
  // "Gave last year, not since" and "Lapsed" lists: a donor who has given since the list was made is no longer on it
  // and must not be told "you haven't given since". Checked again at the start of every run (review 23/11/2026).
  if (staysOnList((appeal.audience as { value?: unknown } | null)?.value)) await skipWhoGaveSince(args.charityId, appeal.id as string, appeal.created_at as string);
  const inApp = showsInApp(appeal.audience);
  // Before claiming anyone: a sending set-up problem must not use up a donor's place.
  const transport = getEmailTransport();
  const site = (process.env.SITE_URL ?? "").replace(/\/+$/, "");
  // Everyone's address and name, read before anyone is claimed (review 21/11/2026): the daily job has no signed-in
  // person, so the dashboard's donor list refused it after 25 donors were already claimed, and they were left as
  // "may have gone" and never emailed. The job reads with the server's own client; a person's press reads as them.
  const donorsById: Map<string, Recipient> = args.auto
    ? await recipientsForJob(args.charityId, appeal.id as string)
    : new Map((await loadDonors(args.charityId)).map((d) => [d.donor_id, d]));
  // Addresses this run has emailed (or tried to): a second donor with the same address is skipped, never emailed twice.
  const inbox = new Set<string>();
  // The email service said "not now", or the time ran out: stop, and leave everyone not yet sent waiting for
  // "Send the rest" (or the daily job).
  let paused = false;
  let refused = false;
  let sentThisRun = 0;
  const late = () => Date.now() - started >= budget;
  while (!paused && !late()) {
    const { data: claimed, error: claimError } = await db().rpc("claim_appeal_recipients", { p_appeal_id: appeal.id, p_limit: 25 });
    if (claimError) throw claimError;
    const ids = ((claimed ?? []) as { donor_id: string }[]).map((r) => r.donor_id);
    if (!ids.length) break;
    // This batch's donors whose email went, for the in-app copy below.
    const sentNow: string[] = [];
    const stopped = await noNewsEmails(args.charityId, ids.map((id) => donorsById.get(id)?.email ?? "").filter(Boolean));
    // Checked again as each one goes ("Send the rest" can be days later): a donor who had another message from the
    // charity this week (a thank-you, a reminder, another email) is left out of this one. This email's own claims don't count.
    const recent = await messagedThisWeek(
      args.charityId,
      ids.flatMap((id) => {
        const e = donorsById.get(id)?.email;
        return e ? [{ donorId: id, email: e }] : [];
      }),
      new Date(),
      { appealId: appeal.id as string },
    );
    for (const id of ids) {
      const d = donorsById.get(id);
      const mark = (status: "sent" | "failed" | "skipped" | "waiting") =>
        db().from("charity_appeal_recipients").update({ status, ...(status === "sent" ? { sent_at: new Date().toISOString() } : {}) }).eq("appeal_id", appeal.id).eq("donor_id", id);
      if (!paused && late()) paused = true;
      if (paused) {
        // Claimed in this batch but not tried: back in the queue.
        await mark("waiting");
        continue;
      }
      if (!d?.email || isErasedEmail(d.email) || stopped.has(d.email.trim().toLowerCase()) || recent.has(id) || inbox.has(inboxKey(d.email))) {
        await mark("skipped");
        continue;
      }
      inbox.add(inboxKey(d.email));
      const token = randomBytes(32).toString("base64url");
      const saved = await db().from("charity_email_stop_tokens").insert({ token_hash: sha(token), charity_id: args.charityId, ...storedEmailHash(d.email) });
      if (saved.error) {
        await mark("failed");
        continue;
      }
      try {
        const outcome = await transport.send({
          ...appealEmail(d.email.trim(), { charityName: args.charityName, firstName: greetingName(d), subject: appeal.subject as string, body: appeal.body as string, stopUrl: `${site}/news/stop?t=${token}`, oneClickUrl: oneClickStopUrl(site, "news", token), replyTo: args.replyTo }),
          // From the daily job, each email has a time limit, so a slow email service can't hold up the rest of the job.
          // One cut off may have gone: it is handled below as any dropped connection (never sent again).
          ...(args.auto ? { signal: AbortSignal.timeout(JOB_SEND_TIMEOUT_MS) } : {}),
        });
        // "skipped" (email not switched on here, or an address off the allowed list) is not a send.
        await mark(outcome === "sent" ? "sent" : "skipped");
        if (outcome === "sent") {
          sentThisRun++;
          sentNow.push(id);
        }
      } catch (e) {
        console.error("[appeal] not sent", e instanceof Error ? e.message : e);
        if (isTemporaryRefusal(e)) {
          // Nothing went: this donor waits for "Send the rest", and so does everyone after them.
          inbox.delete(inboxKey(d.email));
          await mark("waiting");
          paused = true;
          refused = true;
          continue;
        }
        // Cut off or a dropped connection: it may have gone, so the row stays "sending" (counted as not sent, still this
        // donor's message for the week, never sent again). Only a refusal is marked failed.
        if (!mayHaveSent(e)) await mark("failed");
      }
    }
    // A thank-you prepared with Givy (24/11/2026) also shows in the Givezy app, for each donor whose email went and who
    // has an app account linked to that donor record. Only after the email went, so the same opt-outs, weekly and
    // monthly limits and one-per-inbox rule cover both. Never stops the send: the emails have already gone.
    if (inApp && sentNow.length) {
      await writeInAppMessages({ charityId: args.charityId, appealId: appeal.id as string, subject: appeal.subject as string, body: appeal.body as string, donorIds: sentNow });
    }
  }
  const progress = await appealProgress(appeal.id as string);
  await logAudit({
    actorUserId: args.userId,
    action: "charity.appeal_sent",
    entityType: "charity",
    entityId: args.charityId,
    details: { appealId: appeal.id, ...progress, sentThisRun, ...(refused ? { refused: true } : {}), ...(args.auto ? { auto: true } : {}) },
  });
  return { ...progress, sentThisRun, ...(refused ? { refused: true as const } : {}) };
}

export async function appealProgress(appealId: string): Promise<SendProgress> {
  const p: SendProgress = { sent: 0, failed: 0, skipped: 0, waiting: 0 };
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("charity_appeal_recipients").select("status").eq("appeal_id", appealId).order("donor_id").range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      if (r.status === "sent") p.sent++;
      else if (r.status === "failed") p.failed++;
      else if (r.status === "skipped") p.skipped++;
      // 'sending' left behind by a stopped page: it may have gone, so it is never sent again. Counted as failed.
      else if (r.status === "sending") p.failed++;
      else p.waiting++;
    }
    if (!data || data.length < 1000) break;
  }
  return p;
}

/** created_by: who pressed Send (null once their sign-in was removed), for whether the rest carry on by themselves. */
export type AppealRow = { id: string; subject: string; audience_label: string; created_at: string; created_by: string | null; progress: SendProgress };

/** The charity's emails, newest first, with how far each got. */
export async function listAppeals(charityId: string, limit = 20): Promise<AppealRow[]> {
  const { data, error } = await db().from("charity_appeals").select("id, subject, audience_label, created_at, created_by").eq("charity_id", charityId).order("created_at", { ascending: false }).limit(limit);
  if (error) throw error;
  return Promise.all((data ?? []).map(async (a) => ({ ...(a as Omit<AppealRow, "progress">), progress: await appealProgress(a.id as string) })));
}

/** How many emails this charity sent (or started sending) in the last 30 days: shown so the 4-a-month limit isn't a surprise. */
export async function appealsThisMonth(charityId: string, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { count, error } = await db().from("charity_appeals").select("id", { count: "exact", head: true }).eq("charity_id", charityId).gte("created_at", since);
  if (error) throw error;
  return count ?? 0;
}

/** "No news or appeals from this charity", from the checkout box. Kept as a hash of the address. */
export async function optOutAtCheckout(charityId: string, email: string): Promise<void> {
  const { error } = await db().from("charity_email_opt_outs").upsert({ charity_id: charityId, ...storedEmailHash(email), source: "checkout" }, { onConflict: "charity_id,email_hash", ignoreDuplicates: true });
  if (error) throw error;
}

/** The stop link in an email. The charity's name when the link was ours (the opt-out is then saved). */
/** Has this stop link's email already stopped this charity's emails? Read only, for the stop page's "Done" (22/11/2026). */
export async function appealsStopped(token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const { data, error: readError } = await db().from("charity_email_stop_tokens").select("charity_id, email_hash, email_hash_v").eq("token_hash", sha(token)).maybeSingle();
  if (readError) throw readError;
  if (!data) return false;
  // The link's address as stored then, and keyed: until converted, the saved opt-out may be either.
  const values = [...new Set([data.email_hash as string, keyedFromStored(data.email_hash as string, data.email_hash_v)])];
  const { data: out, error } = await db().from("charity_email_opt_outs").select("email_hash, email_hash_v").eq("charity_id", data.charity_id).in("email_hash", values).limit(1);
  if (error) throw error;
  return Boolean(out?.length);
}

export async function stopAppeals(token: string): Promise<{ charityName: string } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  // A failed read throws (review 24/11/2026): the page and a mail app's one-click stop then get "something went
  // wrong, try again" (a 503), never a silent "that link didn't work", which would lose the stop.
  const { data, error: readError } = await db().from("charity_email_stop_tokens").select("charity_id, email_hash, email_hash_v, charities(name_en)").eq("token_hash", sha(token)).maybeSingle();
  if (readError) throw readError;
  if (!data) return null;
  // Not ignoreDuplicates: an earlier "no news" tick at checkout becomes a stop link, which also stops thank-yous
  // (16/11/2026), as the stop page promises. Saved keyed, even from a link sent before 24/11/2026 (its plain hash is
  // keyed here, as the converter would). An earlier tick still at its plain hash is merged in by the converter.
  const keyed = keyedFromStored(data.email_hash as string, data.email_hash_v);
  const { error } = await db().from("charity_email_opt_outs").upsert({ charity_id: data.charity_id, email_hash: keyed, email_hash_v: EMAIL_HASH_VERSION, source: "stop_link" }, { onConflict: "charity_id,email_hash" });
  if (error) throw error;
  const c = data.charities as unknown as { name_en: string } | null;
  return { charityName: c?.name_en ?? "this charity" };
}
