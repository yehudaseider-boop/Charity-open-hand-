/**
 * What a donor pays. Pure functions, integer cents only. Dependency-free:
 * the phone app imports this file too.
 *
 * No fee is added on top of a gift. Givezy's cut (Yehuda, 09/12/2026, switched off for now) comes out of the gift:
 * see `givezyCutCents` and `paymentLines` at the end of this file.
 * The donor pays up to three separate line items:
 *   the donation to the charity        (at least the minimum donation)
 *   an optional contribution to Givezy (0, or at least its minimum)
 *   an optional card charge cover      (0, or what the payment provider takes, so the charity gets the full gift)
 *
 *   total = donation + contribution + card charge cover
 *
 * The two are always recorded separately, whether or not the gateway can
 * split one payment between two accounts.
 */

export type Minimums = {
  minDonationCents: number;
  minContributionCents: number;
  /** Optional: the largest gift accepted. */
  maxDonationCents?: number;
  /** Optional: the most a donor can add for Givezy on one gift (per month for a monthly gift). */
  maxContributionCents?: number;
};

export type Pricing = {
  /** To the charity. */
  amountCents: number;
  /** To Givezy, 0 if the box was not ticked. */
  contributionCents: number;
  /** Paid by the donor so the charity gets the full gift, 0 if the box was not ticked. Goes to the charity's line. */
  cardChargeCents: number;
  totalCents: number;
};

/** The payment provider's charge on one payment, as integers. */
export type CardChargeRates = {
  percentPpm: number;
  fixedCents: number;
  /** The provider adds VAT on top of the rates above: the VAT rate in ppm. 0 when the rates already include it. */
  vatOnTopPpm: number;
  /**
   * Each side pays the provider's charge on its own share (decided 09/11/2026): the charity's charge is on the gift
   * only, so the cover is worked out on the gift alone. Absent or false: the charity bears the charge on the whole payment.
   */
  coverGiftOnly?: boolean;
};

const PPM = BigInt(1_000_000);

/** What the provider takes on a payment of `totalCents`, rounded up to the cent. */
export function providerCharge(totalCents: number, r: CardChargeRates): number {
  const t = BigInt(totalCents);
  // (percent * total + fixed) * (1 + VAT), all in millionths, rounded up.
  const before = BigInt(r.percentPpm) * t + BigInt(r.fixedCents) * PPM;
  const withVat = before * (PPM + BigInt(r.vatOnTopPpm));
  const denom = PPM * PPM;
  return Number((withVat + denom - BigInt(1)) / denom);
}

/**
 * How much to add so that, after the provider takes its charge on the whole payment (which now includes this
 * amount), the charity still receives the full gift: the smallest cover with cover >= charge(base + cover).
 * Rounded up, so a charity is never short by a cent.
 */
export function cardChargeToCover(baseCents: number, r: CardChargeRates): number {
  if (!Number.isSafeInteger(baseCents) || baseCents <= 0) throw new FeeError("invalid_amount", "Enter a valid amount.");
  if (r.percentPpm < 0 || r.percentPpm >= 500_000 || r.fixedCents < 0 || r.vatOnTopPpm < 0) throw new Error("Card charge rates are not usable.");
  let cover = providerCharge(baseCents, r);
  for (let i = 0; i < 50; i++) {
    const needed = providerCharge(baseCents + cover, r);
    if (needed <= cover) return cover;
    cover = needed;
  }
  throw new Error("Card charge cover did not settle.");
}

/**
 * The card charge on a monthly donation's payment at the rates of the day, when the donor chose to cover it. 0 when
 * not covered or the rates are not known (null: we never guess a rate). What a month collects is the charge the donor
 * agreed to (agreedMonthlyCardCharge below), or this for a monthly donation set up before that was saved.
 */
export function monthlyCardChargeAt(amountCents: number, contributionCents: number, covers: boolean, rates: CardChargeRates | null): number {
  return covers && rates ? cardChargeToCover(rates.coverGiftOnly ? amountCents : amountCents + contributionCents, rates) : 0;
}

/**
 * The card charge a donor saved when agreeing to a monthly donation (recurring_donations.card_charge_cents, from
 * 07/12/2026), read from the database: whole cents, or null when there is none (an older monthly donation, or the
 * column not there yet). Anything that isn't a whole number of cents, 0 or more, counts as none.
 */
export function savedCardChargeCents(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const cents = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

/**
 * What a monthly donation collects for the card charge each month (Yehuda, 07/12/2026). The donor agreed to an amount
 * such as "R196 a month" (the gift plus the card charge of that day), so the charge saved when they agreed is what is
 * collected, every month, even if the provider's rates later change: what they pay never changes silently.
 * `rateChanged` says today's rates would give a different charge, so they can be asked to agree again.
 * `todayCents` is today's charge (monthlyCardChargeAt), or null when no rates are known (blank, or another gateway's):
 * then nothing can be compared, so it never reads as changed, and the saved charge is still collected. Without a saved
 * charge (older monthly donations), today's is collected, as before (none when no rates are known). A donor who
 * doesn't cover the charge pays none.
 */
export function agreedMonthlyCardCharge(todayCents: number | null, covers: boolean, savedRaw: unknown): { cents: number; rateChanged: boolean } {
  if (!covers) return { cents: 0, rateChanged: false };
  const saved = savedCardChargeCents(savedRaw);
  if (saved === null) return { cents: todayCents ?? 0, rateChanged: false };
  if (todayCents === null) return { cents: saved, rateChanged: false };
  return { cents: saved, rateChanged: saved !== todayCents };
}

/**
 * What a monthly donor whose card charge has changed is asked (Yehuda, 07/12/2026): the amount they agreed to, what
 * covering the charge would come to at today's rates, and what they would pay without covering it. Null when there is
 * nothing to ask: they don't cover the charge, no charge was saved when they agreed, no rates are known (`todayCents`
 * null: nothing can be compared), or today's charge is the one they agreed to. All whole cents.
 */
export type CardChargeOffer = {
  agreedChargeCents: number;
  todayChargeCents: number;
  /** The gift and contribution, as set up: what they pay if they stop covering the charge. */
  withoutCoverTotalCents: number;
  /** What each month collects now, as agreed. */
  agreedTotalCents: number;
  /** What each month would collect at today's charge. */
  newTotalCents: number;
};

export function cardChargeOffer(r: { amountCents: number; contributionCents: number; covers: boolean; savedRaw: unknown }, todayCents: number | null): CardChargeOffer | null {
  if (!r.covers || todayCents === null) return null;
  const saved = savedCardChargeCents(r.savedRaw);
  if (saved === null || saved === todayCents) return null;
  const base = r.amountCents + r.contributionCents;
  if (!Number.isSafeInteger(base) || base <= 0 || !Number.isSafeInteger(todayCents) || todayCents < 0) return null;
  return { agreedChargeCents: saved, todayChargeCents: todayCents, withoutCoverTotalCents: base, agreedTotalCents: base + saved, newTotalCents: base + todayCents };
}

export class FeeError extends Error {
  constructor(
    public code: "invalid_amount" | "below_minimum" | "above_maximum" | "contribution_below_minimum" | "contribution_above_maximum",
    message: string,
  ) {
    super(message);
  }
}

/**
 * `coverRates`: the donor ticked "cover the card charge" and the provider's rates are known. The charge is worked out
 * on the whole payment (gift and contribution) when the charity bears the whole charge, or on the gift alone when each
 * side pays the charge on its own share (`coverGiftOnly`). Rounded up either way: never a cent short.
 */
export function priceDonation(amountCents: number, contributionCents: number, m: Minimums, coverRates?: CardChargeRates | null): Pricing {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new FeeError("invalid_amount", "Enter a valid amount.");
  }
  if (!Number.isSafeInteger(contributionCents) || contributionCents < 0) {
    throw new FeeError("invalid_amount", "Enter a valid contribution.");
  }
  if (amountCents < m.minDonationCents) {
    throw new FeeError("below_minimum", "The donation is below the minimum.");
  }
  if (m.maxDonationCents !== undefined && amountCents > m.maxDonationCents) {
    throw new FeeError("above_maximum", "That amount is above the most we can take online. Please give a smaller amount or contact us.");
  }
  if (m.maxContributionCents !== undefined && contributionCents > m.maxContributionCents) {
    throw new FeeError("contribution_above_maximum", "That contribution is above the most you can add. Please check the amount.");
  }
  if (contributionCents > 0 && contributionCents < m.minContributionCents) {
    throw new FeeError("contribution_below_minimum", "The contribution is below the minimum.");
  }
  const base = amountCents + contributionCents;
  if (!Number.isSafeInteger(base)) throw new FeeError("invalid_amount", "Enter a valid amount.");
  const cardChargeCents = coverRates ? cardChargeToCover(coverRates.coverGiftOnly ? amountCents : base, coverRates) : 0;
  return { amountCents, contributionCents, cardChargeCents, totalCents: base + cardChargeCents };
}

/** Givezy's cut rule for one charity (Yehuda, 09/12/2026): read from `platformConfig.platformFee` and the charity's founding mark. */
export type CutRule = {
  /** The cut is switched on. */
  on: boolean;
  /** The share of each gift, in ppm, VAT included. */
  ratePpm: number;
  /** A founding charity pays no cut, for life. */
  founding: boolean;
};

/**
 * Givezy's cut of a gift, in cents: taken out of the gift (the donor pays no more), rounded down to the cent so any
 * part-cent stays with the charity. 0 when switched off or for a founding charity. Only the gift counts: never the
 * donor's cover for the card charge or a contribution. R100 at 5% is R5; R33.33 is R1.66.
 */
export function givezyCutCents(amountCents: number, rule: CutRule): number {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new FeeError("invalid_amount", "Enter a valid amount.");
  if (!rule.on || rule.founding) return 0;
  if (!Number.isSafeInteger(rule.ratePpm) || rule.ratePpm < 0 || rule.ratePpm >= 1_000_000) throw new Error("The platform fee rate is not usable.");
  return Number((BigInt(amountCents) * BigInt(rule.ratePpm)) / PPM);
}

/**
 * How one payment is split between the charity and Givezy. The charity's line: the gift less Givezy's cut, plus the
 * donor's cover for the card charge (which the charity pays its charge from). Givezy's line: the contribution plus the
 * cut. The two always add up to the whole payment. With each side paying the card charge on its own share, Givezy
 * pays the charge on its cut; the cover is worked out on the whole gift, so the charity is never short.
 */
export function paymentLines(p: { amountCents: number; contributionCents: number; cardChargeCents: number; cutCents: number }): { charityCents: number; contributionCents: number } {
  for (const v of [p.amountCents, p.contributionCents, p.cardChargeCents, p.cutCents]) {
    if (!Number.isSafeInteger(v) || v < 0) throw new Error("Payment lines must be whole cents.");
  }
  if (p.cutCents >= p.amountCents) throw new Error("Givezy's cut cannot be the whole gift.");
  return { charityCents: p.amountCents - p.cutCents + p.cardChargeCents, contributionCents: p.contributionCents + p.cutCents };
}
