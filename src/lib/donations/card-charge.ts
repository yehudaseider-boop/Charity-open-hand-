import { platformConfig } from "@/config/platform";
import { monthlyCardChargeAt, type CardChargeRates } from "@/lib/fees";
import { percentToPpm } from "@/lib/money";
import { activeGatewayName, cardRatesApply } from "@/lib/gateway/active";

type FeeSettings = {
  gatewayChargePaidBy: "charity" | "givezy" | "each" | null;
  gatewayPercent: string | null;
  gatewayFixedCents: number | null;
  gatewayRatesIncludeVat: boolean | null;
  /** The gateway the rates are for (platform.ts). */
  gatewayRatesFor: string | null;
};

/**
 * The payment provider's rates, for the "cover the card charge" box, or null when the box must not show: the rates
 * aren't filled in yet (we never guess a rate), they are another gateway's than the one taking payments (`active`, from
 * PAYMENT_GATEWAY; review 02/12/2026), or Givezy pays the charge itself (the charity loses nothing). The app's copy
 * (/api/app/ready, /api/app/card-rates) comes from here, so it follows the same rule.
 */
export function cardChargeRates(
  fees: FeeSettings = platformConfig.fees,
  vatPercent: string = platformConfig.vat.ratePercent,
  active: string = activeGatewayName(),
): CardChargeRates | null {
  if (!cardRatesApply(fees.gatewayRatesFor, active)) return null;
  if (fees.gatewayChargePaidBy !== "charity" && fees.gatewayChargePaidBy !== "each") return null;
  if (fees.gatewayPercent === null || fees.gatewayFixedCents === null || fees.gatewayRatesIncludeVat === null) return null;
  return {
    percentPpm: percentToPpm(fees.gatewayPercent),
    fixedCents: fees.gatewayFixedCents,
    vatOnTopPpm: fees.gatewayRatesIncludeVat ? 0 : percentToPpm(vatPercent),
    ...(fees.gatewayChargePaidBy === "each" ? { coverGiftOnly: true } : {}),
  };
}

/**
 * Today's card charge for a monthly donation whose donor chose to cover it, from the current rates. Nothing when the
 * rates are not known. Since 07/12/2026 a monthly donation collects the charge the donor agreed to, saved when they set
 * it up (agreed-card-charge.ts); today's is what an older one collects and what the agreed one is compared with.
 */
export function monthlyCardCharge(amountCents: number, contributionCents: number, covers: boolean, rates: CardChargeRates | null = cardChargeRates()): number {
  // The working-out lives in the dependency-free fees.ts, so the phone app shows the same figure.
  return monthlyCardChargeAt(amountCents, contributionCents, covers, rates);
}
