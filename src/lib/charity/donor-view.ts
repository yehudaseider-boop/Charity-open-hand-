/**
 * The Donors list's view (07/12/2026, mockup approved by Yehuda): the search, sort and quick filters (gives monthly,
 * gave over an amount all time or this tax year, s18A details missing, a tag, a group), the summary line, and which
 * donors a press acts on. Pure: no database, no clock (the caller passes "now"). The page, the server actions, saved
 * lists and the Email donors "chosen on your Donors list" audience all read a view through here, so a view means the
 * same donors everywhere.
 */
import { donorMatches, safeSearch } from "./dashboard";
import { SORT_PHRASES, parseDonorSort, type DonorSort } from "./donor-sort";
import type { SegmentFilters } from "./donor-care-rules";
import { donorGroup, isDonorGroup, lapsedPeriodText, type DonorGroup } from "./insights";
import { formatRand } from "@/lib/money";

/** The s18A filters the list knows (the same words as s18a-reminder.ts, which isn't dependency-free). */
export type ViewS18a = "asked" | "not_asked" | "details_missing";
const isViewS18a = (v: unknown): v is ViewS18a => v === "asked" || v === "not_asked" || v === "details_missing";

export type OverPeriod = "all" | "tax_year";

export type DonorView = {
  q: string;
  group: DonorGroup | null;
  tag: string | null;
  s18a: ViewS18a | null;
  /** Only donors with a monthly donation running now. */
  monthly: boolean;
  /** Only donors who gave more than this, in all or this tax year (Yehuda: "Offer both"). */
  over: { cents: number; period: OverPeriod } | null;
  sort: DonorSort | null;
};

export const EMPTY_VIEW: DonorView = { q: "", group: null, tag: null, s18a: null, monthly: false, over: null, sort: null };

/** The amounts offered under "Gave over…". Any whole Rand amount in the address works too. */
export const OVER_CHOICES_CENTS = [50_000, 100_000, 250_000, 500_000, 1_000_000] as const;

/** Most donors one press acts on, by kind (the thank-you limit is the hour's, see THANKS_PER_HOUR). */
export const TAG_CAP = 1_000;
/** Ticked donors carried to Email donors in the page address; more go by the view instead (no new table). */
export const EMAIL_IDS_IN_ADDRESS = 25;
/** Personal thank-yous a charity may send in an hour (Yehuda: keep it). The same limit as one at a time. */
export const THANKS_PER_HOUR = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/**
 * The view an address asks for. Unknown values are dropped. `taxYear` says whether this tax year's totals are known
 * (the database change that adds them may not be applied yet): without them, a tax-year filter or sort is dropped and
 * `dropped` says so, so the page can say it plainly rather than quietly showing something else.
 */
export function parseView(sp: Record<string, unknown>, opts: { taxYear: boolean; tagIds?: ReadonlySet<string> }): { view: DonorView; dropped: "tax_year" | null } {
  const s = (k: string) => {
    const v = one(sp[k]);
    return typeof v === "string" ? v : "";
  };
  let dropped: "tax_year" | null = null;
  const group = isDonorGroup(s("group")) ? (s("group") as DonorGroup) : null;
  const tagRaw = s("tag").toLowerCase();
  const tag = UUID.test(tagRaw) && (!opts.tagIds || opts.tagIds.has(tagRaw)) ? tagRaw : null;
  const s18a = isViewS18a(s("s18a")) ? (s("s18a") as ViewS18a) : null;
  const monthly = s("monthly") === "1";
  const rand = /^\d{1,7}$/.test(s("over")) ? Number(s("over")) : 0;
  let over: DonorView["over"] = rand > 0 ? { cents: rand * 100, period: s("overin") === "tax" ? "tax_year" : "all" } : null;
  if (over?.period === "tax_year" && !opts.taxYear) {
    over = null;
    dropped = "tax_year";
  }
  let sort = parseDonorSort(s("sort"));
  if (sort === "tax_year" && !opts.taxYear) {
    sort = null;
    dropped = "tax_year";
  }
  return { view: { q: safeSearch(s("q")), group, tag, s18a, monthly, over, sort }, dropped };
}

/** The view as address values, in one order (so the same view is always the same address). */
export function viewParams(v: DonorView, opts: { sort?: boolean } = {}): Record<string, string> {
  return {
    ...(v.q ? { q: v.q } : {}),
    ...(v.group ? { group: v.group } : {}),
    ...(v.tag ? { tag: v.tag } : {}),
    ...(v.s18a ? { s18a: v.s18a } : {}),
    ...(v.monthly ? { monthly: "1" } : {}),
    ...(v.over ? { over: String(Math.round(v.over.cents / 100)), ...(v.over.period === "tax_year" ? { overin: "tax" } : {}) } : {}),
    ...(opts.sort !== false && v.sort ? { sort: v.sort } : {}),
  };
}

export const viewQuery = (v: DonorView, opts: { sort?: boolean } = {}) => new URLSearchParams(viewParams(v, opts)).toString();

/** Any filter on (the sort isn't a filter). */
export const filtered = (v: DonorView) => Boolean(v.q || v.group || v.tag || v.s18a || v.monthly || v.over);

/** Imported donors (no gifts through Givezy) only show when nothing but a search or a tag is chosen. */
export const showsImported = (v: DonorView) => !v.group && !v.s18a && !v.monthly && !v.over;

export type ViewFacts = {
  donor_id: string;
  display_name: string;
  email: string | null;
  wants_18a: boolean;
  first_paid_at: string;
  last_paid_at: string;
  donation_count: number;
  total_cents: number;
  /** Given this tax year; null or missing when not known. */
  tax_year_cents?: number | null;
};

export type ViewContext = {
  now: Date;
  lapsedDays: number;
  tagsOf: (donorId: string) => readonly string[];
  monthlyOf: (donorId: string) => string | undefined;
  /** Donors with s18A details missing. */
  missing: ReadonlySet<string> | ReadonlyMap<string, unknown>;
};

/**
 * This tax year's total as the list shows it: never more than the all-time total (review 07/12/2026). The two come from
 * different reads (all time only counts gifts with their checkout details; until migration 20261207000002 runs, this
 * tax year counted every paid gift), so a gift without its details could make "this tax year" the bigger one. Not
 * known stays not known (null).
 */
export function taxYearWithinTotal(taxYearCents: number | null | undefined, totalCents: number): number | null {
  if (taxYearCents === null || taxYearCents === undefined) return null;
  return Math.max(0, Math.min(taxYearCents, totalCents));
}

/** A count for a sentence, with a space between thousands: "5 000". */
export const countText = (n: number) => n.toLocaleString("en-ZA").replace(/[,\u00a0\u202f]/g, " ");

/**
 * "Add to win-back journey" from the Donors list (review 07/12/2026): the win-back journey is for lapsed donors, so only
 * donors in the Lapsed group (no gift in the charity's own lapsed period, `donorGroup`, the same rule as the Lapsed
 * filter and the "Lapsed" email audience) go through; `recent` counts those left out because they gave in that period.
 * Then at most `cap` are taken (in the list's order), and `over` counts the lapsed donors past it, so the page can say so
 * rather than quietly cutting them.
 */
export function winbackFromView<T extends Pick<ViewFacts, "donor_id" | "first_paid_at" | "last_paid_at" | "donation_count">>(
  rows: readonly T[],
  now: Date,
  lapsedDays: number,
  cap: number,
): { ids: string[]; recent: number; over: number } {
  const seen = new Set<string>();
  const lapsed: string[] = [];
  let recent = 0;
  for (const d of rows) {
    const id = d.donor_id.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    if (donorGroup(d, now, lapsedDays) === "lapsed") lapsed.push(id);
    else recent++;
  }
  return { ids: lapsed.slice(0, cap), recent, over: Math.max(0, lapsed.length - cap) };
}

/**
 * What the win-back page says about the donors in a Donors list view that aren't added: those who gave recently, and
 * those past the cap. Empty when there are none.
 */
export function winbackViewNote(r: { recent: number; over: number }, lapsedDays: number, cap: number): string {
  const parts: string[] = [];
  if (r.recent) {
    parts.push(
      `${countText(r.recent)} ${r.recent === 1 ? "donor" : "donors"} in this view gave in the last ${lapsedPeriodText(lapsedDays)}, so ${r.recent === 1 ? "isn't" : "aren't"} added: the win-back journey is for donors who haven't given in a while.`,
    );
  }
  if (r.over) {
    parts.push(
      `We look at ${countText(cap)} donors at a time, so ${countText(r.over)} more lapsed ${r.over === 1 ? "donor" : "donors"} in this view ${r.over === 1 ? "isn't" : "aren't"} included. To add them, narrow your Donors list with a filter (a tag, for example) and choose all again.`,
    );
  }
  return parts.join(" ");
}

/**
 * "Add to win-back journey" from the stopped monthly donors list or a keeping-donors "not since" list: everyone on it
 * is lapsed by what the list is, so the only screen is the cap. The donors on the list (each once, erased ones without
 * an id dropped), or only those of `chosen` (ticked) on it, at most `cap` in the list's order; `over` counts those past
 * it so the page can say so rather than quietly cutting them (07/12/2026, as from the Donors list). The live page and
 * the demo both use this.
 */
export function winbackFromList(ids: readonly (string | null | undefined)[], chosen: readonly unknown[] | undefined, cap: number): { ids: string[]; recent: number; over: number } {
  const picked = chosen ? new Set(chosen.map((x) => String(x).trim().toLowerCase())) : null;
  const all = [...new Set(ids.filter((x): x is string => Boolean(x)).map((x) => x.toLowerCase()))].filter((id) => !picked || picked.has(id));
  return { ids: all.slice(0, cap), recent: 0, over: Math.max(0, all.length - cap) };
}

/**
 * What the win-back page says when the stopped monthly donors list or a keeping-donors list is longer than the cap.
 * These lists have no filter to narrow by, but ticks on a later page of the list are checked on their own, so those
 * donors can be added that way. Empty when nobody is past the cap.
 */
export function winbackListNote(list: "stopped" | "keeping", over: number, cap: number): string {
  if (!over) return "";
  const who = list === "stopped" ? `monthly ${over === 1 ? "donor" : "donors"} who stopped in this period` : `${over === 1 ? "donor" : "donors"} on this list`;
  return `We look at ${countText(cap)} donors at a time, so ${countText(over)} more ${who} ${over === 1 ? "isn't" : "aren't"} included. To add them, tick them on the later pages of the list, after the first ${countText(cap)} donors.`;
}

/** Whether a donor who gave is in the view. */
export function inView(d: ViewFacts, v: DonorView, c: ViewContext): boolean {
  if (v.group && donorGroup(d, c.now, c.lapsedDays) !== v.group) return false;
  if (v.tag && !c.tagsOf(d.donor_id).includes(v.tag)) return false;
  if (v.monthly && c.monthlyOf(d.donor_id) !== "active") return false;
  if (v.s18a === "asked" && !d.wants_18a) return false;
  if (v.s18a === "not_asked" && d.wants_18a) return false;
  if (v.s18a === "details_missing" && !c.missing.has(d.donor_id)) return false;
  if (v.over) {
    const given = v.over.period === "tax_year" ? d.tax_year_cents : d.total_cents;
    // Not known is never "over" anything: the page has already said the tax-year totals aren't there.
    if (given === null || given === undefined || given <= v.over.cents) return false;
  }
  return donorMatches(d, v.q.toLowerCase());
}

/**
 * Which donors a press acts on. "Choose all in this view" is worked out again on the server from the view
 * (`inViewIds`), never from ids the browser sent. Ticked ids count only if they are this charity's donors
 * (`charityIds`, read as the person asking): anything else is dropped without a word, as if never ticked.
 */
export function chosenIds(input: { all: boolean; ids: readonly unknown[] }, inViewIds: readonly string[], charityIds: ReadonlySet<string>): string[] {
  if (input.all) return [...new Set(inViewIds.map((x) => x.toLowerCase()))].filter((x) => charityIds.has(x));
  const out = new Set<string>();
  for (const raw of input.ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim().toLowerCase();
    if (UUID.test(id) && charityIds.has(id)) out.add(id);
  }
  return [...out];
}

/** "R1 000" for the summary and the chip. */
export const overLabel = (o: NonNullable<DonorView["over"]>) => `Gave over ${formatRand(o.cents)}${o.period === "tax_year" ? " this tax year" : ""}`;

/** "and" between the last two: "a, b and c". */
export function andList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The line under the filters: "13 donors gave over R1 000 in all, biggest givers first". `tagName` and `groupLabel`
 * name the chosen tag and group as the charity calls them.
 */
export function viewSummary(count: number, v: DonorView, names: { tagName?: string | null; groupLabel?: string | null } = {}): { lead: string; rest: string } {
  const words = viewWords(v, names, count === 1);
  const order = SORT_PHRASES[v.sort ?? "usual"];
  const lead = `${countText(count)} ${count === 1 ? "donor" : "donors"}`;
  return { lead, rest: words ? `${words}, ${order}` : order };
}

/** The filters in words, as said of the donors: "give monthly and gave over R1 000 in all" (empty with none). */
export function viewWords(v: DonorView, names: { tagName?: string | null; groupLabel?: string | null } = {}, single = false): string {
  const verb = (many: string, oneForm: string) => (single ? oneForm : many);
  const parts: string[] = [];
  if (v.monthly) parts.push(verb("give monthly", "gives monthly"));
  if (v.over) parts.push(`gave over ${formatRand(v.over.cents)} ${v.over.period === "tax_year" ? "this tax year" : "in all"}`);
  if (v.s18a === "details_missing") parts.push(`${verb("have", "has")} s18A details missing`);
  if (v.s18a === "asked") parts.push("asked for an s18A receipt");
  if (v.s18a === "not_asked") parts.push("didn't ask for an s18A receipt");
  if (v.tag) parts.push(`${verb("are", "is")} tagged "${names.tagName ?? "a tag"}"`);
  if (v.group) parts.push(`${verb("are", "is")} in "${names.groupLabel ?? v.group}"`);
  if (v.q) parts.push(`${verb("match", "matches")} "${v.q}"`);
  return andList(parts);
}

/** What a saved list keeps of a view (the sort isn't kept: it's how you look at a list, not who is on it). */
export function segmentFromView(v: DonorView): SegmentFilters {
  return {
    ...(v.group ? { group: v.group } : {}),
    ...(v.tag ? { tag: v.tag } : {}),
    ...(v.q ? { q: v.q } : {}),
    ...(v.monthly ? { monthly: true } : {}),
    ...(v.over ? { over: v.over.cents, ...(v.over.period === "tax_year" ? { overIn: "tax_year" as const } : {}) } : {}),
    ...(v.s18a ? { s18a: v.s18a } : {}),
  };
}

/** A saved list's filters as a view (older lists hold only a group, a tag and a search). */
export function viewFromSegment(f: SegmentFilters, sort: DonorSort | null = null): DonorView {
  return {
    q: typeof f.q === "string" ? f.q : "",
    group: f.group ?? null,
    tag: f.tag ?? null,
    s18a: isViewS18a(f.s18a) ? f.s18a : null,
    monthly: f.monthly === true,
    over: typeof f.over === "number" && f.over > 0 ? { cents: f.over, period: f.overIn === "tax_year" ? "tax_year" : "all" } : null,
    sort,
  };
}
