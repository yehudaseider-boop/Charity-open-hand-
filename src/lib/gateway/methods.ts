import { platformConfig, type PaymentMethod } from "@/config/platform";

/**
 * The ways a once-off gift may be paid, from the one setting in platform.ts (card only at launch, Yehuda 07/12/2026).
 * Each adapter turns these into its own provider's names. Never an empty list: a page with no way to pay would leave
 * the donor stuck, so an empty setting means card.
 */
export function onceOffMethods(list: readonly PaymentMethod[] = platformConfig.checkout.onceOffPaymentMethods): readonly PaymentMethod[] {
  return list.length > 0 ? list : ["card"];
}
