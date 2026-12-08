/**
 * Admin, Payments: monthly donations held for a dispute, and those whose card charge changed since the donor agreed
 * (07/12/2026). Each shows what the donor actually pays a month (gift + contribution + the agreed card charge); the
 * changed list names the donor so Givezy can ask them, and shows the agreed charge beside today's. Before the agreed
 * charge's migration has run, the held list still loads and the changed list is empty. The changed list compares
 * today's rates live (review 07/12/2026), using the stored flag only when no rates are known. The database and the
 * rates are stand-ins (a made-up 3% rate).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const RATES = { percentPpm: 30_000, fixedCents: 0, vatOnTopPpm: 0 };
let ratesKnown: boolean;
vi.mock("@/lib/donations/card-charge", () => ({
  cardChargeRates: () => (ratesKnown ? RATES : null),
  monthlyCardCharge: (amount: number, contribution: number, covers: boolean) => (covers ? Math.round((amount + contribution) * 0.03) : 0),
}));

const { attentionLine, CHECKED_AT_MOST, donorName, formatCount, loadChargeChanged, loadHeldMonthly } = await import("@/lib/admin/monthly-attention");

let rows: Record<string, unknown>[];
let beforeMigration: boolean;
let otherError: unknown;
const asked: { columns: string; filters: string[] }[] = [];
const db = {
  from: () => ({
    select: (columns: string) => {
      const filters: string[] = [];
      asked.push({ columns, filters });
      let page: [number, number] | null = null;
      const answer = () => {
        if (otherError) return { data: null, error: otherError };
        if (beforeMigration && columns.includes("card_charge_")) return { data: null, error: { code: "42703", message: "column recurring_donations.card_charge_cents does not exist" } };
        return { data: page ? rows.slice(page[0], page[1] + 1) : rows, error: null };
      };
      const q = {
        eq: (c: string, v: unknown) => (filters.push(`${c}=${String(v)}`), q),
        in: (c: string, v: unknown[]) => (filters.push(`${c} in ${v.join(",")}`), q),
        not: (c: string) => (filters.push(`${c} set`), q),
        order: () => q,
        limit: () => q,
        range: (from: number, to: number) => ((page = [from, to]), q),
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => Promise.resolve(answer()).then(resolve, reject),
      };
      return q;
    },
  }),
};

const row = (o: Record<string, unknown> = {}) => ({
  id: "m1",
  status: "active",
  amount_cents: 20_000,
  contribution_cents: 1_000,
  covers_card_charge: true,
  card_charge_cents: 700,
  card_charge_changed_at: "2026-12-15T06:30:00Z",
  paused_at: "2026-12-01T08:00:00Z",
  charities: { name_en: "Meals Fund" },
  donors: { email: "sarah@example.co.za", first_name: "Sarah", last_name: "Dube", donor_type: "individual", organisation_name: null, erased_at: null },
  ...o,
});

beforeEach(() => {
  ratesKnown = true;
  rows = [row()];
  beforeMigration = false;
  otherError = null;
  asked.length = 0;
});

describe("monthly donations held for a dispute", () => {
  it("show what the donor actually pays: gift, contribution and the agreed card charge", async () => {
    expect(await loadHeldMonthly(db as never)).toEqual([{ id: "m1", charity: "Meals Fund", pausedAt: "2026-12-01T08:00:00Z", monthCents: 21_700 }]);
    expect(asked[0].filters).toEqual(["status=paused", "held_reason set"]);
  });
  it("an older one without a saved charge shows today's; one not covering it, none", async () => {
    rows = [row({ card_charge_cents: null }), row({ id: "m2", covers_card_charge: false, card_charge_cents: null })];
    expect((await loadHeldMonthly(db as never)).map((m) => m.monthCents)).toEqual([21_630, 21_000]);
  });
  it("before the migration has run: still listed, with today's charge", async () => {
    beforeMigration = true;
    rows = [row({ card_charge_cents: undefined })];
    expect((await loadHeldMonthly(db as never))[0].monthCents).toBe(21_630);
  });
  it("any other error is not hidden", async () => {
    otherError = { message: "connection lost" };
    await expect(loadHeldMonthly(db as never)).rejects.toEqual({ message: "connection lost" });
  });
});

describe("card charge changed since the donor agreed", () => {
  const listed = async () => (await loadChargeChanged(db as never)).list;
  it("names the donor and the charity, and shows the agreed amount beside today's card charge", async () => {
    expect(await loadChargeChanged(db as never)).toEqual({
      ratesKnown: true,
      mayBeMore: false,
      list: [{ id: "m1", charity: "Meals Fund", donor: "Sarah Dube", email: "sarah@example.co.za", monthCents: 21_700, agreedChargeCents: 700, todayChargeCents: 630, since: "2026-12-15T06:30:00Z" }],
    });
    // Every covered one with a saved charge, active or paused, compared live: not only those the monthly run flagged.
    expect(asked[0].filters).toEqual(["status in active,paused", "covers_card_charge=true", "card_charge_cents set"]);
  });
  it("compares live: a paused one, or one not due since the rates changed (no flag yet), is listed too, after the flagged ones", async () => {
    rows = [row({ id: "m2", card_charge_changed_at: null, paused_at: null }), row()];
    expect((await listed()).map((m) => [m.id, m.since])).toEqual([
      ["m1", "2026-12-15T06:30:00Z"],
      ["m2", null],
    ]);
  });
  it("one that matches today's rates is not listed, even with a flag the monthly run left behind", async () => {
    rows = [row({ card_charge_cents: 630 }), row({ id: "m2", card_charge_cents: 630, card_charge_changed_at: null })];
    expect(await listed()).toEqual([]);
  });
  it("leaves out any not covering the charge or with nothing saved, whatever the read returns", async () => {
    rows = [row({ covers_card_charge: false }), row({ id: "m2", card_charge_cents: null }), row({ id: "m3", status: "cancelled" })];
    expect(await listed()).toEqual([]);
  });
  it("no rates known: only those flagged while they were, without a figure for today's charge", async () => {
    ratesKnown = false;
    rows = [row(), row({ id: "m2", card_charge_changed_at: null })];
    expect(await loadChargeChanged(db as never)).toEqual({
      ratesKnown: false,
      mayBeMore: false,
      list: [{ id: "m1", charity: "Meals Fund", donor: "Sarah Dube", email: "sarah@example.co.za", monthCents: 21_700, agreedChargeCents: 700, todayChargeCents: null, since: "2026-12-15T06:30:00Z" }],
    });
  });
  it("reads every page, not just the first thousand", async () => {
    rows = Array.from({ length: 1_001 }, (_, i) => row({ id: `m${i}`, card_charge_changed_at: null }));
    expect(await listed()).toHaveLength(1_001);
    expect(asked).toHaveLength(2);
  });
  it("stops at its limit and says there may be more, never that the list is complete (review 07/12/2026)", async () => {
    // Exactly at the limit: as far as the read can tell, there may be more.
    rows = Array.from({ length: CHECKED_AT_MOST + 1 }, (_, i) => row({ id: `m${i}`, card_charge_changed_at: null, card_charge_cents: i === 0 ? 700 : 630 }));
    const r = await loadChargeChanged(db as never);
    expect(r.mayBeMore).toBe(true);
    expect(r.list.map((m) => m.id)).toEqual(["m0"]);
    expect(asked).toHaveLength(50);
    // Under the limit: complete.
    asked.length = 0;
    rows = rows.slice(0, CHECKED_AT_MOST - 1);
    expect((await loadChargeChanged(db as never)).mayBeMore).toBe(false);
  });
  it("the line at the top never understates when the list was cut short", () => {
    expect(attentionLine(0, false)).toBe("Nothing is stuck. All payments are settled.");
    expect(attentionLine(1, false)).toBe("1 thing needs a look below.");
    expect(attentionLine(3, true)).toBe("At least 3 things need a look below. Not every monthly donation's card charge was checked.");
    expect(attentionLine(0, true)).toBe("Nothing found, but not every monthly donation's card charge was checked: only the first 50 000. See below.");
    expect(formatCount(1_234_567)).toBe("1 234 567");
  });
  it("is empty before the migration has run, and never hides another error", async () => {
    beforeMigration = true;
    expect(await loadChargeChanged(db as never)).toEqual({ list: [], ratesKnown: true, mayBeMore: false });
    beforeMigration = false;
    otherError = { message: "connection lost" };
    await expect(loadChargeChanged(db as never)).rejects.toEqual({ message: "connection lost" });
  });
  it("an erased donor shows no email; a company shows its name", async () => {
    rows = [row({ donors: { email: "x@example.co.za", first_name: null, last_name: null, donor_type: "individual", erased_at: "2026-12-10T00:00:00Z" } })];
    expect(await listed()).toMatchObject([{ donor: "Erased donor", email: null }]);
    expect(donorName({ donor_type: "company", organisation_name: "Acme Trading", first_name: "Sam" })).toBe("Acme Trading");
    expect(donorName(null)).toBe("Donor");
  });
});
