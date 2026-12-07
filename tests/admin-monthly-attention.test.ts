/**
 * Admin, Payments: monthly donations held for a dispute, and those whose card charge changed since the donor agreed
 * (07/12/2026). Each shows what the donor actually pays a month (gift + contribution + the agreed card charge); the
 * changed list names the donor so Givezy can ask them, and shows the agreed charge beside today's. Before the agreed
 * charge's migration has run, the held list still loads and the changed list is empty. The database and the rates are
 * stand-ins (a made-up 3% rate).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/donations/card-charge", () => ({
  monthlyCardCharge: (amount: number, contribution: number, covers: boolean) => (covers ? Math.round((amount + contribution) * 0.03) : 0),
}));

const { donorName, loadChargeChanged, loadHeldMonthly } = await import("@/lib/admin/monthly-attention");

let rows: Record<string, unknown>[];
let beforeMigration: boolean;
let otherError: unknown;
const asked: { columns: string; filters: string[] }[] = [];
const db = {
  from: () => ({
    select: (columns: string) => {
      const filters: string[] = [];
      asked.push({ columns, filters });
      const q = {
        eq: (c: string, v: unknown) => (filters.push(`${c}=${String(v)}`), q),
        in: (c: string, v: unknown[]) => (filters.push(`${c} in ${v.join(",")}`), q),
        not: (c: string) => (filters.push(`${c} set`), q),
        order: () => q,
        limit: async () => {
          if (otherError) return { data: null, error: otherError };
          if (beforeMigration && columns.includes("card_charge_")) return { data: null, error: { code: "42703", message: "column recurring_donations.card_charge_cents does not exist" } };
          return { data: rows, error: null };
        },
      };
      return q;
    },
  }),
};

const row = (o: Record<string, unknown> = {}) => ({
  id: "m1",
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
  it("names the donor and the charity, and shows the agreed amount beside today's card charge", async () => {
    expect(await loadChargeChanged(db as never)).toEqual([
      { id: "m1", charity: "Meals Fund", donor: "Sarah Dube", email: "sarah@example.co.za", monthCents: 21_700, agreedChargeCents: 700, todayChargeCents: 630, since: "2026-12-15T06:30:00Z" },
    ]);
    expect(asked[0].filters).toEqual(["status in active,paused", "card_charge_changed_at set"]);
  });
  it("is empty before the migration has run, and never hides another error", async () => {
    beforeMigration = true;
    expect(await loadChargeChanged(db as never)).toEqual([]);
    beforeMigration = false;
    otherError = { message: "connection lost" };
    await expect(loadChargeChanged(db as never)).rejects.toEqual({ message: "connection lost" });
  });
  it("an erased donor shows no email; a company shows its name", async () => {
    rows = [row({ donors: { email: "x@example.co.za", first_name: null, last_name: null, donor_type: "individual", erased_at: "2026-12-10T00:00:00Z" } })];
    expect(await loadChargeChanged(db as never)).toMatchObject([{ donor: "Erased donor", email: null }]);
    expect(donorName({ donor_type: "company", organisation_name: "Acme Trading", first_name: "Sam" })).toBe("Acme Trading");
    expect(donorName(null)).toBe("Donor");
  });
});
