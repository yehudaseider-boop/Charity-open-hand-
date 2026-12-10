/** The app's mapping from the donor's own database rows to what the Giving and Receipts screens show. */
import { describe, expect, it } from "vitest";
import { cleanCode, countsTowardsReceipts, fromCache, givingLoadState, isMissingColumn, looksLikeEmail, newArrivals, seenFrom, toCache, toGifts, toReceipts, toRecurring, type DonationRow } from "../apps/mobile/src/lib/live-giving";

const charity = { slug: "meals", name_en: "Meals Fund" };
const row = (o: Partial<DonationRow>): DonationRow => ({
  id: "d1", paid_at: "2026-10-01T08:00:00Z", status: "paid", amount_cents: "18000", wants_18a: true, recurring_id: null, charities: charity, ...o,
});

describe("toGifts", () => {
  it("counts paid donations only, with the donor's own label (old fixed choices show no label)", () => {
    const gifts = toGifts(
      [row({ id: "a" }), row({ id: "b", status: "refunded" }), row({ id: "c", status: "pending", paid_at: null }), row({ id: "d", amount_cents: 5000, recurring_id: "r1", charities: [charity] }), row({ id: "e" })],
      [{ donation_id: "a", kind: "chomesh", label: null }, { donation_id: "e", kind: null, label: "Work giving" }],
    );
    expect(gifts.map((g) => g.id).sort()).toEqual(["a", "d", "e"]);
    expect(gifts.find((g) => g.id === "a")).toMatchObject({ cents: 18_000, label: null, charityName: "Meals Fund", charitySlug: "meals", monthly: false, with18a: true });
    expect(gifts.find((g) => g.id === "e")?.label).toBe("Work giving");
    // No label: none is made up.
    expect(gifts.find((g) => g.id === "d")).toMatchObject({ label: null, monthly: true, cents: 5_000 });
  });

  it("counts what is left after part refunds, and drops a gift refunded in full in parts (20/11/2026)", () => {
    const gifts = toGifts(
      [row({ id: "a", amount_cents: "100000", refunded_cents: "40000" }), row({ id: "b", amount_cents: 50_000, refunded_cents: 50_000 }), row({ id: "c", refunded_cents: null })],
      [],
    );
    expect(gifts.map((g) => [g.id, g.cents]).sort()).toEqual([["a", 60_000], ["c", 18_000]]);
  });

  it("a gift held off s18A receipts (a dispute, a refund being reviewed) doesn't count towards them", () => {
    const [held, free] = toGifts([row({ id: "h", receipt_hold: "dispute open", paid_at: "2026-10-02T08:00:00Z" }), row({ id: "f", receipt_hold: null })], []);
    expect(held).toMatchObject({ id: "h", receiptHeld: true });
    expect(free.receiptHeld).toBeUndefined();
    expect(countsTowardsReceipts(held, new Set())).toBe(false);
    expect(countsTowardsReceipts(free, new Set())).toBe(true);
  });

  it("puts the newest first", () => {
    const gifts = toGifts([row({ id: "old", paid_at: "2026-01-01T08:00:00Z" }), row({ id: "new", paid_at: "2026-09-01T08:00:00Z" })], []);
    expect(gifts.map((g) => g.id)).toEqual(["new", "old"]);
  });
});

describe("toRecurring and toReceipts", () => {
  it("shows active and paused monthly donations, and issued receipts with withdrawn ones marked", () => {
    const rec = toRecurring([
      { id: "r1", amount_cents: 50_000, status: "active", next_charge_at: "2026-11-01T00:00:00Z", charities: charity },
      { id: "r2", amount_cents: 1_000, status: "cancelled", next_charge_at: null, charities: charity },
      { id: "r3", amount_cents: 2_000, status: "paused", next_charge_at: null, charities: null },
    ]);
    expect(rec.map((r) => r.id)).toEqual(["r1", "r3"]);
    expect(rec[1].nextDate).toBeNull();
    const rcp = toReceipts([
      { id: "x", tax_year: 2026, amount_cents: "100000", issued_at: "2026-03-09T00:00:00Z", status: "issued", reference: "NMF-2026-0001", charity_name: "Meals NPC" },
      { id: "y", tax_year: 2026, amount_cents: "5000", issued_at: "2026-03-09T00:00:00Z", status: "void", reference: "NMF-2026-0002", charity_name: "Meals NPC" },
    ]);
    expect(rcp).toHaveLength(2);
    expect(rcp[0]).toMatchObject({ cents: 100_000, number: "NMF-2026-0001", charityName: "Meals NPC" });
    expect(rcp[0].withdrawn).toBeUndefined();
    // A withdrawn receipt stays in the list, marked, as on the website (10/12/2026).
    expect(rcp[1]).toMatchObject({ number: "NMF-2026-0002", withdrawn: true });
    // And survives the saved copy for offline.
    const live = { gifts: [], recurring: [], receipts: rcp, elsewhere: [], loadedAt: new Date("2026-12-10T10:00:00Z") };
    expect(fromCache(toCache(live as never))?.receipts.map((r) => r.withdrawn ?? false)).toEqual([false, true]);
  });
});

describe("sign-in helpers", () => {
  it("checks the email and the 6-digit code", () => {
    expect(looksLikeEmail(" sarah@example.co.za ")).toBe(true);
    expect(looksLikeEmail("sarah@")).toBe(false);
    expect(cleanCode("123 456")).toBe("123456");
    expect(cleanCode("12345")).toBeNull();
    // Supabase sends 6 to 10 digits depending on the project's setting; the test project sent 8 (18/11/2026).
    expect(cleanCode("12345678")).toBe("12345678");
    expect(cleanCode("1234 5678")).toBe("12345678");
    expect(cleanCode("1234-5678")).toBe("12345678");
    expect(cleanCode("1234567890")).toBe("1234567890");
    expect(cleanCode("12345678901")).toBeNull();
    expect(cleanCode("12a456")).toBeNull();
  });
});

import { cleanIncome, dateToIso, incomeBetween, parseDdMmYyyy, toElsewhere } from "../apps/mobile/src/lib/ledger";

describe("typed dates", () => {
  const today = "2026-10-09";
  it("accepts real dates up to today, in dd/mm/yyyy", () => {
    expect(parseDdMmYyyy("09/10/2026", today)).toBe("2026-10-09");
    expect(parseDdMmYyyy("1/2/2026", today)).toBe("2026-02-01");
    expect(parseDdMmYyyy(" 31-12-2025 ", today)).toBe("2025-12-31");
  });
  it("refuses impossible, future and badly formed dates", () => {
    for (const bad of ["31/02/2026", "10/10/2026", "09/10/2027", "2026-10-09", "9/10/26", "00/10/2026", "29/02/2027", "01/01/1999", ""]) {
      expect(parseDdMmYyyy(bad, today)).toBeNull();
    }
    expect(parseDdMmYyyy("29/02/2028", "2028-12-31")).toBe("2028-02-29");
  });
  it("writes a local date without shifting the day", () => {
    expect(dateToIso(new Date(2026, 0, 1))).toBe("2026-01-01");
  });
});

describe("income", () => {
  it("drops damaged entries and sorts newest first", () => {
    const out = cleanIncome([
      { id: "a", date: "2026-09-01", cents: 2_500_000, note: "Sept" },
      { id: "b", date: "2026-10-01", cents: 2_500_000, note: "Oct" },
      { id: "c", date: "bad", cents: 1, note: "" },
      { id: "d", date: "2026-10-02", cents: 1.5, note: "" },
      { id: "e", date: "2026-10-02", cents: -5, note: "" },
      null,
    ]);
    expect(out.map((e) => e.id)).toEqual(["b", "a"]);
    expect(cleanIncome("nonsense")).toEqual([]);
  });

  it("adds up income in a period, inclusive of both ends", () => {
    const entries = cleanIncome([
      { id: "1", date: "2026-10-01", cents: 2_500_000, note: "" },
      { id: "2", date: "2026-10-31", cents: 100_000, note: "" },
      { id: "3", date: "2026-11-01", cents: 999, note: "" },
      { id: "4", date: "2026-09-30", cents: 999, note: "" },
    ]);
    expect(incomeBetween(entries, "2026-10-01", "2026-10-31")).toBe(2_600_000);
  });

});

describe("giving made elsewhere", () => {
  it("keeps the donor's own label; old fixed choices and anything else show none", () => {
    const out = toElsewhere([
      { id: "a", entry_date: "2026-06-10", recipient_text: "School fun run (cash)", amount_cents: "72000", kind: "maaser" },
      { id: "b", entry_date: "2026-07-01", recipient_text: "Other", amount_cents: 5000, kind: "gift" },
      { id: "c", entry_date: "2026-08-01", recipient_text: "Collection box", amount_cents: 1800, label: "Family" },
    ]);
    expect(out.map((e) => [e.id, e.label])).toEqual([["c", "Family"], ["b", null], ["a", null]]);
    expect(out[2]).toMatchObject({ cents: 72_000, recipient: "School fun run (cash)" });
    expect(out[2].date.getFullYear()).toBe(2026);
    expect(out[2].date.getDate()).toBe(10);
  });
});

describe("monthly donations waiting for the payment provider", () => {
  it("shows a cancelled one only until the provider has stopped it", () => {
    const rows = toRecurring([
      { id: "r1", amount_cents: 100, status: "cancelled", needs_gateway_sync: true, next_charge_at: null, charities: charity },
      { id: "r2", amount_cents: 100, status: "cancelled", needs_gateway_sync: false, next_charge_at: null, charities: charity },
      { id: "r3", amount_cents: 100, status: "paused", needs_gateway_sync: true, next_charge_at: null, charities: charity },
    ]);
    expect(rows.map((r) => [r.id, r.syncing])).toEqual([["r1", true], ["r3", true]]);
  });
});

import { glossary } from "../src/lib/glossary";

describe("glossary", () => {
  it("explains every term in plain sentences, with no guessed tax figures", () => {
    for (const [key, entry] of Object.entries(glossary)) {
      expect(entry.title, key).toBeTruthy();
      expect(entry.body.length, key).toBeGreaterThan(0);
      for (const p of entry.body) {
        expect(p.trim().endsWith("."), `${key}: ${p}`).toBe(true);
        expect(p, key).not.toMatch(/\d+%/); // limits come from SARS, never typed in here
        expect(p, key).not.toMatch(/—/);
      }
    }
  });
});


describe("thanking for new donations", () => {
  const g = (id: string, day: number) => toGifts([row({ id, paid_at: `2026-10-${String(day).padStart(2, "0")}T08:00:00Z` })], [])[0];

  it("celebrates nothing the first time, so history isn't treated as new", () => {
    expect(newArrivals([g("a", 1), g("b", 2)], null)).toEqual([]);
  });

  it("finds only donations that arrived since last time, oldest first", () => {
    const seen = seenFrom([g("a", 1), g("b", 2)]);
    expect(newArrivals([g("a", 1), g("b", 2), g("d", 5), g("c", 4)], seen).map((x) => x.id)).toEqual(["c", "d"]);
    expect(newArrivals([g("a", 1), g("b", 2)], seen)).toEqual([]);
  });

  it("remembers only the newest 200, without re-thanking older ones", () => {
    const many = Array.from({ length: 250 }, (_, i) => g(`x${i}`, 1 + (i % 28)));
    const seen = seenFrom(many);
    expect(seen.ids).toHaveLength(200);
    expect(newArrivals(many, seen)).toEqual([]);
  });

  it("carries the charity's own thank-you note", () => {
    const [gift] = toGifts([row({ charities: { slug: "m", name_en: "Meals Fund", thank_you_en: "Thank you from all of us." } })], []);
    expect(gift.thankYou).toBe("Thank you from all of us.");
  });

  it("cleans the note as the website does, and leaves out one with a web address", () => {
    const [clean] = toGifts([row({ charities: { slug: "m", name_en: "Meals Fund", thank_you_en: "  Thank you​ from us.\r\n\r\n\r\n\r\nTruly.  " } })], []);
    expect(clean.thankYou).toBe("Thank you from us.\n\nTruly.");
    const [linked] = toGifts([row({ charities: { slug: "m", name_en: "Meals Fund", thank_you_en: "Thank you. See www.example.org" } })], []);
    expect(linked.thankYou).toBeUndefined();
    const [blank] = toGifts([row({ charities: { slug: "m", name_en: "Meals Fund", thank_you_en: "   " } })], []);
    expect(blank.thankYou).toBeUndefined();
  });
});

describe("giving saved on the phone for offline use", () => {
  const live = {
    gifts: [{ id: "a", date: new Date("2026-09-01T08:00:00Z"), charitySlug: "meals", charityName: "Meals Fund", cents: 18000, monthly: false, with18a: true, label: "Work giving" as string | null, thankYou: "Thank you" }],
    recurring: [{ id: "r", charitySlug: "meals", charityName: "Meals Fund", cents: 5000, nextDate: null, status: "paused" as const, syncing: true }],
    receipts: [{ id: "x", taxYear: 2027, charityName: "Meals Fund", number: "MF-1", cents: 18000, issued: new Date("2026-09-02T08:00:00Z") }],
    elsewhere: [{ id: "e", date: new Date("2026-08-01T00:00:00Z"), recipient: "Collection box", cents: 3600, label: null as string | null }],
    loadedAt: new Date("2026-09-03T10:15:00Z"),
  };

  it("keeps a gift's hold off s18A receipts", () => {
    const held = { ...live, gifts: [{ ...live.gifts[0], receiptHeld: true }] };
    expect(fromCache(toCache(held))?.gifts[0].receiptHeld).toBe(true);
  });

  it("offline, a monthly donation Givezy paused still says so (never the day's charge offer)", () => {
    const held = { ...live, recurring: [{ ...live.recurring[0], heldByGivezy: true, cardChargeChanged: true, chargeOffer: { newCents: 1, withoutCents: 1 } }] };
    const back = fromCache(toCache(held as typeof live))?.recurring[0] as Record<string, unknown>;
    expect(back.heldByGivezy).toBe(true);
    expect(back.cardChargeChanged).toBe(true);
    expect(back.chargeOffer).toBeUndefined();
  });

  it("comes back exactly as it went in, dates included", () => {
    // Thank-you notes aren't kept in the saved copy (they're only shown for new donations).
    const gift: Partial<(typeof live.gifts)[0]> = { ...live.gifts[0] };
    delete gift.thankYou;
    expect(fromCache(toCache(live))).toEqual({ ...live, gifts: [gift] });
  });

  it("treats anything missing, old or tampered with as no cache", () => {
    expect(fromCache(null)).toBeNull();
    expect(fromCache("not json")).toBeNull();
    expect(fromCache(JSON.stringify({ ...JSON.parse(toCache(live)), v: 0 }))).toBeNull();
    // A copy saved before part refunds counted (version 2: whole gifts) is not used (20/11/2026).
    expect(fromCache(JSON.stringify({ ...JSON.parse(toCache(live)), v: 2 }))).toBeNull();
    const bad = JSON.parse(toCache(live));
    bad.gifts[0].cents = 180.5;
    expect(fromCache(JSON.stringify(bad))).toBeNull();
    const badDate = JSON.parse(toCache(live));
    badDate.receipts[0].issued = "yesterday";
    expect(fromCache(JSON.stringify(badDate))).toBeNull();
  });
});

describe("saved copy size", () => {
  it("keeps the newest 500 donations", () => {
    const many = Array.from({ length: 600 }, (_, i) => ({ id: `g${i}`, date: new Date(2026, 0, 1, 0, i), charitySlug: "m", charityName: "M", cents: 100, monthly: false, with18a: false, label: null }));
    const back = fromCache(toCache({ gifts: many, recurring: [], receipts: [], elsewhere: [], loadedAt: new Date() }))!;
    expect(back.gifts).toHaveLength(500);
    expect(back.gifts[0].id).toBe("g599");
  });
});

describe("monthly donations (collected by our own job)", () => {
  it("keeps the monthly gift and the contribution to Givezy apart, as the charity sees them", () => {
    const [r] = toRecurring([{ id: "r1", amount_cents: 18_000, contribution_cents: "2000", status: "active", next_charge_at: "2026-11-15T06:00:00Z", charities: charity }]);
    expect(r.cents).toBe(18_000);
    expect(r.contributionCents).toBe(2_000);
  });

  it("an older row with no contribution still shows its amount", () => {
    const [r] = toRecurring([{ id: "r1", amount_cents: 18_000, status: "active", next_charge_at: null, charities: charity }]);
    expect(r.cents).toBe(18_000);
  });

  it("a monthly donation that stopped after failed attempts stays visible, and one still waiting for its first payment does not", () => {
    const rows = toRecurring([
      { id: "f", amount_cents: 100, status: "failed", next_charge_at: null, charities: charity },
      { id: "p", amount_cents: 100, status: "pending", next_charge_at: null, charities: charity },
    ]);
    expect(rows.map((r) => [r.id, r.status])).toEqual([["f", "failed"]]);
  });

  it("a failed one survives being saved for offline use", () => {
    const cached = toCache({
      gifts: [], receipts: [], elsewhere: [], loadedAt: new Date("2026-10-13T08:00:00Z"),
      recurring: toRecurring([{ id: "f", amount_cents: 100, status: "failed", next_charge_at: null, charities: charity }]),
    });
    expect(fromCache(cached)?.recurring[0].status).toBe("failed");
  });
});

describe("dates follow Johannesburg time", () => {
  it("a payment at 00:30 on 01/11 in Johannesburg is on 01/11 (and in November), wherever the phone is", async () => {
    const { ddmmyyyy, jhbDay } = await import("../apps/mobile/src/lib/format");
    const [gift] = toGifts([row({ paid_at: "2026-10-31T22:30:00Z" })], []);
    expect(ddmmyyyy(gift.date)).toBe("01/11/2026");
    expect(gift.date.getMonth()).toBe(10);
    expect(gift.at?.toISOString()).toBe("2026-10-31T22:30:00.000Z");
    expect(ddmmyyyy(jhbDay(new Date("2027-02-28T22:01:00Z")))).toBe("01/03/2027");
  });

  it("the time of day is Johannesburg time", async () => {
    const { hhmm } = await import("../apps/mobile/src/lib/format");
    expect(hhmm(new Date("2026-10-15T12:05:00Z"))).toBe("14:05");
  });

  it("a saved copy from before this change is not used (it gets loaded again)", () => {
    expect(fromCache(JSON.stringify({ v: 1, gifts: [], recurring: [], receipts: [], elsewhere: [], loadedAt: new Date().toISOString() }))).toBeNull();
  });
});

describe("a monthly donation whose donor covers the card charge (18/11/2026)", () => {
  // Made-up rates for the test: 3% + R1, no VAT on top, on the whole payment.
  const rates = { percentPpm: 30_000, fixedCents: 100, vatOnTopPpm: 0 };
  const base = { id: "r1", amount_cents: 10_000, contribution_cents: 1_000, status: "active", next_charge_at: null, charities: charity };

  it("shows the gift to the charity and the card charge, worked out as the website does, and never a line to Givezy (Yehuda, 04/12/2026)", async () => {
    const { monthlyCardCharge } = await import("../src/lib/donations/card-charge");
    const { monthlyAmountLine, monthlyAmountParts, monthlyWebsiteExtraNote } = await import("../apps/mobile/src/lib/live-giving");
    const [r] = toRecurring([{ ...base, covers_card_charge: true }], { known: true, rates });
    const charge = monthlyCardCharge(10_000, 1_000, true, rates);
    expect(charge).toBeGreaterThan(0);
    expect(r.cardChargeCents).toBe(charge);
    expect(monthlyAmountLine(r)).toBe(`R${((10_000 + charge) / 100).toFixed(2)} a month`);
    // These rates put the charge on the whole payment (gift and the R10 added on the website), as the monthly run
    // collects it: the parts say so, never "card charge" as if it were on the R100 alone (review 07/12/2026).
    expect(charge).toBe(monthlyCardCharge(11_000, 0, true, rates));
    expect(charge).not.toBe(monthlyCardCharge(10_000, 0, true, rates));
    expect(r.cardChargeOn).toBe("whole");
    expect(monthlyAmountParts(r)).toBe(`R100 to the charity and R${(charge / 100).toFixed(2)} card charge on the full monthly payment`);
    expect(`${monthlyAmountLine(r)} ${monthlyAmountParts(r)}`).not.toMatch(/Givezy/);
    // A contribution set up on the website is noted, never named or summed, so the line is never taken for the whole amount.
    expect(monthlyWebsiteExtraNote(r)).toBe("Each month also includes an amount you added on our website. Your account there shows the full monthly total.");
    expect(monthlyWebsiteExtraNote({ contributionCents: 0 })).toBeNull();
    // Not covered: the gift alone, nothing added, and the rates aren't needed.
    const [plain] = toRecurring([base]);
    expect(monthlyAmountLine(plain)).toBe("R100 a month");
    expect(monthlyAmountParts(plain)).toBeNull();
    expect(plain.cardChargeCents).toBeUndefined();
  });

  it("each side pays its own share: the cover is on the gift only, as the monthly run works it out", async () => {
    const { monthlyCardCharge } = await import("../src/lib/donations/card-charge");
    const { monthlyAmountParts } = await import("../apps/mobile/src/lib/live-giving");
    const each = { ...rates, coverGiftOnly: true };
    const [r] = toRecurring([{ ...base, covers_card_charge: true }], { known: true, rates: each });
    expect(r.cardChargeCents).toBe(monthlyCardCharge(10_000, 1_000, true, each));
    expect(monthlyAmountParts(r)).toBe(`R100 to the charity and R${((r.cardChargeCents ?? 0) / 100).toFixed(2)} card charge on the gift`);
    // No amount added on the website: nothing to tell apart, so the plain wording.
    const [plain] = toRecurring([{ ...base, contribution_cents: 0, covers_card_charge: true }], { known: true, rates });
    expect(plain.cardChargeOn).toBeUndefined();
    expect(monthlyAmountParts(plain)).toBe(`R100 to the charity and R${((plain.cardChargeCents ?? 0) / 100).toFixed(2)} card charge`);
  });

  it("the Home tile and the list rows never show the line alone when an amount was added on the website (review 07/12/2026)", async () => {
    const { monthlyAmountSpoken, monthlyWebsiteExtraMark } = await import("../apps/mobile/src/lib/live-giving");
    // R100 a month plus R10 added on the website, card charge covered: more is collected, the line says less.
    const [r] = toRecurring([{ ...base, covers_card_charge: true }], { known: true, rates });
    expect(monthlyWebsiteExtraMark(r)).toBe("Plus an amount added on our website");
    // Short enough to sit on one line under the amount in a 375px row.
    expect((monthlyWebsiteExtraMark(r) ?? "").length).toBeLessThanOrEqual(40);
    expect(monthlyAmountSpoken(r)).toBe(`R${((10_000 + (r.cardChargeCents ?? 0)) / 100).toFixed(2)} a month, plus an amount added on our website`);
    // Never the sum, never Givezy.
    expect(`${monthlyWebsiteExtraMark(r)} ${monthlyAmountSpoken(r)}`).not.toMatch(/Givezy|R10\b|R114/);
    // Nothing added on the website: no mark, and the spoken line is the line.
    const [plain] = toRecurring([{ ...base, contribution_cents: 0 }]);
    expect(monthlyWebsiteExtraMark(plain)).toBeNull();
    expect(monthlyAmountSpoken(plain)).toBe("R100 a month");
    // The screens use them: the tile and each row show the mark, and their labels speak it.
    const { readFileSync } = await import("node:fs");
    const home = readFileSync("apps/mobile/src/app/(tabs)/home.tsx", "utf8");
    const giving = readFileSync("apps/mobile/src/app/(tabs)/giving.tsx", "utf8");
    expect(home).toMatch(/note: monthlyWebsiteExtraMark\(nextMonthly\)/);
    expect(home).toMatch(/t\.note \? <Text/);
    expect(giving).toMatch(/accessibilityLabel=\{`\$\{r\.charityName\}, \$\{monthlyAmountSpoken\(r\)\}/);
    expect(giving).toMatch(/monthlyWebsiteExtraMark\(r\) \? <Text/);
  });

  it("never guesses: no rates from the server adds nothing; rates that couldn't be fetched say so in words", async () => {
    const { monthlyAmountLine } = await import("../apps/mobile/src/lib/live-giving");
    const [none] = toRecurring([{ ...base, covers_card_charge: true }], { known: true, rates: null });
    expect(monthlyAmountLine(none)).toBe("R100 a month");
    const [offline] = toRecurring([{ ...base, covers_card_charge: true }]);
    expect(offline).toMatchObject({ cardChargeUnknown: true });
    expect(monthlyAmountLine(offline)).toBe("R100 a month plus the card charge");
  });

  it("keeps the card charge in the copy saved on the phone", () => {
    const [r] = toRecurring([{ ...base, covers_card_charge: true }], { known: true, rates });
    const [u] = toRecurring([{ ...base, id: "r2", covers_card_charge: true }]);
    const live = { gifts: [], recurring: [r, u], receipts: [], elsewhere: [], loadedAt: new Date("2026-11-18T10:00:00Z") };
    const back = fromCache(toCache(live))?.recurring;
    expect(back?.map((x) => [x.id, x.cardChargeCents, x.cardChargeUnknown, x.cardChargeOn])).toEqual([["r1", r.cardChargeCents, undefined, "whole"], ["r2", undefined, true, undefined]]);
  });

  it("asks our server for the rates, and treats no site, an older server or an odd answer as not known", async () => {
    const { fetchCardChargeRates } = await import("../apps/mobile/src/lib/card-rates");
    const reply = (status: number, json: unknown) => async () => ({ status, json });
    expect(await fetchCardChargeRates("https://givezy.example", reply(200, { ok: true, cardChargeRates: rates }))).toEqual({ known: true, rates });
    expect(await fetchCardChargeRates("https://givezy.example", reply(200, { ok: true, cardChargeRates: null }))).toEqual({ known: true, rates: null });
    expect(await fetchCardChargeRates("https://givezy.example", reply(404, null))).toEqual({ known: false });
    expect(await fetchCardChargeRates("https://givezy.example", reply(200, { ok: true, cardChargeRates: { percentPpm: 0.5 } }))).toEqual({ known: false });
    expect(await fetchCardChargeRates(undefined, reply(200, { ok: true, cardChargeRates: rates }))).toEqual({ known: false });
    expect(await fetchCardChargeRates("https://givezy.example", async () => { throw new Error("offline"); })).toEqual({ known: false });
  });
});

describe("givingLoadState (Progress and Home, 20/11/2026)", () => {
  const at = (status: string, hasLive: boolean, loadError = false) => givingLoadState({ status, hasLive, loadError });
  it("loading while the account loads, or signed in with nothing loaded yet: never R0 of the goal", () => {
    expect(at("loading", false)).toBe("loading");
    expect(at("signed-in", false)).toBe("loading");
  });
  it("an error only when the load failed and there is no saved copy to show", () => {
    expect(at("signed-in", false, true)).toBe("error");
    expect(at("signed-in", true, true)).toBe("ready");
  });
  it("ready with giving loaded, signed out, or still to agree to the Terms", () => {
    expect(at("signed-in", true)).toBe("ready");
    expect(at("signed-out", false)).toBe("ready");
    expect(at("agreeing", false)).toBe("ready");
  });
});

describe("isMissingColumn: reading without the part-refund columns only when the server lacks them (21/11/2026)", () => {
  const cols = ["refunded_cents", "receipt_hold"];
  it("a server without the migration: Postgres's unknown column, or PostgREST's schema cache", () => {
    expect(isMissingColumn({ code: "42703", message: "column donations.refunded_cents does not exist" }, cols)).toBe(true);
    expect(isMissingColumn({ code: "PGRST204", message: "Could not find the 'receipt_hold' column of 'donations' in the schema cache" }, cols)).toBe(true);
    expect(isMissingColumn({ message: "column donations.refunded_cents does not exist" }, cols)).toBe(true);
  });
  it("anything else is a load error, never a quiet read showing full amounts", () => {
    expect(isMissingColumn(new TypeError("Network request failed"), cols)).toBe(false);
    expect(isMissingColumn({ code: "57014", message: "canceling statement due to statement timeout" }, cols)).toBe(false);
    expect(isMissingColumn({ code: "42501", message: "permission denied for table donations" }, cols)).toBe(false);
    expect(isMissingColumn({ message: "column donations.other does not exist" }, cols)).toBe(false);
    expect(isMissingColumn(null, cols)).toBe(false);
    expect(isMissingColumn("offline", cols)).toBe(false);
  });
});

describe("the card charge the donor agreed to (07/12/2026)", () => {
  // Made-up rates for the test: 3% + R1, no VAT on top, on the gift only.
  const rates = { percentPpm: 30_000, fixedCents: 100, vatOnTopPpm: 0, coverGiftOnly: true };
  const base = { id: "r1", amount_cents: 10_000, contribution_cents: 0, status: "active", next_charge_at: null, charities: charity, covers_card_charge: true };

  it("shows the saved charge, even offline (no rates needed), and never today's in its place", async () => {
    const { monthlyAmountLine } = await import("../apps/mobile/src/lib/live-giving");
    const [r] = toRecurring([{ ...base, card_charge_cents: 450 }]);
    expect(r.cardChargeCents).toBe(450);
    expect(r.cardChargeUnknown).toBeUndefined();
    expect(monthlyAmountLine(r)).toBe("R104.50 a month");
    expect(r.cardChargeChanged).toBeUndefined();
  });

  it("rates that now give another charge: still the agreed one, and the screen is told so", async () => {
    const { monthlyCardCharge } = await import("../src/lib/donations/card-charge");
    const today = monthlyCardCharge(10_000, 0, true, rates);
    const [r] = toRecurring([{ ...base, card_charge_cents: today + 50 }], { known: true, rates });
    expect(r.cardChargeCents).toBe(today + 50);
    expect(r.cardChargeChanged).toBe(true);
    const [same] = toRecurring([{ ...base, card_charge_cents: today }], { known: true, rates });
    expect(same.cardChargeChanged).toBeUndefined();
    // The server's flag counts too, when the phone can't fetch the rates.
    const [flagged] = toRecurring([{ ...base, card_charge_cents: today, card_charge_changed_at: "2026-12-15T06:30:00Z" }]);
    expect(flagged.cardChargeChanged).toBe(true);
  });

  it("no rates known (none set, or another gateway's): never 'changed' on its own, only the server's earlier flag counts (review 07/12/2026)", () => {
    const [none] = toRecurring([{ ...base, card_charge_cents: 450 }], { known: true, rates: null });
    expect(none.cardChargeCents).toBe(450);
    expect(none.cardChargeChanged).toBeUndefined();
    const [flagged] = toRecurring([{ ...base, card_charge_cents: 450, card_charge_changed_at: "2026-12-15T06:30:00Z" }], { known: true, rates: null });
    expect(flagged.cardChargeChanged).toBe(true);
  });

  it("today's rates win over a flag the monthly run left behind, as on the website", async () => {
    const { monthlyCardCharge } = await import("../src/lib/donations/card-charge");
    const today = monthlyCardCharge(10_000, 0, true, rates);
    const [r] = toRecurring([{ ...base, card_charge_cents: today, card_charge_changed_at: "2026-12-15T06:30:00Z" }], { known: true, rates });
    expect(r.cardChargeChanged).toBeUndefined();
  });

  it("says the amount agreed to a month in the website's words; with an amount added on our website, no figure that leaves it out", async () => {
    const { monthlyChargeChangedNote } = await import("../apps/mobile/src/lib/live-giving");
    const { cardChargeChangedWords } = await import("../src/lib/donations/monthly-reasons");
    const { formatRand } = await import("../src/lib/money");
    const [r] = toRecurring([{ ...base, card_charge_cents: 450 }]);
    // The website's account page names gift + contribution + agreed charge: here R100 + R0 + R4.50.
    expect(monthlyChargeChangedNote(r)).toBe(cardChargeChangedWords(formatRand(10_450)));
    expect(monthlyChargeChangedNote(r)).toBe(
      "The card charge has changed since you agreed to R104.50 a month. We still collect R104.50 a month, as you agreed, and Givezy will ask you before that changes.",
    );
    const [extra] = toRecurring([{ ...base, contribution_cents: 1_000, card_charge_cents: 450 }]);
    expect(monthlyChargeChangedNote(extra)).toBe(cardChargeChangedWords(null));
  });

  it("an older monthly donation without a saved charge is worked out from today's rates, as before", async () => {
    const { monthlyCardCharge } = await import("../src/lib/donations/card-charge");
    const [r] = toRecurring([{ ...base, card_charge_cents: null }], { known: true, rates });
    expect(r.cardChargeCents).toBe(monthlyCardCharge(10_000, 0, true, rates));
    expect(r.cardChargeChanged).toBeUndefined();
    const [offline] = toRecurring([base]);
    expect(offline.cardChargeUnknown).toBe(true);
  });
});

describe("a monthly donation Givezy holds for a disputed payment (07/12/2026)", () => {
  const base = { id: "r1", amount_cents: 10_000, status: "paused", next_charge_at: null, charities: charity };
  it("is marked held, so the screen shows why instead of Resume", () => {
    expect(toRecurring([{ ...base, held_reason: "a payment was disputed" }])[0].heldByGivezy).toBe(true);
    expect(toRecurring([base])[0].heldByGivezy).toBeUndefined();
    expect(toRecurring([{ ...base, held_reason: null }])[0].heldByGivezy).toBeUndefined();
  });
  it("the words say why, that nothing is charged, and that only Givezy releases it", async () => {
    const { DISPUTE_HELD_WORDS } = await import("../src/lib/donations/monthly-reasons");
    // The status above it already says "Paused by Givezy", so the words don't repeat it (review 07/12/2026).
    expect(DISPUTE_HELD_WORDS).toMatch(/^A payment on it was disputed with your bank \(a chargeback\)\./);
    expect(DISPUTE_HELD_WORDS).not.toMatch(/Paused by Givezy/);
    expect(DISPUTE_HELD_WORDS).toMatch(/Nothing will be charged/);
    expect(DISPUTE_HELD_WORDS).toMatch(/until Givezy has looked into it/);
    expect(DISPUTE_HELD_WORDS).not.toContain("!");
  });
});
