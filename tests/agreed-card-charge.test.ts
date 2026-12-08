/**
 * The card charge a monthly donor agreed to (Yehuda, 07/12/2026): saved when they agree ("R196 a month"), collected
 * every month, never changed silently when the rates in platform.ts change (the monthly donation is flagged instead),
 * and older monthly donations without a saved charge collected as before. Money to the cent. The database and the
 * provider's rates are stand-ins; the rates are made up for the test, never a real provider's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// The provider's rates "of the day", switchable in a test. Made-up rates (2.9% + R1, VAT on top, the gift only).
const RATES_A = { percentPpm: 29_000, fixedCents: 100, vatOnTopPpm: 150_000, coverGiftOnly: true };
const RATES_B = { percentPpm: 34_000, fixedCents: 150, vatOnTopPpm: 150_000, coverGiftOnly: true };
let ratesToday: typeof RATES_A | null = RATES_A;
vi.mock("@/lib/donations/card-charge", async (importActual) => {
  const real = await importActual<typeof import("@/lib/donations/card-charge")>();
  return { ...real, cardChargeRates: () => ratesToday, monthlyCardCharge: (a: number, c: number, covers: boolean) => real.monthlyCardCharge(a, c, covers, ratesToday) };
});

// The monthly store's own collaborators: none of them is reached by `due` except the database.
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/donations/confirm", () => ({ confirmPayment: async () => "paid" }));
vi.mock("@/lib/donations/charity", () => ({ loadDonatableCharity: async () => null, loadDonatableCharityById: async () => null }));
vi.mock("@/lib/email", () => ({ getEmailTransport: () => ({}) }));
vi.mock("@/lib/gateway", () => ({ getGateway: () => ({ name: "test" }) }));
vi.mock("@/lib/crypto", () => ({ decrypt: (s: string) => `card:${s}`, encrypt: (s: string) => s }));

type Monthly = Record<string, unknown> & { id: string; amount_cents: number };
let monthlies: Monthly[];
/** The database hasn't had migration 20261207000011 yet: asking for its columns is refused. */
let beforeMigration: boolean;
let updates: { id: unknown; patch: Record<string, unknown> }[];
let inserts: Record<string, unknown>[];
/** The filters each collection claim (setting last_attempt_at) was guarded on. */
let claims: Record<string, unknown>[];
const missing = { code: "42703", message: "column recurring_donations.card_charge_cents does not exist" };

const fakeDb = {
  from: (table: string) => {
    let columns = "";
    let patch: Record<string, unknown> | null = null;
    const f: Record<string, unknown> = {};
    const q: Record<string, unknown> = {
      select: (c: string) => ((columns = c), q),
      update: (p: Record<string, unknown>) => ((patch = p), q),
      insert: async (row: Record<string, unknown>) => {
        if (beforeMigration && "card_charge_cents" in row) return { error: { code: "PGRST204", message: "Could not find the 'card_charge_cents' column of 'recurring_donations' in the schema cache" } };
        inserts.push(row);
        return { error: null };
      },
      eq: (c: string, v: unknown) => ((f[c] = v), q),
      is: (c: string, v: unknown) => ((f[`is ${c}`] = v), q),
      neq: () => q,
      not: () => q,
      lte: () => q,
      gte: () => q,
      or: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: table === "donation_checkout_details" ? { email: "donor@example.co.za" } : null, error: null }),
      then: (ok: (v: unknown) => unknown) => {
        if (table === "recurring_donations" && patch && "last_attempt_at" in patch) {
          claims.push({ ...f });
          return Promise.resolve({ data: [{ id: f.id }], error: null }).then(ok);
        }
        if (table === "recurring_donations" && patch) {
          updates.push({ id: f.id, patch });
          return Promise.resolve({ data: null, error: null }).then(ok);
        }
        if (table === "recurring_donations" && columns.startsWith("id, amount_cents")) {
          if (beforeMigration && columns.includes("card_charge_cents")) return Promise.resolve({ data: null, error: missing }).then(ok);
          const rows = monthlies.map((m) => (beforeMigration ? Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith("card_charge_"))) : m));
          return Promise.resolve({ data: rows, error: null }).then(ok);
        }
        // Other-provider check and its audit lookup: nothing to report here.
        return Promise.resolve({ data: [], error: null }).then(ok);
      },
    };
    return q;
  },
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb }));

const { agreedMonthlyCardCharge, cardChargeToCover, savedCardChargeCents } = await import("@/lib/fees");
const { chargeChangedNow, chargeFlagPatch, insertMonthlyWithAgreedCharge, monthlyChargeOf } = await import("@/lib/donations/agreed-card-charge");
const { supabaseMonthlyStore } = await import("@/lib/donations/monthly-store");
const { cardChargeChangedWords } = await import("@/lib/donations/monthly-reasons");

const NOW = new Date("2026-12-15T06:30:00Z");
// R180 a month to the charity, R10 to Givezy, covering the card charge. On rates A the charge on R180 is R7.40.
const AGREED_A = cardChargeToCover(18_000, RATES_A);
const monthly = (o: Record<string, unknown> = {}): Monthly => ({
  id: "6f52c335-dd9e-4ee2-8843-7eee93fceb76",
  amount_cents: 18_000,
  contribution_cents: 1_000,
  covers_card_charge: true,
  card_charge_cents: AGREED_A,
  card_charge_changed_at: null,
  charge_day: 15,
  authorization_encrypted: "enc",
  card_last4: "4081",
  last_paid_period: "2026-11",
  attempt_period: null,
  failed_attempts: 0,
  next_charge_at: "2026-12-15T04:00:00Z",
  first_donation_id: "00000000-0000-4000-8000-000000000001",
  charities: { id: "charity-meals", name_en: "Meals Fund" },
  ...o,
});

beforeEach(() => {
  ratesToday = RATES_A;
  beforeMigration = false;
  monthlies = [];
  updates = [];
  inserts = [];
  claims = [];
});

describe("the agreed card charge, worked out (shared with the app)", () => {
  it("the saved charge is what each month collects", () => {
    expect(AGREED_A).toBe(740);
    expect(agreedMonthlyCardCharge(731, true, 731)).toEqual({ cents: 731, rateChanged: false });
  });
  it("a change of rates doesn't change the amount, and says the rates changed (up or down)", () => {
    expect(agreedMonthlyCardCharge(850, true, 731)).toEqual({ cents: 731, rateChanged: true });
    expect(agreedMonthlyCardCharge(600, true, 731)).toEqual({ cents: 731, rateChanged: true });
  });
  it("no rates known today (none set, or another gateway's): the agreed amount, and never 'changed' (review 07/12/2026)", () => {
    expect(agreedMonthlyCardCharge(null, true, 731)).toEqual({ cents: 731, rateChanged: false });
    // An older one with nothing saved: none, as before (no rate is ever guessed).
    expect(agreedMonthlyCardCharge(null, true, null)).toEqual({ cents: 0, rateChanged: false });
    expect(agreedMonthlyCardCharge(null, false, 731)).toEqual({ cents: 0, rateChanged: false });
  });
  it("an older monthly donation without a saved charge collects today's, as before", () => {
    for (const none of [null, undefined, "", "abc", -5, 7.5]) expect(agreedMonthlyCardCharge(850, true, none)).toEqual({ cents: 850, rateChanged: false });
  });
  it("a donor who doesn't cover the charge pays none, whatever is saved", () => {
    expect(agreedMonthlyCardCharge(0, false, null)).toEqual({ cents: 0, rateChanged: false });
    expect(agreedMonthlyCardCharge(850, false, 731)).toEqual({ cents: 0, rateChanged: false });
  });
  it("reads a saved charge from the database as whole cents only", () => {
    expect(savedCardChargeCents(731)).toBe(731);
    expect(savedCardChargeCents("731")).toBe(731);
    expect(savedCardChargeCents(0)).toBe(0);
    expect(savedCardChargeCents("7.31")).toBeNull();
    expect(savedCardChargeCents(null)).toBeNull();
  });
});

describe("a monthly donation's card charge from its row", () => {
  it("saved: the agreed amount; today's rates changed: still the agreed amount, flagged", () => {
    expect(monthlyChargeOf(monthly())).toEqual({ cents: AGREED_A, rateChanged: false, ratesKnown: true });
    ratesToday = RATES_B;
    const todayB = cardChargeToCover(18_000, RATES_B);
    expect(todayB).not.toBe(AGREED_A);
    expect(monthlyChargeOf(monthly())).toEqual({ cents: AGREED_A, rateChanged: true, ratesKnown: true });
  });
  it("older (nothing saved): today's charge, which follows the rates as before", () => {
    expect(monthlyChargeOf(monthly({ card_charge_cents: null }))).toEqual({ cents: AGREED_A, rateChanged: false, ratesKnown: true });
    ratesToday = RATES_B;
    expect(monthlyChargeOf(monthly({ card_charge_cents: undefined }))).toEqual({ cents: cardChargeToCover(18_000, RATES_B), rateChanged: false, ratesKnown: true });
  });
  it("not covering the charge: none", () => {
    expect(monthlyChargeOf(monthly({ covers_card_charge: false, card_charge_cents: null }))).toEqual({ cents: 0, rateChanged: false, ratesKnown: true });
  });
  it("the flag is set once when the rates change, and cleared when they match again", () => {
    expect(chargeFlagPatch(true, null, NOW)).toEqual({ card_charge_changed_at: NOW.toISOString() });
    expect(chargeFlagPatch(true, "2026-12-01T00:00:00Z", NOW)).toBeNull();
    expect(chargeFlagPatch(false, "2026-12-01T00:00:00Z", NOW)).toEqual({ card_charge_changed_at: null });
    expect(chargeFlagPatch(false, null, NOW)).toBeNull();
     // No rates known: nothing could be compared, so the flag is neither set nor cleared.
    expect(chargeFlagPatch(false, "2026-12-01T00:00:00Z", NOW, false)).toBeNull();
    expect(chargeFlagPatch(true, null, NOW, false)).toBeNull();
  });
  it("no rates known today: the agreed amount, not 'changed'; nothing saved and none known: none", () => {
    ratesToday = null;
    expect(monthlyChargeOf(monthly())).toEqual({ cents: AGREED_A, rateChanged: false, ratesKnown: false });
    expect(monthlyChargeOf(monthly({ card_charge_cents: null }))).toEqual({ cents: 0, rateChanged: false, ratesKnown: false });
  });
  it("shown as changed: today's rates when known (a flag the run left behind doesn't count); without rates, the earlier flag", () => {
    expect(chargeChangedNow(monthly())).toBe(false);
    expect(chargeChangedNow(monthly({ card_charge_changed_at: "2026-12-01T00:00:00Z" }))).toBe(false);
    ratesToday = RATES_B;
    expect(chargeChangedNow(monthly())).toBe(true);
    ratesToday = null;
    expect(chargeChangedNow(monthly())).toBe(false);
    expect(chargeChangedNow(monthly({ card_charge_changed_at: "2026-12-01T00:00:00Z" }))).toBe(true);
    expect(chargeChangedNow(monthly({ covers_card_charge: false, card_charge_changed_at: "2026-12-01T00:00:00Z" }))).toBe(false);
  });
});

describe("the monthly collection (the store's list of what is due)", () => {
  const due = async () => (await supabaseMonthlyStore().due(NOW, 10)).rows;

  it("collects the saved charge: gift + contribution + agreed charge", async () => {
    monthlies = [monthly()];
    const [r] = await due();
    expect(r.cardChargeCents).toBe(AGREED_A);
    expect(r.amountCents + r.contributionCents + (r.cardChargeCents ?? 0)).toBe(18_000 + 1_000 + 740);
    expect(updates).toEqual([]);
  });

  it("carries the charity's id, which the collection uses to find it again (never its web address, 08/12/2026)", async () => {
    monthlies = [monthly()];
    const [r] = await due();
    expect(r.charityId).toBe("charity-meals");
    expect(r).not.toHaveProperty("charitySlug");
  });

  it("a change of rates doesn't change what is collected; the flag is left to the hourly card charge check, which emails when it sets it", async () => {
    monthlies = [monthly()];
    ratesToday = RATES_B;
    const [r] = await due();
    expect(r.cardChargeCents).toBe(AGREED_A);
    // Not set here (07/12/2026): setting it is the hourly check's claim to email the donor (card-charge-sweep.ts).
    expect(updates).toEqual([]);
    // Already flagged: nothing more written. Rates back as agreed: the flag is cleared.
    updates = [];
    monthlies = [monthly({ card_charge_changed_at: "2026-12-01T00:00:00Z" })];
    await due();
    expect(updates).toEqual([]);
    ratesToday = RATES_A;
    await due();
    expect(updates).toEqual([{ id: monthlies[0].id, patch: { card_charge_changed_at: null } }]);
  });

  it("no rates known today: the agreed amount is collected, and the flag is left as it is (neither set nor cleared)", async () => {
    ratesToday = null;
    monthlies = [monthly()];
    expect((await due())[0].cardChargeCents).toBe(AGREED_A);
    monthlies = [monthly({ card_charge_changed_at: "2026-12-01T00:00:00Z" })];
    expect((await due())[0].cardChargeCents).toBe(AGREED_A);
    expect(updates).toEqual([]);
  });

  it("an older monthly donation (nothing saved) collects today's charge and is never flagged", async () => {
    monthlies = [monthly({ card_charge_cents: null })];
    ratesToday = RATES_B;
    const [r] = await due();
    expect(r.cardChargeCents).toBe(cardChargeToCover(18_000, RATES_B));
    expect(updates).toEqual([]);
  });

  it("a donor who doesn't cover the charge is unaffected", async () => {
    monthlies = [monthly({ covers_card_charge: false, card_charge_cents: null })];
    ratesToday = RATES_B;
    const [r] = await due();
    expect(r.cardChargeCents).toBe(0);
    expect(updates).toEqual([]);
  });

  it("claims a donation only with the card charge choice it was listed with, so an answer in between waits for the next run", async () => {
    monthlies = [monthly()];
    const store = supabaseMonthlyStore();
    await store.due(NOW, 10);
    await store.claim(monthlies[0].id, NOW);
    expect(claims).toEqual([expect.objectContaining({ id: monthlies[0].id, status: "active", covers_card_charge: true, card_charge_cents: String(AGREED_A) })]);
    // Nothing saved (an older one): guarded on "still nothing saved".
    claims = [];
    monthlies = [monthly({ card_charge_cents: null })];
    const older = supabaseMonthlyStore();
    await older.due(NOW, 10);
    await older.claim(monthlies[0].id, NOW);
    expect(claims[0]).toMatchObject({ covers_card_charge: true, "is card_charge_cents": null });
    expect(claims[0]).not.toHaveProperty("card_charge_cents");
  });

  it("before the migration has run, the claim adds no card charge guard (there are no columns to guard on)", async () => {
    beforeMigration = true;
    monthlies = [monthly()];
    const store = supabaseMonthlyStore();
    await store.due(NOW, 10);
    await store.claim(monthlies[0].id, NOW);
    expect(claims).toHaveLength(1);
    expect(Object.keys(claims[0]).filter((k) => k.includes("card_charge"))).toEqual([]);
  });

  it("before the migration has run: read without the columns, today's charge as before, nothing written", async () => {
    beforeMigration = true;
    monthlies = [monthly()];
    ratesToday = RATES_B;
    const [r] = await due();
    expect(r.cardChargeCents).toBe(cardChargeToCover(18_000, RATES_B));
    expect(updates).toEqual([]);
  });
});

describe("saving the charge when the donor agrees", () => {
  const row = { id: "r1", amount_cents: 18_000, contribution_cents: 1_000, covers_card_charge: true };

  it("saves the card charge the donor saw, in cents", async () => {
    expect((await insertMonthlyWithAgreedCharge(fakeDb as never, row, 731)).error).toBeNull();
    expect(inserts).toEqual([{ ...row, card_charge_cents: 731 }]);
  });
  it("not covering: nothing saved", async () => {
    await insertMonthlyWithAgreedCharge(fakeDb as never, { id: "r2", amount_cents: 18_000 }, 0);
    expect(inserts).toEqual([{ id: "r2", amount_cents: 18_000 }]);
  });
  it("before the migration has run: the monthly donation is still saved, without it", async () => {
    beforeMigration = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await insertMonthlyWithAgreedCharge(fakeDb as never, row, 731)).error).toBeNull();
    expect(inserts).toEqual([row]);
  });
  it("never saves part of a cent", async () => {
    await expect(insertMonthlyWithAgreedCharge(fakeDb as never, row, 7.31)).rejects.toThrow(/whole cents/);
  });
});

describe("the words on the donor's account page", () => {
  it("say plainly that the agreed amount is still collected", () => {
    expect(cardChargeChangedWords("R197.40")).toBe(
      "The card charge has changed since you agreed to R197.40 a month. We still collect R197.40 a month, as you agreed, and Givezy will ask you before that changes.",
    );
    expect(cardChargeChangedWords(null)).not.toMatch(/R\d/);
    expect(cardChargeChangedWords("R197.40")).not.toContain("!");
  });
});

describe("telling a missing column from any other error", async () => {
  const { isMissingColumnError } = await import("@/lib/donations/agreed-card-charge");
  it("only a 'no such column' answer that names this change's columns counts", () => {
    expect(isMissingColumnError({ code: "42703", message: "column recurring_donations.card_charge_cents does not exist" })).toBe(true);
    expect(isMissingColumnError({ code: "PGRST204", message: "Could not find the 'card_charge_cents' column of 'recurring_donations' in the schema cache" })).toBe(true);
    expect(isMissingColumnError({ message: "column recurring_donations.card_charge_changed_at does not exist" })).toBe(true);
    // Another column missing, or anything else, is not hidden.
    expect(isMissingColumnError({ code: "42703", message: "column recurring_donations.held_reason does not exist" })).toBe(false);
    expect(isMissingColumnError({ code: "PGRST204", message: "Could not find the 'dedication_kind' column" })).toBe(false);
    expect(isMissingColumnError({ message: "Failed to fetch" })).toBe(false);
    expect(isMissingColumnError(null)).toBe(false);
  });
});
