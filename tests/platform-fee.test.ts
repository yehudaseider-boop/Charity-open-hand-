import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { platformConfig } from "@/config/platform";
import { cardChargeToCover, givezyCutCents, paymentLines, priceDonation } from "@/lib/fees";

const on = { on: true, ratePpm: platformConfig.platformFee.ratePpm, founding: false };
const minimums = { minDonationCents: platformConfig.minDonationCents, minContributionCents: platformConfig.minContributionCents };

// Givezy's cut of each gift (Yehuda, 09/12/2026), built switched off.
describe("platform fee", () => {
  it("can only be on once its database change is marked as applied", () => {
    expect(!platformConfig.platformFee.on || platformConfig.platformFee.columnsReady).toBe(true);
  });

  it("is switched off, at 5% VAT included", () => {
    expect(platformConfig.platformFee.on).toBe(false);
    expect(platformConfig.platformFee.ratePpm).toBe(50_000);
    expect(platformConfig.platformFee.includesVat).toBe(true);
  });

  it("takes 5% out of the gift, rounded down in the charity's favour", () => {
    expect(givezyCutCents(10_000, on)).toBe(500); // R100: Givezy R5
    expect(givezyCutCents(3_333, on)).toBe(166); // R33.33: Givezy R1.66, not R1.67
    expect(givezyCutCents(3_000, on)).toBe(150); // the R30 minimum: R1.50
    expect(givezyCutCents(19, on)).toBe(0); // under a cent rounds to nothing
    expect(givezyCutCents(100_000_000, on)).toBe(5_000_000); // the R1 000 000 maximum, exact
  });

  it("takes nothing while switched off, or from a founding charity", () => {
    expect(givezyCutCents(10_000, { ...on, on: false })).toBe(0);
    expect(givezyCutCents(10_000, { ...on, founding: true })).toBe(0);
  });

  it("splits the payment so the two lines make up the whole, and the donor pays no more", () => {
    // R100, no cover, no contribution: charity R95, Givezy R5, donor pays R100.
    const plain = priceDonation(10_000, 0, minimums);
    const lines = paymentLines({ ...plain, cutCents: givezyCutCents(plain.amountCents, on) });
    expect(lines).toEqual({ charityCents: 9_500, contributionCents: 500 });
    expect(lines.charityCents + lines.contributionCents).toBe(plain.totalCents);
    expect(plain.totalCents).toBe(10_000);

    // R33.33: charity R31.67, Givezy R1.66.
    const odd = paymentLines({ amountCents: 3_333, contributionCents: 0, cardChargeCents: 0, cutCents: givezyCutCents(3_333, on) });
    expect(odd).toEqual({ charityCents: 3_167, contributionCents: 166 });

    // A founding charity: Givezy R0, the charity gets the whole gift.
    expect(paymentLines({ amountCents: 10_000, contributionCents: 0, cardChargeCents: 0, cutCents: givezyCutCents(10_000, { ...on, founding: true }) }))
      .toEqual({ charityCents: 10_000, contributionCents: 0 });
  });

  it("keeps the donor's card charge cover with the charity, worked out on the whole gift", () => {
    const rates = { percentPpm: 29_000, fixedCents: 100, vatOnTopPpm: 150_000, coverGiftOnly: true };
    const withCover = priceDonation(10_000, 0, minimums, rates);
    const lines = paymentLines({ ...withCover, cutCents: givezyCutCents(10_000, on) });
    // The cover is worked out on the whole R100 gift, not on the charity's R95 share: never short.
    expect(withCover.cardChargeCents).toBe(cardChargeToCover(10_000, rates));
    expect(withCover.cardChargeCents).toBeGreaterThan(cardChargeToCover(9_500, rates));
    expect(lines.charityCents).toBe(9_500 + withCover.cardChargeCents);
    expect(lines.charityCents + lines.contributionCents).toBe(withCover.totalCents);
  });

  it("refuses lines that are not whole cents or a cut of the whole gift", () => {
    expect(() => paymentLines({ amountCents: 100, contributionCents: 0, cardChargeCents: 0, cutCents: 100 })).toThrow();
    expect(() => paymentLines({ amountCents: 100.5, contributionCents: 0, cardChargeCents: 0, cutCents: 0 })).toThrow();
    expect(() => givezyCutCents(10_000, { ...on, ratePpm: 1_000_000 })).toThrow();
  });

  it("every payment the website, app and monthly job start is split with paymentLines", () => {
    for (const f of ["src/lib/donations/checkout.ts", "src/lib/donations/new-card.ts", "src/lib/donations/monthly-store.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/lines:\s*\{\s*charityCents/);
      expect(src, f).toMatch(/paymentLines\(/);
    }
  });

  it("the payment check expects the charity's line less the cut", () => {
    const src = readFileSync("src/lib/donations/confirm.ts", "utf8");
    expect(src).toMatch(/Number\(donation\.amount_cents\) - Number\(donation\.givezy_cut_cents \?\? 0\)/);
  });
});

describe("platform fee on the deposit report", () => {
  it("counts Givezy's cut out of the gift, so the line still adds up", async () => {
    const { buildDeposit } = await import("@/lib/charity/deposits");
    const gifts = new Map([["d1", { id: "d1", amountCents: 10_000, givezyCutCents: 500, donorName: "A donor", paidAt: null }]]);
    // R100 gift, Givezy R5, provider fee R2.50: R92.50 reaches the bank.
    const dep = buildDeposit(9_250, [{ kind: "payment", donationId: "d1", grossCents: 9_500, feeCents: 250, netCents: 9_250 }], gifts);
    expect(dep.balances).toBe(true);
    expect(dep.rows[0]).toMatchObject({ giftCents: 10_000, cutCents: 500, feeCents: 250, netCents: 9_250, problem: null });
    expect(dep.cutsCents).toBe(500);
  });

  it("takes the cut back with a whole refund, so the refund line adds up", async () => {
    const { buildDeposit } = await import("@/lib/charity/deposits");
    const gifts = new Map([["d1", { id: "d1", amountCents: 10_000, givezyCutCents: 500, donorName: "A donor", paidAt: null }]]);
    const dep = buildDeposit(-9_500, [{ kind: "refund", donationId: "d1", grossCents: -9_500, feeCents: 0, netCents: -9_500 }], gifts);
    expect(dep.rows[0]).toMatchObject({ giftCents: -10_000, cutCents: -500, problem: null });
  });

  it("shows no cut, and the same columns as before, while there is none", async () => {
    const { buildDeposit } = await import("@/lib/charity/deposits");
    const { depositTable, DEPOSIT_AMOUNT_COLUMNS } = await import("@/lib/charity/deposits-csv");
    const gifts = new Map([["d1", { id: "d1", amountCents: 10_000, donorName: "A donor", paidAt: null }]]);
    const deposit = buildDeposit(9_750, [{ kind: "payment", donationId: "d1", grossCents: 10_000, feeCents: 250, netCents: 9_750 }], gifts);
    expect(deposit.cutsCents).toBe(0);
    const t = depositTable([{ id: "p1", paidOutOn: "2026-12-09", status: "paid", amountCents: 9_750, deposit }]);
    expect(t.header).not.toContain("Givezy's cut (R)");
    expect(t.amountColumns).toEqual(DEPOSIT_AMOUNT_COLUMNS);
  });
});
