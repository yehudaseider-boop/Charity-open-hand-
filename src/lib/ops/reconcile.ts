import "server-only";
import { getGateway, type PaymentGateway, type ProviderPayment } from "@/lib/gateway";
import { cutColumnsReady, isMissingCutColumnError } from "@/lib/donations/platform-fee";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The daily comparison of our paid gifts with the payment provider's own list (payment check, 10/12/2026). It only
 * reads and reports: nothing is marked paid, failed or refunded here. A person checks each difference in Admin,
 * Payments and the provider's dashboard. References and amounts only, never a donor's name or email.
 *
 * Three kinds of difference:
 * - "missing here": the provider took a payment that isn't a paid gift with us (its message may never have arrived);
 * - "different amount": both have it, at different amounts;
 * - "missing there": a paid gift with us that the provider doesn't list as successful (reversed, or never taken);
 * - "different split": the amounts match, but the provider says a different share reached the charity's own account
 *   than ours (the split amount check, Yehuda 10/12/2026). Only for a provider that reports the charity's share. A
 *   warning only: nothing changes on the gift.
 */
export type Difference = { reference: string; problem: "missing here" | "different amount" | "missing there" | "different split"; ourCents: number | null; theirCents: number | null; theirCurrency?: string };
export type Reconciliation = { checked: number; differences: Difference[] } | { notChecked: string };

const HOUR = 3_600_000;
/** The window compared: the provider's payments from 3 days ago to 2 hours ago (late messages have arrived by then). */
export const RECONCILE_DAYS = 3;
/** Our paid gifts are compared over a slightly smaller window, so a payment on the edge is never counted missing. */
const EDGE = HOUR;

type Gift = {
  gateway_ref: string; status: string; total_charged_cents: number | string; paid_at: string | null;
  amount_cents?: number | string | null; givezy_cut_cents?: number | string | null; processing_charge_cents?: number | string | null;
  platform_fee_cents?: number | string | null; fee_vat_cents?: number | string | null;
};

/**
 * The charity's line of a gift, as it was sent to the provider (fees.ts paymentLines): the gift less Givezy's cut, plus
 * a card charge the donor covered. Null for an older gift with a platform fee or VAT on it (none since the fee was
 * dropped; how those were split was never recorded), so it is never compared on a guess.
 */
export function charityLine(g: Gift): number | null {
  const n = (x: number | string | null | undefined) => Number(x ?? 0);
  if (n(g.platform_fee_cents) !== 0 || n(g.fee_vat_cents) !== 0) return null;
  const v = n(g.amount_cents) - n(g.givezy_cut_cents) + n(g.processing_charge_cents);
  return Number.isSafeInteger(v) && v > 0 ? v : null;
}
const BASE_COLUMNS = "gateway_ref, status, total_charged_cents, paid_at, amount_cents, processing_charge_cents, platform_fee_cents, fee_vat_cents";
/**
 * The columns read for each gift. Givezy's cut only once its database change is in (review 10/12/2026): on a database
 * without it (live before its migration) no gift can have a cut, and the daily comparison must never fail for it.
 */
const giftColumns = (withCut: boolean) => (withCut ? `${BASE_COLUMNS}, givezy_cut_cents` : BASE_COLUMNS);

export async function reconcileWithProvider(now = new Date(), deadline = Infinity, gateway: PaymentGateway = getGateway()): Promise<Reconciliation> {
  if (!gateway.listSuccessfulPayments || gateway.practiceOnly) return { notChecked: "this payment provider can't list its payments yet" };
  const to = new Date(now.getTime() - 2 * HOUR);
  const from = new Date(to.getTime() - RECONCILE_DAYS * 24 * HOUR);
  // The provider's list is asked for from a day earlier: it most likely filters by when the checkout was started, which
  // can be well before it was paid, so a gift paid inside our window is never left out of theirs (review 10/12/2026).
  const theirFrom = new Date(from.getTime() - 24 * HOUR);
  const theirs: ProviderPayment[] = await gateway.listSuccessfulPayments({ from: theirFrom.toISOString(), to: to.toISOString(), deadline });
  const db = createAdminClient();

  // Ours, for every payment they list (whenever we recorded it), in batches.
  const byRef = new Map<string, Gift>();
  const refs = [...new Set(theirs.map((t) => t.reference))];
  let withCut = cutColumnsReady();
  for (let i = 0; i < refs.length; i += 200) {
    const read = () => db.from("donations").select(giftColumns(withCut)).eq("gateway", gateway.name).in("gateway_ref", refs.slice(i, i + 200));
    let { data, error } = await read();
    if (error && withCut && isMissingCutColumnError(error)) {
      withCut = false;
      ({ data, error } = await read());
    }
    if (error) throw new Error(`Could not read gifts to compare: ${error.message}`);
    for (const g of (data ?? []) as unknown as Gift[]) byRef.set(g.gateway_ref, g);
  }
  const differences: Difference[] = [];
  const seen = new Set<string>();
  for (const t of theirs) {
    seen.add(t.reference);
    const g = byRef.get(t.reference);
    // Refunded or charged back since: taken first, so it is listed as successful; not a difference.
    if (!g || !["paid", "refunded", "charged_back"].includes(g.status)) {
      differences.push({ reference: t.reference, problem: "missing here", ourCents: g ? Number(g.total_charged_cents) : null, theirCents: t.amountCents });
    } else if (Number(g.total_charged_cents) !== t.amountCents || (t.currency && t.currency !== "ZAR")) {
      differences.push({ reference: t.reference, problem: "different amount", ourCents: Number(g.total_charged_cents), theirCents: t.amountCents, ...(t.currency && t.currency !== "ZAR" ? { theirCurrency: t.currency } : {}) });
    } else if (typeof t.charityCents === "number" && Number.isSafeInteger(t.charityCents)) {
      // The split amount check: only when the provider reports the charity's share, and we know what it should be.
      const ours = charityLine(g);
      if (ours !== null && ours !== t.charityCents) differences.push({ reference: t.reference, problem: "different split", ourCents: ours, theirCents: t.charityCents });
    }
  }
  // Our paid gifts through this provider inside the window that they don't list.
  const { data: ours, error } = await db
    .from("donations")
    .select("gateway_ref, status, total_charged_cents, paid_at")
    .eq("gateway", gateway.name)
    .eq("status", "paid")
    .gte("paid_at", new Date(from.getTime() + EDGE).toISOString())
    .lt("paid_at", new Date(to.getTime() - EDGE).toISOString())
    .limit(5000);
  if (error) throw new Error(`Could not read gifts to compare: ${error.message}`);
  for (const g of (ours ?? []) as Gift[]) {
    if (!seen.has(g.gateway_ref)) differences.push({ reference: g.gateway_ref, problem: "missing there", ourCents: Number(g.total_charged_cents), theirCents: null });
  }
  return { checked: theirs.length, differences };
}
