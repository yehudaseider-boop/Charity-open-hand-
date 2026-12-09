/**
 * A deposit from the payment provider, as a bookkeeper needs it (21/10/2026, Juan of the Angel Network):
 * which gifts it is made of, each gift's fee, what reached the bank, and a total that equals the bank
 * deposit. Pure: no database. The provider's figures are used as it gives them; the gift amount is ours (what the
 * s18A receipt is for: the gift, less any part of it refunded). Anything that doesn't add up is said plainly, never
 * hidden.
 */
import { formatRand } from "@/lib/money";

export type DepositLineIn = { kind: "payment" | "refund" | "chargeback" | "other"; donationId: string | null; grossCents: number; feeCents: number; netCents: number };
export type GiftIn = {
  id: string;
  amountCents: number;
  /** The card charge the donor chose to cover, which goes to the charity with the gift (0 when not covered). */
  cardChargeCents?: number;
  /**
   * Givezy's cut of this gift (platform fee, 09/12/2026), taken out of the gift before it reaches the charity. 0 or left
   * out when there is none (the fee is switched off, or a founding charity).
   */
  givezyCutCents?: number;
  /**
   * Each part refund recorded for this gift (donation_refunds), in cents of the gift itself. A refund line for a part
   * refund takes back only that part, never the card charge (code review 20/11/2026). Left out means none.
   */
  partRefundsCents?: number[];
  donorName: string;
  paidAt: string | null;
};

export type DepositRow = {
  kind: DepositLineIn["kind"];
  donationId: string | null;
  donorName: string;
  /** Our gift amount (what the s18A receipt is for), negative when money is taken back. Null when we can't match the line. */
  giftCents: number | null;
  feeCents: number;
  /** Givezy's cut of the gift on this line (negative when taken back with it), 0 when none. */
  cutCents: number;
  /** What this line added to the deposit, as the provider says. */
  netCents: number;
  /** Plain words when this line doesn't add up. */
  problem: string | null;
};

export type Deposit = {
  rows: DepositRow[];
  giftsCents: number;
  feesCents: number;
  /** Givezy's cut over all lines; 0 while the platform fee is off. */
  cutsCents: number;
  netCents: number;
  /** The deposit amount, as the provider says. */
  depositCents: number;
  /** Every line adds up and the lines add up to the deposit. */
  balances: boolean;
  problems: string[];
};

const KIND_WORD = { payment: "Gift", refund: "Refund", chargeback: "Chargeback", other: "Other" } as const;
export const kindWord = (k: DepositLineIn["kind"]) => KIND_WORD[k];

/**
 * What a line is about: the gift part and the card charge. A payment or chargeback is the whole gift with its card
 * charge. A refund line for a gift with part refunds (20/11/2026) is the part refund the provider's amount matches
 * (only that part of the gift; the card charge stays with the charity), or else the rest of the gift with the card
 * charge, as when the whole gift is refunded after a part refund.
 */
function takenBy(l: DepositLineIn, gift: GiftIn): { giftPart: number; cardChargeCents: number; cutCents: number } {
  const cardChargeCents = gift.cardChargeCents ?? 0;
  const cutCents = gift.givezyCutCents ?? 0;
  const parts = gift.partRefundsCents ?? [];
  if (l.kind !== "refund" || parts.length === 0) return { giftPart: gift.amountCents, cardChargeCents, cutCents };
  // A part refund: how a provider shares one between the charity and Givezy's cut isn't known yet (go-live list,
  // "Platform fee"), so none of the cut is counted against it; a mismatch shows as a problem, never hidden.
  const part = parts.find((p) => p === Math.abs(l.grossCents));
  if (part !== undefined) return { giftPart: part, cardChargeCents: 0, cutCents: 0 };
  const partsTotal = parts.reduce((t, p) => t + p, 0);
  return { giftPart: Math.max(0, gift.amountCents - partsTotal), cardChargeCents, cutCents: partsTotal > 0 ? 0 : cutCents };
}

export function buildDeposit(depositCents: number, lines: DepositLineIn[], gifts: Map<string, GiftIn>): Deposit {
  const rows: DepositRow[] = lines.map((l) => {
    const gift = l.donationId ? gifts.get(l.donationId) : undefined;
    if (!gift) {
      return { kind: l.kind, donationId: null, donorName: "Not one of your Givezy gifts", giftCents: null, feeCents: l.feeCents, cutCents: 0, netCents: l.netCents, problem: "The payment provider lists this, but it doesn't match a gift on Givezy. Tell us and we'll look into it." };
    }
    const sign = l.kind === "payment" ? 1 : -1;
    // The gift column is the gift itself (what the s18A receipt is for). When the donor covered the card charge,
    // the charity's share of the payment is the gift plus that charge, so that is what the line should add up to
    // (and what a refund or chargeback takes back).
    // Givezy's cut (platform fee) is taken out of the gift before it reaches the charity.
    const { giftPart, cardChargeCents, cutCents } = takenBy(l, gift);
    const giftCents = sign * giftPart;
    const expected = sign * (giftPart - cutCents + cardChargeCents) - l.feeCents;
    const problem =
      l.kind === "other"
        ? "The payment provider lists this line without saying what it is. Tell us and we'll look into it."
        : expected !== l.netCents
          ? `${formatRand(Math.abs(giftCents))} ${l.kind === "payment" ? "gift" : kindWord(l.kind).toLowerCase()}${cardChargeCents ? ` plus the ${formatRand(cardChargeCents)} card charge the donor covered` : ""}${cutCents ? ` less Givezy's ${formatRand(cutCents)}` : ""}${l.feeCents ? ` less a ${formatRand(l.feeCents)} fee` : ""} should be ${formatRand(expected)}, but the payment provider shows ${formatRand(l.netCents)}. Tell us and we'll look into it.`
          : null;
    return { kind: l.kind, donationId: gift.id, donorName: gift.donorName, giftCents, feeCents: l.feeCents, cutCents: l.kind === "other" ? 0 : sign * cutCents, netCents: l.netCents, problem };
  });
  const giftsCents = rows.reduce((t, r) => t + (r.giftCents ?? 0), 0);
  const feesCents = rows.reduce((t, r) => t + r.feeCents, 0);
  const cutsCents = rows.reduce((t, r) => t + r.cutCents, 0);
  const netCents = rows.reduce((t, r) => t + r.netCents, 0);
  const problems = rows.filter((r) => r.problem).map((r) => r.problem!);
  if (netCents !== depositCents) {
    problems.push(`The lines add up to ${formatRand(netCents)}, but the deposit is ${formatRand(depositCents)}. Tell us and we'll look into it.`);
  }
  return { rows, giftsCents, feesCents, cutsCents, netCents, depositCents, balances: problems.length === 0, problems };
}
