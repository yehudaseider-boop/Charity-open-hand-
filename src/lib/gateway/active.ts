/**
 * Which payment gateway takes payments now, by its short name, and whether the card charge rates in
 * src/config/platform.ts are that gateway's. Dependency-free (it only reads the environment), so the fee maths can use
 * it without loading an adapter. Inside the gateway folder, because it is the one place that knows the gateways.
 */

/** The active gateway's short name, from PAYMENT_GATEWAY (the same rule as getGateway). */
export function activeGatewayName(env: Record<string, string | undefined> = process.env): string {
  return env.PAYMENT_GATEWAY ?? "test";
}

/**
 * Whether the rates written down for `ratesFor` apply to the gateway taking payments (code review 02/12/2026): another
 * provider's rates would leave the charity short or overcharge the donor, so they apply only to their own gateway.
 * The test gateway moves no real money and stands in for the real one, so it shows them: the box can be tried on the
 * test site. Rates that don't say whose they are never apply.
 */
export function cardRatesApply(ratesFor: string | null, active: string = activeGatewayName()): boolean {
  if (!ratesFor) return false;
  return active === ratesFor || active === "test";
}
