/**
 * Turning the donor's own rows from the database into what the screens show.
 * Pure functions (no React Native), so the website's test suite can check them.
 */
import { cleanSignInCode } from "@shared/sign-in-code";
import { cardChargeChangedWords, DECLINED_REASON } from "@shared/donations/monthly-reasons";
import type { Gift, Receipt, Recurring } from "../data/giving";
import { cleanLabel, labelOf } from "@shared/donations/labels";
import { thankYouNoteToShow } from "@shared/charity/thank-you-note";
import { agreedMonthlyCardCharge, cardChargeOffer, monthlyCardChargeAt, savedCardChargeCents, type CardChargeOffer, type CardChargeRates } from "@shared/fees";
import { ddmmyyyy, jhbDay, rand } from "./format";

/**
 * Did the server refuse a read because it doesn't have these columns yet (a migration not run there)? Postgres says
 * 42703 ("column donations.refunded_cents does not exist"); PostgREST's schema cache says PGRST204. Anything else (a
 * dropped connection, a time-out, a server error) is not this, and must show as a load error, never be hidden by a
 * read without the columns (which would show full amounts with no sign of a refund).
 */
export function isMissingColumn(e: unknown, columns: string[]): boolean {
  if (!e || typeof e !== "object") return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  if (code === "42703" || code === "PGRST204") return true;
  // Some versions answer without the code: only a message that names one of the columns as missing counts.
  const text = typeof message === "string" ? message : "";
  return /does not exist|could not find|schema cache/i.test(text) && columns.some((c) => text.includes(c));
}

export type DonationRow = {
  id: string;
  paid_at: string | null;
  status: string;
  amount_cents: number | string;
  /** Cents of the gift refunded in part refunds (the gift stays paid). Left out means none. */
  refunded_cents?: number | string | null;
  /** Why the gift is kept off s18A receipts for now ("dispute open", "refund being reviewed"); null when it isn't. */
  receipt_hold?: string | null;
  wants_18a: boolean;
  recurring_id: string | null;
  charities: { slug: string; name_en: string; thank_you_en?: string | null } | { slug: string; name_en: string; thank_you_en?: string | null }[] | null;
};
export type KindRow = { donation_id: string; kind?: string | null; label?: string | null };
export type RecurringRow = {
  id: string;
  amount_cents: number | string;
  /** The donor's extra gift to Givezy, collected with each month. */
  contribution_cents?: number | string | null;
  /** The donor chose to cover the card charge: each month also collects it. */
  covers_card_charge?: boolean | null;
  /** The card charge agreed when it was set up, collected every month (07/12/2026). Missing or null for older ones. */
  card_charge_cents?: number | string | null;
  /** Set while the provider's rates give another card charge than the one agreed (still the agreed one is collected). */
  card_charge_changed_at?: string | null;
  /** Set while Givezy holds it for a disputed payment: the donor can't resume it (the database refuses). */
  held_reason?: string | null;
  status: string;
  needs_gateway_sync?: boolean;
  /** Tries this month that the card declined (more to come, or it stopped after three). */
  failed_attempts?: number | null;
  /** Why it stopped (read only to tell a declined card, which can be replaced, from a new card that can't be used monthly). */
  ended_reason?: string | null;
  next_charge_at: string | null;
  charities: { slug: string; name_en: string } | { slug: string; name_en: string }[] | null;
};
export type ReceiptRow = {
  id: string;
  tax_year: number;
  amount_cents: number | string;
  issued_at: string;
  status: string;
  reference: string | null;
  charity_name: string | null;
};

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/**
 * Paid donations only: they are what counts towards the donor's goals.
 * (Refunded or charged-back donations drop out; pending ones aren't money yet.)
 * Each counts what is left after any part refund, as its s18A receipt does; a gift refunded in full in parts drops
 * out like a refunded one (code review 20/11/2026).
 * Each carries the donor's own label, if they gave one. Old fixed choices are ignored: only a label the donor
 * typed themselves shows (decided 02/11/2026).
 */
export function toGifts(donations: DonationRow[], kinds: KindRow[]): Gift[] {
  const labelFor = new Map(kinds.map((k) => [k.donation_id, labelOf(k)]));
  return donations
    .filter((d) => d.status === "paid" && d.paid_at && leftOf(d) > 0)
    .map((d) => {
      const c = one(d.charities);
      // Cleaned as the website shows it: no hidden characters, and never a note with a web address in it.
      const thankYou = thankYouNoteToShow(c?.thank_you_en);
      return {
        id: d.id,
        date: jhbDay(new Date(d.paid_at!)),
        at: new Date(d.paid_at!),
        charitySlug: c?.slug ?? "",
        charityName: c?.name_en ?? "Charity",
        cents: leftOf(d),
        monthly: d.recurring_id !== null,
        with18a: d.wants_18a,
        ...(d.receipt_hold ? { receiptHeld: true } : {}),
        label: labelFor.get(d.id) ?? null,
        ...(thankYou ? { thankYou } : {}),
      };
    })
    .sort((a, b) => momentOf(b) - momentOf(a));
}

/** What is left of a gift after part refunds (the website's rule, src/lib/donations/what-is-left.ts). Never below 0. */
const leftOf = (d: Pick<DonationRow, "amount_cents" | "refunded_cents">): number => Math.max(0, Number(d.amount_cents) - Number(d.refunded_cents ?? 0));

/** When a gift was paid, to the moment where known (live), else its day. */
const momentOf = (g: Gift) => (g.at ?? g.date).getTime();

/**
 * Whether a gift counts towards the donor's s18A receipts, as the website says it: asked for one, and not paid with
 * "Add my details after paying" while those details are still to come (such a gift can't go on a receipt yet).
 * A gift held off receipts while a person looks (a dispute, a refund being reviewed) doesn't count either, as the
 * receipt run leaves it off (20/11/2026). `detailsLater`: the gifts given on this phone that way (lib/pending-gift-store).
 */
export function countsTowardsReceipts(g: Pick<Gift, "id" | "with18a" | "receiptHeld">, detailsLater: ReadonlySet<string>): boolean {
  return g.with18a && !g.receiptHeld && !detailsLater.has(g.id);
}

/** The provider's rates from our server: known (null means nothing is added), or not known (we couldn't ask). */
export type RatesAnswer = { known: true; rates: CardChargeRates | null } | { known: false };

/**
 * The card charge a covered monthly donation collects each month, worked out with the website's own shared helper,
 * or null when it can't be known now (the rates couldn't be fetched). 0 when not covered.
 */
function cardChargeOf(amountCents: number, contributionCents: number, covers: boolean, rates: RatesAnswer, savedRaw?: unknown): number | null {
  if (!covers) return 0;
  // The charge agreed when it was set up is what each month collects (07/12/2026): no rates needed.
  const saved = savedCardChargeCents(savedRaw);
  if (saved !== null) return saved;
  if (!rates.known) return null;
  try {
    return monthlyCardChargeAt(amountCents, contributionCents, true, rates.rates);
  } catch {
    return null;
  }
}

/**
 * The provider's rates now give another card charge than the one the donor agreed to (07/12/2026), the same rule as
 * the website's account page (agreed-card-charge.ts chargeChangedNow): compared with today's rates when the phone has
 * them; otherwise (not fetched, or none known) the server's flag. The agreed one is still what is collected.
 */
function cardChargeChangedFor(r: RecurringRow, contributionCents: number, rates: RatesAnswer): boolean {
  if (r.covers_card_charge !== true || savedCardChargeCents(r.card_charge_cents) === null) return false;
  const flagged = typeof r.card_charge_changed_at === "string" && r.card_charge_changed_at !== "";
  if (!rates.known || rates.rates === null) return flagged;
  try {
    const today = monthlyCardChargeAt(Number(r.amount_cents), contributionCents, true, rates.rates);
    return agreedMonthlyCardCharge(today, true, r.card_charge_cents).rateChanged;
  } catch {
    return flagged;
  }
}

/**
 * The question to ask when the card charge changed since the donor agreed (07/12/2026), the website's rule
 * (card-charge-choice.ts offerFor): only with today's rates known, while active or paused, and only without an amount
 * added on our website (the app doesn't name that amount; the website's account page asks those donors).
 */
function chargeOfferFor(r: RecurringRow, cents: number, contributionCents: number, rates: RatesAnswer): { chargeOffer: CardChargeOffer } | null {
  if ((r.status !== "active" && r.status !== "paused") || contributionCents !== 0 || !rates.known || rates.rates === null) return null;
  try {
    const today = monthlyCardChargeAt(cents, 0, r.covers_card_charge === true, rates.rates);
    const offer = cardChargeOffer({ amountCents: cents, contributionCents: 0, covers: r.covers_card_charge === true, savedRaw: r.card_charge_cents }, r.covers_card_charge === true ? today : null);
    return offer ? { chargeOffer: offer } : null;
  } catch {
    return null;
  }
}

export function toRecurring(rows: RecurringRow[], rates: RatesAnswer = { known: false }): Recurring[] {
  return rows
    // Cancelled ones only show while the payment provider hasn't yet stopped them. A failed one stays so the donor sees why it stopped.
    .filter((r) => r.status === "active" || r.status === "paused" || r.status === "failed" || (r.status === "cancelled" && r.needs_gateway_sync === true))
    .map((r) => {
      const c = one(r.charities);
      const cents = Number(r.amount_cents);
      const contributionCents = Number(r.contribution_cents ?? 0);
      const cardCharge = cardChargeOf(cents, contributionCents, r.covers_card_charge === true, rates, r.card_charge_cents);
      // With an amount added on our website, what the cover was worked out on: the whole payment when the charity bears
      // the charge on all of it (gift and contribution together, fees.ts monthlyCardChargeAt, as the monthly run collects
      // it), or the gift alone when each side pays its own share (`coverGiftOnly`).
      const on = cardCharge !== null && cardCharge > 0 && contributionCents > 0 && rates.known && rates.rates !== null ? (rates.rates.coverGiftOnly === true ? "gift" : "whole") : null;
      return {
        id: r.id,
        charitySlug: c?.slug ?? "",
        charityName: c?.name_en ?? "Charity",
        cents,
        contributionCents,
        ...(cardCharge === null ? { cardChargeUnknown: true } : cardCharge > 0 ? { cardChargeCents: cardCharge } : {}),
        ...(on ? { cardChargeOn: on } : {}),
        nextDate: r.next_charge_at ? jhbDay(new Date(r.next_charge_at)) : null,
        status: r.status as "active" | "paused" | "cancelled" | "failed",
        syncing: r.needs_gateway_sync === true,
        ...((r.status === "failed" && r.ended_reason === DECLINED_REASON) || (r.status === "active" && Number(r.failed_attempts ?? 0) > 0) ? { needsCard: true } : {}),
        ...(r.status === "paused" && typeof r.held_reason === "string" && r.held_reason !== "" ? { heldByGivezy: true } : {}),
        ...((r.status === "active" || r.status === "paused") && cardChargeChangedFor(r, contributionCents, rates) ? { cardChargeChanged: true } : {}),
        ...(chargeOfferFor(r, cents, contributionCents, rates) ?? {}),
      };
    });
}

/**
 * When a monthly donation is next collected, in words. A next date that has already passed (the payment provider is
 * still collecting it, or trying again) is never shown as "Next on" a past day (22/11/2026): it reads "Due now".
 * `lower`: for the middle of a sentence ("next on 01/12/2026", "due now: being collected").
 */
export function nextChargeText(nextDate: Date, today: Date, lower = false): string {
  const due = nextDate.getTime() < today.getTime();
  const text = due ? "Due now: being collected" : `Next on ${ddmmyyyy(nextDate)}`;
  return lower ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/**
 * A monthly donation's amount in the app: the gift to the charity and the card charge the donor covers. The app names
 * no contribution to Givezy (Yehuda, 04/12/2026: the app offers only the card charge cover). "R102.30 a month", or
 * "R100 a month plus the card charge" while the rates can't be fetched. When the donation also carries an amount added
 * on our website, this line is not the whole amount collected: wherever it shows, `monthlyWebsiteExtraMark` goes with
 * it (review 07/12/2026), and screen readers hear `monthlyAmountSpoken`.
 */
export function monthlyAmountLine(r: Pick<Recurring, "cents" | "cardChargeCents" | "cardChargeUnknown">): string {
  return `${rand(r.cents + (r.cardChargeCents ?? 0))} a month${r.cardChargeUnknown ? " plus the card charge" : ""}`;
}

/**
 * Short enough to sit under the amount in a 375px row: a monthly donation set up on the website with a contribution
 * collects more than `monthlyAmountLine` says. Never the sum (04/12/2026). Null when there is nothing more.
 */
export function monthlyWebsiteExtraMark(r: Pick<Recurring, "contributionCents">): string | null {
  return (r.contributionCents ?? 0) > 0 ? "Plus an amount added on our website" : null;
}

/** The amount line as a screen reader says it, with the website amount when there is one. */
export function monthlyAmountSpoken(r: Pick<Recurring, "cents" | "cardChargeCents" | "cardChargeUnknown" | "contributionCents">): string {
  const mark = monthlyWebsiteExtraMark(r);
  return mark ? `${monthlyAmountLine(r)}, ${mark.charAt(0).toLowerCase()}${mark.slice(1)}` : monthlyAmountLine(r);
}

/**
 * The parts of that monthly amount, when the donor covers the card charge: "R100 to the charity and R2.30 card charge".
 * With an amount added on our website, the card charge says what it was worked out on: the full monthly payment (the
 * charity bears the charge on all of it) or the gift alone (each side pays its own share), so it never reads as the
 * charge on the gift when it isn't.
 */
export function monthlyAmountParts(r: Pick<Recurring, "cents" | "cardChargeCents" | "cardChargeUnknown" | "contributionCents" | "cardChargeOn">): string | null {
  const parts = [`${rand(r.cents)} to the charity`];
  const withExtra = (r.contributionCents ?? 0) > 0;
  if (r.cardChargeCents) parts.push(`${rand(r.cardChargeCents)} card charge${withExtra && r.cardChargeOn ? (r.cardChargeOn === "whole" ? " on the full monthly payment" : " on the gift") : ""}`);
  else if (r.cardChargeUnknown) parts.push("the card charge at the payment provider's rates");
  if (parts.length === 1) return null;
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * A monthly donation set up on the website with a contribution to Givezy collects more each month than the app's
 * line shows. The app doesn't name it (04/12/2026), but never lets the donor think the line is the whole amount.
 */
export function monthlyWebsiteExtraNote(r: Pick<Recurring, "contributionCents">): string | null {
  return (r.contributionCents ?? 0) > 0 ? "Each month also includes an amount you added on our website. Your account there shows the full monthly total." : null;
}

/**
 * What the app says when the card charge's rates changed since the donor agreed (07/12/2026): the website's words, with
 * the amount they agreed to a month, as the website's account page names it. With an amount added on our website the
 * app doesn't name the full monthly total (04/12/2026; the note above sends them to the website for it), so it says
 * "the amount you agreed to" instead of naming a figure that would leave that amount out.
 */
export function monthlyChargeChangedNote(r: Pick<Recurring, "cents" | "cardChargeCents" | "cardChargeUnknown" | "contributionCents">): string {
  const named = (r.contributionCents ?? 0) === 0 && !r.cardChargeUnknown && (r.cardChargeCents ?? 0) > 0;
  return cardChargeChangedWords(named ? rand(r.cents + (r.cardChargeCents ?? 0)) : null);
}

/**
 * Issued receipts, and withdrawn ones marked as such (10/12/2026): the website lists a withdrawn receipt with a
 * "Withdrawn" badge and the donor's email points here, so it must not simply vanish from the app.
 */
export function toReceipts(rows: ReceiptRow[]): Receipt[] {
  return rows
    .filter((r) => r.status === "issued" || r.status === "void")
    .map((r) => ({
      id: r.id,
      taxYear: r.tax_year,
      charityName: r.charity_name ?? "Charity",
      number: r.reference ?? "",
      cents: Number(r.amount_cents),
      issued: jhbDay(new Date(r.issued_at)),
      ...(r.status === "void" ? { withdrawn: true } : {}),
    }));
}

/** A sensible-looking email address (the server checks properly). */
export function looksLikeEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** The code from the sign-in email, ignoring spaces and dashes: the website's own rule (src/lib/sign-in-code.ts). */
export const cleanCode = cleanSignInCode;

/**
 * Donations that arrived since the donor last looked, to thank them for.
 * The first time (nothing seen yet) nothing is new: we don't celebrate history.
 */
export type Seen = { ids: string[]; since: string | null };

export function newArrivals(gifts: Gift[], seen: Seen | null): Gift[] {
  if (seen === null) return [];
  const ids = new Set(seen.ids);
  const since = seen.since ? new Date(seen.since).getTime() : -Infinity;
  // Strictly newer than the oldest remembered one: anything at or before it was already seen.
  return gifts.filter((g) => momentOf(g) > since && !ids.has(g.id)).sort((a, b) => momentOf(a) - momentOf(b));
}

/** What to remember as seen: the newest 200 donations, and the date of the oldest of them. */
export function seenFrom(gifts: Gift[]): Seen {
  const newest = [...gifts].sort((a, b) => momentOf(b) - momentOf(a)).slice(0, 200);
  return { ids: newest.map((g) => g.id), since: newest.length ? new Date(momentOf(newest[newest.length - 1])).toISOString() : null };
}

/**
 * The last giving the phone loaded, kept on the phone so the app opens straight
 * away and still shows history without signal. Dates go in as ISO strings and
 * every field is checked on the way back in; anything odd means no cache.
 */
export type Cached = { gifts: Gift[]; recurring: Recurring[]; receipts: Receipt[]; elsewhere: { id: string; date: Date; recipient: string; cents: number; label: string | null }[]; loadedAt: Date };

export function toCache(live: Cached): string {
  // Kept small: the newest 500 donations, without the charities' thank-you notes.
  const gifts = [...live.gifts]
    .sort((a, b) => momentOf(b) - momentOf(a))
    .slice(0, 500)
    .map(({ thankYou: _note, ...g }) => g);
  // Version 2: dates are Johannesburg calendar days, with the exact moment kept as `at`. Version 3 (20/11/2026): a
  // gift's amount is what is left after part refunds, so a copy saved before then (the whole gift) is not used.
  return JSON.stringify({ v: 3, ...live, gifts });
}

export function fromCache(raw: string | null): Cached | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (o.v !== 3) return null;
    const date = (v: unknown): Date => {
      const d = new Date(typeof v === "string" ? v : NaN);
      if (Number.isNaN(d.getTime())) throw new Error("bad date");
      return d;
    };
    const cents = (v: unknown): number => {
      if (!Number.isSafeInteger(v)) throw new Error("bad amount");
      return v as number;
    };
    const str = (v: unknown): string => {
      if (typeof v !== "string") throw new Error("bad text");
      return v;
    };
    // A label, or (saved by an earlier version) the old fixed choice.
    const label = (row: Record<string, unknown>): string | null =>
      row.label !== undefined ? cleanLabel(row.label) : labelOf({ kind: typeof row.kind === "string" ? row.kind : null });
    const list = (v: unknown): Record<string, unknown>[] => {
      if (!Array.isArray(v)) throw new Error("bad list");
      return v as Record<string, unknown>[];
    };
    return {
      gifts: list(o.gifts).map((g) => ({
        id: str(g.id),
        date: date(g.date),
        ...(g.at !== undefined ? { at: date(g.at) } : {}),
        charitySlug: str(g.charitySlug),
        charityName: str(g.charityName),
        cents: cents(g.cents),
        monthly: g.monthly === true,
        with18a: g.with18a === true,
        ...(g.receiptHeld === true ? { receiptHeld: true } : {}),
        label: label(g),
        ...(typeof g.thankYou === "string" ? { thankYou: g.thankYou } : {}),
      })),
      recurring: list(o.recurring).map((r) => {
        const status = r.status === "active" || r.status === "paused" || r.status === "cancelled" || r.status === "failed" ? r.status : null;
        if (!status) throw new Error("bad status");
        return {
          id: str(r.id),
          charitySlug: str(r.charitySlug),
          charityName: str(r.charityName),
          cents: cents(r.cents),
          ...(r.contributionCents == null ? {} : { contributionCents: cents(r.contributionCents) }),
          ...(r.cardChargeCents == null ? {} : { cardChargeCents: cents(r.cardChargeCents) }),
          ...(r.cardChargeUnknown === true ? { cardChargeUnknown: true } : {}),
          ...(r.cardChargeOn === "whole" || r.cardChargeOn === "gift" ? { cardChargeOn: r.cardChargeOn } : {}),
          nextDate: r.nextDate == null ? null : date(r.nextDate),
          status,
          ...(r.syncing === true ? { syncing: true } : {}),
          ...(r.needsCard === true ? { needsCard: true } : {}),
          // Kept in the saved copy, so offline it still says why it's paused (never the day's charge offer: that
          // is only true with today's rates).
          ...(r.heldByGivezy === true ? { heldByGivezy: true } : {}),
          ...(r.cardChargeChanged === true ? { cardChargeChanged: true } : {}),
        };
      }),
      receipts: list(o.receipts).map((r) => ({
        id: str(r.id),
        taxYear: cents(r.taxYear),
        charityName: str(r.charityName),
        number: str(r.number),
        cents: cents(r.cents),
        issued: date(r.issued),
        ...(r.withdrawn === true ? { withdrawn: true } : {}),
      })),
      elsewhere: list(o.elsewhere).map((e) => ({ id: str(e.id), date: date(e.date), recipient: str(e.recipient), cents: cents(e.cents), label: label(e) })),
      loadedAt: date(o.loadedAt),
    };
  } catch {
    return null;
  }
}

/**
 * Where the donor's own giving stands, for Progress and Home alike (20/11/2026): still loading, failed with no
 * saved copy to show, or ready (fresh, or the copy saved last time). Home used to show "R0 of R12 000 · 0 gifts"
 * while giving loaded or after it failed; both screens now read it the same way. `status` is the account status.
 */
export function givingLoadState(a: { status: string; hasLive: boolean; loadError: boolean }): "loading" | "error" | "ready" {
  if (a.status === "loading") return "loading";
  if (a.loadError && !a.hasLive) return "error";
  if (a.status === "signed-in" && !a.hasLive) return "loading";
  return "ready";
}

/** What Progress says when giving can't be loaded and there is no saved copy; Home says the same. */
export const GIVING_LOAD_ERROR = "We couldn't load your giving. Check your connection and try again.";
