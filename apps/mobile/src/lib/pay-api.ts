/**
 * The app's calls to our own server to give a once-off gift. No card details pass through the
 * app: the server returns the payment provider's own page, which the donor pays on.
 * No imports on purpose: the website's tests run this file too.
 */

import type { CardChargeRates } from "@shared/fees";
import { CODE_CHECK_BUSY, CODE_CHECK_DOWN } from "@shared/sign-in-code";
import { helpLine } from "./help";

export type Pricing = { amountCents: number; contributionCents: number; cardChargeCents?: number; totalCents: number };
export type CheckoutReply =
  | { ok: true; redirectUrl: string; charged?: undefined; reference: string; token: string }
  /** Paid with the saved card: no payment page. Ask for the outcome (the charge is only a first indication). */
  | { ok: true; charged: true; redirectUrl?: undefined; reference: string; token: string }
  /** `attemptMismatch`: this attempt id was already used with other details, so the app keeps the id (see give screen). */
  | { ok: false; message: string; fieldErrors?: Record<string, string>; quote?: Pricing; savedCardDeclined?: boolean; offerPaymentPage?: boolean; stillChecking?: boolean; attemptMismatch?: boolean;
      /** The campaign ended while the donor was on the give screen: the gift can still go to the charity. */
      campaignEnded?: boolean };

/** The card kept for next time: what is safe to show ("Visa ending 4242"), never the card itself. */
export type SavedCard = { brand: string | null; last4: string | null; expires: string | null };

export type DonorDetails = {
  donor_type: "individual";
  email: string;
  first_name: string;
  last_name: string;
  phone?: string;
  wants_18a?: boolean;
  /** "Add my details after paying": the gift goes ahead, and the SA ID number, income tax number and address are added from the account. */
  s18a_when?: "now" | "later";
  id_number?: string;
  tax_reference?: string;
  address_line1?: string;
  suburb?: string;
  city?: string;
  postal_code?: string;
  message?: string;
  /** Given in honour of, or in memory of, someone: the charity sees it, it is not on the s18A receipt. */
  dedication_kind?: "honour" | "memory";
  dedication_name?: string;
  /** The donor's own label for the gift, if any (private to them). */
  giving_label?: string;
  is_anonymous?: boolean;
  /** "No news or appeals from this charity". */
  no_news?: boolean;
  monthly?: boolean;
  monthly_authorised?: boolean;
  age_confirmed: boolean;
  popia_consent: boolean;
};

type Post = (url: string, body: unknown, token?: string | null) => Promise<{ status: number; json: unknown }>;

const NETWORK = "We couldn't reach Givezy. Please check your connection and try again.";
/**
 * Our server (or the host in front of it) answered, but not with a usable reply: an outage page, "too busy", a time-out
 * (24/11/2026). The phone's connection is fine, so "check your connection" would send the donor looking in the wrong place.
 */
export const SERVER_BUSY = "Givezy isn't answering properly just now. Please try again in a few minutes.";

/** What to say when there was no usable reply: the phone's connection, or our side, by whether an answer came at all. */
export const noReplyMessage = (status: number | null): string => (status !== null && (status === 429 || status >= 500) ? SERVER_BUSY : NETWORK);

/**
 * A new-card gift that got no usable reply from our server (24/11/2026). Nothing was charged: the card only goes in on
 * the payment provider's own page, which never opened. When our server answered but was busy or down, say so (its
 * words) rather than "check your connection".
 */
export function newCardNoReplyMessage(message: string | undefined): string {
  if (!message || message === NETWORK) return "We couldn't reach Givezy, so nothing was charged. Your details are still here. Check your connection and hold to give again.";
  return `${message} Nothing was charged, and your details are still here.`;
}

async function call<T extends { ok: boolean; message?: string }>(post: Post, url: string, body: unknown, token?: string | null): Promise<T> {
  let status: number | null = null;
  try {
    const reply = await post(url, body, token);
    status = reply.status;
    const { json } = reply;
    if (json && typeof json === "object" && typeof (json as { ok?: unknown }).ok === "boolean") return json as T;
  } catch {
    // fall through
  }
  // `noReply`: the request may or may not have reached our server.
  return { ok: false, message: noReplyMessage(status), noReply: true } as unknown as T;
}

/** Our server's address. The sign-in token travels with some calls, so never over plain http. */
const api = (site: string, path: string) => {
  const base = site.replace(/\/+$/, "");
  if (!/^https:\/\//.test(base)) throw new Error("The site address must start with https://");
  return `${base}/api/app/${path}`;
};

/**
 * How long we wait for our server before giving up. A stalled network otherwise leaves the give screen on
 * "Opening the payment page…" for ever; giving up is a thrown network error, so each caller shows its own
 * plain "couldn't reach Givezy" message (and, for a saved card, holds the attempt so nothing is charged twice).
 */
// 35 seconds (13/11/2026, was 20): longer than the server's own limit for starting a gift (the payment provider gets
// 20 seconds, the whole step 30), so a slow but working answer, or the server's plain "nothing was charged", arrives.
export const REQUEST_TIMEOUT_MS = 35_000;

/** `fetch`, and reading its reply, given up after `ms`. Throws on a timeout like any network error. */
export async function fetchWithTimeout(url: string, init: RequestInit, ms = REQUEST_TIMEOUT_MS, f: typeof fetch = fetch): Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await f(url, { ...init, signal: controller.signal });
    // A reply cut off half-way (or given up on) reads as no reply body.
    const json = await res.json().catch(() => null);
    if (controller.signal.aborted) throw new Error("Timed out");
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

export const fetchPost: Post = async (url, body, token) => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  // Signed in: tells our server who is giving (for "use my ID ending 1234"). Never sent elsewhere.
  if (token) headers.authorization = `Bearer ${token}`;
  return fetchWithTimeout(url, { method: "POST", headers, body: JSON.stringify(body) });
};

export function startPayment(
  site: string,
  args: {
    slug: string;
    giftCents: number;
    contributionCents: number;
    /** "Cover the card charge": the server works it out again from its own rates and checks the total. */
    coverCardCharge?: boolean;
    shownTotalCents: number;
    campaignId?: string;
    useSavedId?: boolean;
    /** Keep the card used for this once-off gift, for next time (signed in, saved cards switched on). */
    saveCard?: boolean;
    /** Pay with the saved card, no payment page (signed in, saved cards switched on). */
    useSavedCard?: boolean;
    /** One id per give attempt (see `newAttemptId`), so asking again never charges a saved card twice. */
    attemptId?: string;
    details: DonorDetails;
  },
  post: Post = fetchPost,
  token?: string | null,
) {
  return call<CheckoutReply>(post, api(site, "checkout"), args, token);
}

/** What the give screen needs to know before the donor fills anything in. */
export type ReadyReply =
  | { ok: true; accepting: boolean; paused: boolean; receiptsAvailable: boolean; /** The last day to add s18A details after paying (dd/mm/yyyy); null from an older server. */ s18aDetailsBy: string | null; campaignOpen: boolean; minGiftCents: number; minContributionCents: number; /** The most a donor can add for Givezy (platform config); null from an older server that doesn't say. */ maxContributionCents: number | null; maxGiftCents: number | null; savedIdLast4: string | null; suggestedCents: number[]; savedCardsOpen: boolean; savedCard: SavedCard | null; cardChargeRates: CardChargeRates | null; contributionPresetsCents: number[]; contributionDefaultCents: number }
  /** Giving in the app is switched off on the server: give on the website instead. */
  | { ok: false; closed: true }
  | { ok: false; closed?: false; message: string };

export async function checkReady(site: string, slug: string, campaignId: string | undefined, post: Post = fetchPost, token?: string | null): Promise<ReadyReply> {
  let answered: number | null = null;
  try {
    const { status, json } = await post(api(site, "ready"), { slug, campaignId }, token);
    answered = status;
    if (status === 404) return { ok: false, closed: true };
    const j = json as Record<string, unknown> | null;
    if (j?.ok === true && typeof j.minGiftCents === "number" && typeof j.minContributionCents === "number") {
      const last4 = typeof j.savedIdLast4 === "string" && /^\d{4}$/.test(j.savedIdLast4) ? j.savedIdLast4 : null;
      return {
        ok: true,
        accepting: j.accepting === true,
        paused: j.paused === true,
        receiptsAvailable: j.receiptsAvailable === true,
        s18aDetailsBy: typeof j.s18aDetailsBy === "string" && /^\d{2}\/\d{2}\/\d{4}$/.test(j.s18aDetailsBy) ? j.s18aDetailsBy : null,
        campaignOpen: j.campaignOpen === true,
        minGiftCents: j.minGiftCents,
        minContributionCents: j.minContributionCents,
        maxContributionCents: Number.isSafeInteger(j.maxContributionCents) && (j.maxContributionCents as number) > 0 ? (j.maxContributionCents as number) : null,
        maxGiftCents: Number.isSafeInteger(j.maxGiftCents) && (j.maxGiftCents as number) > 0 ? (j.maxGiftCents as number) : null,
        savedIdLast4: last4,
        suggestedCents: Array.isArray(j.suggestedCents) ? j.suggestedCents.filter((c): c is number => Number.isSafeInteger(c) && c > 0).slice(0, 3) : [],
        savedCardsOpen: j.savedCardsOpen === true,
        savedCard: cleanSavedCard(j.savedCard),
        cardChargeRates: cleanRates(j.cardChargeRates),
        // The contribution buttons (platformConfig on the server). An older server sends none: then only Other and
        // No thanks show, and nothing is preselected, rather than an amount made up in the app.
        ...cleanContribution(j.contributionPresetsCents, j.contributionDefaultCents, j.minContributionCents),
      };
    }
    // The server's own plain words (too many tries, sign in again) rather than "check your connection" (sweep of 18/11/2026).
    const said = serverMessage(status, j);
    if (said) return { ok: false, message: said };
  } catch {
    // fall through
  }
  return { ok: false, message: noReplyMessage(answered) };
}

/** A refusal's plain message from our server (a 4xx with `message`), or null. Short text only; never raw errors. */
export function serverMessage(status: number, json: unknown): string | null {
  if (status < 400 || status >= 500) return null;
  const m = (json as { message?: unknown } | null)?.message;
  return typeof m === "string" && m.trim() && m.length <= 300 ? m.trim() : null;
}

/** The contribution buttons as the server sends them: whole cents from the minimum, at most four; the default only when it is one of them. */
export function cleanContribution(presets: unknown, def: unknown, minCents: number): { contributionPresetsCents: number[]; contributionDefaultCents: number } {
  const list = Array.isArray(presets) ? presets.filter((c): c is number => Number.isSafeInteger(c) && c >= minCents && c <= 10_000_000).slice(0, 4) : [];
  const d = typeof def === "number" && list.includes(def) ? def : 0;
  return { contributionPresetsCents: list, contributionDefaultCents: d };
}

/** The provider's rates as the server sends them, or null (which hides "cover the card charge"). Anything odd is null. */
export function cleanRates(v: unknown): CardChargeRates | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const ok = (n: unknown, max: number) => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) < max;
  if (!ok(r.percentPpm, 500_000) || !ok(r.fixedCents, 100_000) || !ok(r.vatOnTopPpm, 1_000_000)) return null;
  return { percentPpm: r.percentPpm as number, fixedCents: r.fixedCents as number, vatOnTopPpm: r.vatOnTopPpm as number, ...(r.coverGiftOnly === true ? { coverGiftOnly: true } : {}) };
}

/** A saved card as the server describes it: brand, last four digits and expiry only; anything else is dropped. */
export function cleanSavedCard(v: unknown): SavedCard | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const last4 = typeof o.last4 === "string" && /^\d{4}$/.test(o.last4) ? o.last4 : null;
  if (!last4) return null;
  const brand = typeof o.brand === "string" && o.brand.trim() ? o.brand.trim().slice(0, 20) : null;
  // The server writes month/year from the provider's fields; a month sent as "9" rather than "09" is padded, not hidden.
  const m = typeof o.expires === "string" ? /^(\d{1,2})\/(\d{4})$/.exec(o.expires) : null;
  const expires = m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${m[1].padStart(2, "0")}/${m[2]}` : null;
  return { brand, last4, expires };
}

/** "Visa ending 4242", or "Card ending 4242" when the brand is not known. */
export function cardLabel(card: SavedCard): string {
  const b = (card.brand ?? "").trim();
  const name = b ? b.charAt(0).toUpperCase() + b.slice(1).toLowerCase() : "Card";
  return `${name} ending ${card.last4}`;
}

type Send = (method: "GET" | "DELETE", url: string, token: string) => Promise<{ status: number; json: unknown }>;

const fetchSend: Send = (method, url, token) => fetchWithTimeout(url, { method, headers: { authorization: `Bearer ${token}` } });

export type SavedCardReply = { ok: true; card: SavedCard | null } | { ok: false; closed?: true; message: string };

/** The donor's saved card, for the Account screen. A 404 means saved cards are switched off on the server. */
export async function fetchSavedCard(site: string, token: string, send: Send = fetchSend): Promise<SavedCardReply> {
  try {
    const { status, json } = await send("GET", api(site, "saved-card"), token);
    if (status === 404) return { ok: false, closed: true, message: "Saved cards aren't switched on yet." };
    if ((json as { ok?: unknown } | null)?.ok === true) return { ok: true, card: cleanSavedCard((json as { card?: unknown }).card) };
    const said = serverMessage(status, json);
    if (said) return { ok: false, message: said };
  } catch {
    // fall through
  }
  return { ok: false, message: NETWORK };
}

/** Remove the saved card, at once. */
export async function removeSavedCard(site: string, token: string, send: Send = fetchSend): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const { json } = await send("DELETE", api(site, "saved-card"), token);
    if ((json as { ok?: unknown } | null)?.ok === true) return { ok: true };
  } catch {
    // fall through
  }
  return { ok: false, message: "We couldn't remove your card just now. Please try again." };
}

export type NewCardReply = { ok: true; url: string } | { ok: false; message: string };

/**
 * The donor's own "Update my card" page for a monthly donation whose card was declined. It opens on the
 * website, where the new card goes in on the payment provider's page; the app never sees a card.
 */
export async function requestNewCardPage(site: string, recurringId: string, token: string, post: Post = fetchPost): Promise<NewCardReply> {
  const r = await call<{ ok: boolean; path?: unknown; message?: string }>(post, api(site, "new-card"), { id: recurringId }, token);
  if (r.ok && typeof r.path === "string" && r.path.startsWith("/monthly/new-card?")) return { ok: true, url: `${site.replace(/\/+$/, "")}${r.path}` };
  return { ok: false, message: !r.ok && typeof r.message === "string" ? r.message : NETWORK };
}

export type CardChargeReply = { ok: true; kind: "agreed" | "stopped" | "undone"; totalCents: number; undoable: boolean } | { ok: false; message: string; reason?: string };

/**
 * The donor's answer when the card charge on a monthly donation changed since they agreed (07/12/2026): agree to the
 * new amount, stop covering the card charge, or undo an agreement just made. `seenCents` is the monthly amount the app
 * showed for that choice; our server checks it again and changes nothing if it differs.
 */
export async function answerCardCharge(site: string, recurringId: string, choice: "agree" | "stop" | "undo", seenCents: number | null, token: string, post: Post = fetchPost): Promise<CardChargeReply> {
  const r = await call<{ ok: boolean; kind?: unknown; totalCents?: unknown; undoable?: unknown; message?: string; reason?: unknown }>(post, api(site, "monthly-charge"), { id: recurringId, choice, ...(seenCents === null ? {} : { seenCents }) }, token);
  // Money is whole cents only: a total that isn't is a bad answer, and gets the general words (review 08/12/2026).
  if (r.ok && (r.kind === "agreed" || r.kind === "stopped" || r.kind === "undone") && typeof r.totalCents === "number" && Number.isSafeInteger(r.totalCents)) return { ok: true, kind: r.kind, totalCents: r.totalCents, undoable: r.undoable === true };
  // Only text is ever shown: an odd reply can't stop the screen drawing.
  return { ok: false, message: !r.ok && typeof r.message === "string" ? r.message : NETWORK, ...(typeof r.reason === "string" ? { reason: r.reason } : {}) };
}

/**
 * A short-lived download link for one of the signed-in donor's own s18A receipts (11/11/2026). Our server checks the
 * receipt is theirs and hands back a link to that one PDF that works for 60 seconds, so the donor isn't asked to sign
 * in again on the website. Only an https link is accepted.
 */
export async function requestReceiptLink(site: string, receiptId: string, token: string, post: Post = fetchPost): Promise<NewCardReply> {
  const r = await call<{ ok: boolean; url?: unknown; message?: string }>(post, api(site, "receipt"), { id: receiptId }, token);
  if (r.ok && typeof r.url === "string" && /^https:\/\//.test(r.url)) return { ok: true, url: r.url };
  return { ok: false, message: !r.ok && typeof r.message === "string" ? r.message : NETWORK };
}

/**
 * The signed-in donor's gifts still waiting for their s18A details (given with "Add my details after paying", on any
 * phone or the website), from our server (12/11/2026). null when there is no usable answer (offline, an error): the
 * Receipts screen then falls back to the gifts given that way on this phone.
 */
export async function requestS18aWaiting(site: string, token: string, post: Post = fetchPost): Promise<Set<string> | null> {
  const r = await call<{ ok: boolean; waiting?: unknown }>(post, api(site, "s18a-waiting"), {}, token);
  if (!r.ok || !Array.isArray(r.waiting) || !r.waiting.every((id) => typeof id === "string")) return null;
  return new Set(r.waiting as string[]);
}

/**
 * The charities the signed-in donor asked for "No news or appeals from this charity", from our server (24/11/2026:
 * opt-outs are kept as keyed fingerprints, which only the server can work out). null when there is no usable answer
 * (offline, an error): Home then shows no news at all, never news they said no to.
 */
/**
 * "I agree" to the Terms and Privacy policy, recorded by our server (24/11/2026), for the version this app shows.
 * A refusal carries the server's own words (for example "please update the app").
 */
export async function recordAgreement(site: string, token: string, version: string, post: Post = fetchPost): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = await call<{ ok: boolean; message?: string }>(post, api(site, "agree"), { version }, token);
  if (r.ok) return { ok: true };
  return { ok: false, message: typeof r.message === "string" && r.message ? r.message : "We couldn't save that. Please try again." };
}

export async function requestNewsOptOuts(site: string, token: string, post: Post = fetchPost): Promise<Set<string> | null> {
  const r = await call<{ ok: boolean; charityIds?: unknown }>(post, api(site, "news-opt-outs"), {}, token);
  if (!r.ok || !Array.isArray(r.charityIds) || !r.charityIds.every((id) => typeof id === "string")) return null;
  return new Set(r.charityIds as string[]);
}

/**
 * Which kind of stop a charity's opt-out is, strongest first (code review 04/12/2026): the charity's own block
 * ("charity"), the donor's own stop from an email's stop link or the app ("stop_link": news, appeals and thank-yous),
 * or the "No news or appeals" tick at checkout ("checkout": news and appeals only, thank-yous still come).
 */
export type NewsStop = "charity" | "stop_link" | "checkout";
const asNewsStop = (v: unknown): NewsStop | null => (v === "charity" || v === "stop_link" || v === "checkout" ? v : null);

/**
 * The signed-in donor's opt-outs with each charity and their kind. Null when our server can't say (then the message
 * cards offer Stop as usual; saving it again changes nothing). An older server that sends only `charityIds` counts
 * each as a checkout tick, so nothing claims more than is known.
 */
export async function requestNewsStops(site: string, token: string, post: Post = fetchPost): Promise<Map<string, NewsStop> | null> {
  const r = await call<{ ok: boolean; charityIds?: unknown; stops?: unknown }>(post, api(site, "news-opt-outs"), {}, token);
  if (!r.ok) return null;
  if (r.stops && typeof r.stops === "object" && !Array.isArray(r.stops)) {
    const out = new Map<string, NewsStop>();
    for (const [id, kind] of Object.entries(r.stops as Record<string, unknown>)) {
      const k = asNewsStop(kind);
      if (!k) return null;
      out.set(id, k);
    }
    return out;
  }
  if (!Array.isArray(r.charityIds) || !r.charityIds.every((id) => typeof id === "string")) return null;
  return new Map((r.charityIds as string[]).map((id) => [id, "checkout" as const]));
}

/**
 * What our server did with a Stop, Turn back on or Undo (code review 04/12/2026): the kind of stop now in place for that
 * charity (null when none), whether anything changed (when nothing did, the app says so and never "Turned back on"),
 * and the id that undoes exactly this change (null when there is nothing to undo). `tooLate`: an Undo our server refused
 * because something changed since or it was too long ago. `reload` (no reply, or only part of it saved): the change
 * may or may not have been saved, so the app reads the stops again.
 */
export type NewsStopResult = { ok: true; stop: NewsStop | null; changed: boolean; undo: string | null; tooLate?: true } | { ok: false; message: string; reload?: true };

type NewsStopReply = { ok: boolean; message?: string; stop?: unknown; changed?: unknown; undo?: unknown; tooLate?: unknown; partial?: unknown; noReply?: boolean };
const NEWS_STOP_PARTIAL = "We couldn't finish saving that. Some of it may have been saved. Please look again in a moment.";

/** No usable reply: the request may have reached our server, so the change may have been saved (never "nothing was changed"). */
const NEWS_STOP_NO_REPLY = "We couldn't hear back from Givezy, so this may or may not have been saved. Please check your connection, then look at this message again.";

function newsStopAnswer(r: NewsStopReply): NewsStopResult {
  if (r.ok) {
    // An older server says nothing about `changed`: it always saved what was asked.
    const out: NewsStopResult = { ok: true, stop: asNewsStop(r.stop), changed: typeof r.changed === "boolean" ? r.changed : true, undo: typeof r.undo === "string" && r.undo ? r.undo : null };
    return r.tooLate === true ? { ...out, tooLate: true } : out;
  }
  if (r.noReply) return { ok: false, message: NEWS_STOP_NO_REPLY, reload: true };
  if (r.partial === true) return { ok: false, message: typeof r.message === "string" && r.message ? r.message : NEWS_STOP_PARTIAL, reload: true };
  return { ok: false, message: r.message ?? "We couldn't save that just now. Nothing was changed. Please try again." };
}

/**
 * "Stop news and messages from this charity" on a charity's message, and its Turn back on (store-rules check,
 * 04/12/2026): the same choice as the stop link in that charity's emails. `message` is what to tell the donor when it
 * didn't save.
 */
export async function setNewsStop(site: string, token: string, charityId: string, stop: boolean, post: Post = fetchPost): Promise<NewsStopResult> {
  return newsStopAnswer(await call<NewsStopReply>(post, api(site, "news-stop"), { charityId, stop }, token));
}

/** Undo after Stop or Turn back on: our server puts back exactly what that change did, by the id it answered with. */
export async function undoNewsStop(site: string, token: string, charityId: string, undo: string, post: Post = fetchPost): Promise<NewsStopResult> {
  return newsStopAnswer(await call<NewsStopReply>(post, api(site, "news-stop"), { charityId, undo }, token));
}

/**
 * "expired" (23/11/2026): the gift's check link is past its 30 days (the website's rule), so our server won't say
 * anything more about it. Only the phone that holds the link hears that; anyone else still gets "not found".
 */
export type PaymentOutcome = "paid" | "failed" | "pending" | "review" | "not_found" | "reversed" | "expired";

/**
 * Whether a payment went through, asked after the payment page closes. "unknown" means our server gave no
 * usable answer (offline, an error): it is never read as "still confirming", because the donor may have
 * come back from a declined payment.
 */
export async function paymentStatus(site: string, reference: string, token: string, post: Post = fetchPost): Promise<PaymentOutcome | "unknown"> {
  const r = await call<{ ok: boolean; outcome?: string; expired?: boolean }>(post, api(site, "status"), { reference, token });
  if (!r.ok && r.expired === true) return "expired";
  const o = r.ok ? r.outcome : undefined;
  return o === "paid" || o === "failed" || o === "pending" || o === "review" || o === "not_found" || o === "reversed" ? o : "unknown";
}

/**
 * What to tell the donor when a gift isn't confirmed as paid: what did and didn't happen, and the one
 * thing to do now. `savedCard`: charged to a kept card, so there was no payment page to "finish".
 */
/**
 * A gift whose check link has expired (after 30 days, for safety): what did and didn't happen, and where the gift is
 * now. `signedIn`: the gift shows under Progress; signed out, the donor is told to sign in to see it there.
 */
export function expiredCheckMessage(signedIn: boolean): string {
  // Signed out, no "your" (Yehuda, 06/12/2026): whoever holds the phone may not be the giver.
  if (!signedIn) {
    return "This gift's check link has expired, for safety, so the app can't check it any more. Nothing was changed. If the gift was paid, its confirmation was sent to the email given with it. Sign in with the email given with it to see the gifts under Progress.";
  }
  return "This gift's check link has expired, for your safety, so the app can't check it any more. Nothing was changed. If the gift was paid, its confirmation is in your email, and the gift is under Progress.";
}

export function afterPaymentMessage(outcome: Exclude<PaymentOutcome, "paid"> | "unknown", savedCard = false, checkedAt?: Date, signedIn = false): string {
  // Johannesburg time (UTC+2, no daylight saving).
  const jhb = checkedAt ? new Date(checkedAt.getTime() + 2 * 3_600_000) : null;
  const last = jhb ? ` Last checked at ${String(jhb.getUTCHours()).padStart(2, "0")}:${String(jhb.getUTCMinutes()).padStart(2, "0")}.` : "";
  // The same words as the website's return page: a "failed" payment may be a declined card or a payment page that
  // was closed (an old checkout is closed after 48 hours), so it never claims which (review 12/11/2026).
  // No answer from our server (offline, a timeout, busy): nothing is known, so no "last checked" time and no claim
  // that the provider is still confirming.
  if (outcome === "unknown") return "We couldn't reach Givezy to check. Nothing has changed. Check again when you're connected.";
  // Signed out, the same words without "your" (Yehuda, 06/12/2026); signed in, unchanged.
  const details = signedIn ? "Your details" : "The details";
  if (outcome === "failed") return `This payment didn't go through, so nothing was charged. This usually means the card was declined or the payment page was closed. ${details} are still here: hold to give to try again, or use another card.`;
  if (outcome === "expired") return expiredCheckMessage(signedIn);
  if (outcome === "reversed") return `This donation was refunded, so nothing is owed on it. ${details} are still here if you'd like to give again.`;
  if (outcome === "not_found") return `We couldn't find that payment, so nothing was charged. ${details} are still here: hold to give to try again.`;
  if (outcome === "review") return `Something about this payment needs a person to look at it. Please don't pay again. A person will look at it. ${helpLine()}${last}`;
  if (savedCard) return `${signedIn ? "Your" : "The"} bank is still confirming this payment. Please don't give again: tap Check again in a minute. We'll also email you when it's through.${last}`;
  const your = signedIn ? "your" : "the";
  return `We're still waiting to hear whether ${your} payment went through. If you finished paying, please don't pay again: tap Check again in a minute, or wait for ${your} confirmation email. If you closed the page without paying, nothing was charged.${last}`;
}

/** How a message looks: a red error, or a calm note while we wait for an answer. */
export type MessageTone = "error" | "wait";
export function afterPaymentTone(outcome: Exclude<PaymentOutcome, "paid"> | "unknown"): MessageTone {
  return outcome === "failed" ? "error" : "wait";
}

type PastGift = { charitySlug: string; cents: number; date: Date; label: string | null; monthly: boolean };

/**
 * One-tap amounts, taken only from the donor's own past gifts (we never suggest a figure of our
 * own): the last amount given to this charity first, then other recent amounts. At most three.
 */
export function quickAmounts(gifts: PastGift[], slug: string, max = 3): number[] {
  const recent = [...gifts].sort((a, b) => b.date.getTime() - a.date.getTime());
  const out: number[] = [];
  for (const g of [...recent.filter((g) => g.charitySlug === slug), ...recent]) {
    if (g.cents > 0 && !out.includes(g.cents)) out.push(g.cents);
    if (out.length === max) break;
  }
  return out;
}

/** The label of the donor's last gift to this charity, to start from. */
export function lastLabel(gifts: PastGift[], slug: string): string | null {
  const g = [...gifts].filter((x) => x.charitySlug === slug).sort((a, b) => b.date.getTime() - a.date.getTime())[0];
  return g?.label ?? null;
}

/** The donor's own details, kept on this phone only when they ask us to remember them. Never ID or tax numbers. */
export type RememberedDetails = { first_name: string; last_name: string; email: string; phone: string };

export function cleanRemembered(v: unknown): RememberedDetails | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string).slice(0, 200) : "");
  const r = { first_name: s("first_name"), last_name: s("last_name"), email: s("email"), phone: s("phone") };
  return r.first_name && r.last_name && r.email ? r : null;
}

/** Cents as the donor would type them in the amount box: 18000 is "180", 18050 is "180.50". Whole-number maths only. */
export function centsToInput(cents: number): string {
  const c = cents % 100;
  const whole = (cents - c) / 100;
  return c ? `${whole}.${String(c).padStart(2, "0")}` : String(whole);
}

/**
 * A random id (uuid v4) for one give attempt. Not a secret: the server only uses it to recognise the
 * same attempt asked twice, and checks it belongs to the same charity and email.
 */
export function newAttemptId(random: (n: number) => Uint8Array = defaultRandom): string {
  const b = random(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function defaultRandom(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) return c.getRandomValues(out);
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

/** What our server said about the reviewer's fixed code: a one-time token (and its kind), or a reason worth showing. */
export type ReviewerAnswer = { tokenHash: string; type: "signup" | "magiclink" } | { message: string } | null;

/** The reviewer's check gets a short wait of its own: it runs after every mistyped code, so it must never hang. */
export const REVIEWER_TIMEOUT_MS = 8_000;
const reviewerPost: Post = (url, body) => fetchWithTimeout(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, REVIEWER_TIMEOUT_MS);

/**
 * The app reviewer's fixed code (22/11/2026, see the website's src/lib/review-sign-in.ts): asked only after Supabase
 * turned a typed code down. Returns a one-time sign-in token for Supabase; or the server's own words when it is busy
 * or the reviewer must wait or tap Send code first (review 22/11/2026); or null (not the reviewer, switched off, or
 * no answer), in which case the person sees the usual "that code didn't work".
 */
export async function reviewerSignIn(site: string, email: string, code: string, post: Post = reviewerPost): Promise<ReviewerAnswer> {
  if (!site) return null;
  try {
    const { status, json } = await post(api(site, "review-sign-in"), { email: email.trim(), code: code.trim() }, null);
    const j = (json ?? {}) as { tokenHash?: unknown; type?: unknown; message?: unknown };
    if (status === 200 && typeof j.tokenHash === "string" && j.tokenHash.length > 10) return { tokenHash: j.tokenHash, type: j.type === "signup" ? "signup" : "magiclink" };
    if ((status === 409 || status === 429 || status === 503) && typeof j.message === "string" && j.message.trim()) return { message: j.message.trim().slice(0, 200) };
    return null;
  } catch {
    return null;
  }
}

/**
 * No connection or no answer, as opposed to a real "no" from the sign-in service. Supabase's AuthRetryableFetchError
 * also stands for a 5xx answer (with that status), so only a missing status (0 or none) counts as no connection.
 */
export function isNetworkError(error: { name?: string; status?: number }): boolean {
  return error.status === 0;
}

/**
 * An answer came but it wasn't one Supabase's sign-in service would give (no status: an HTML page from something in
 * front of it, say): treated as the sign-in service being down, never as "check your connection" (review 24/11/2026).
 */
export const unreadableAnswer = (error: { status?: number }): boolean => error.status === undefined;

/**
 * Signing in with a typed code (pure, so it can be tested): Supabase first; only a plain "wrong code" (not a lost
 * connection) asks the reviewer check, and its token is exchanged with Supabase. Anything else is the usual message.
 */
export async function signInWithCode(steps: {
  verifyCode: () => Promise<{ error: { name?: string; status?: number } | null }>;
  isNetworkError: (e: { name?: string; status?: number }) => boolean;
  reviewer: () => Promise<ReviewerAnswer>;
  verifyToken: (tokenHash: string, type: "signup" | "magiclink") => Promise<{ error: unknown }>;
  offline: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await steps.verifyCode();
  if (!error) return { ok: true };
  // Supabase busy or down is not a wrong code (24/11/2026): the website's words, never "That code didn't work". Checked
  // before the connection, because Supabase answers 5xx with an AuthRetryableFetchError that carries the status.
  if (error.status === 429) return { ok: false, message: CODE_CHECK_BUSY };
  if (typeof error.status === "number" && error.status >= 500) return { ok: false, message: CODE_CHECK_DOWN };
  if (steps.isNetworkError(error)) return { ok: false, message: steps.offline };
  if (unreadableAnswer(error)) return { ok: false, message: CODE_CHECK_DOWN };
  const answer = await steps.reviewer();
  if (answer && "message" in answer) return { ok: false, message: answer.message };
  if (answer) {
    const reviewer = await steps.verifyToken(answer.tokenHash, answer.type);
    if (!reviewer.error) return { ok: true };
  }
  return { ok: false, message: "That code didn't work or has expired. Check it, or tap Send a new code." };
}
