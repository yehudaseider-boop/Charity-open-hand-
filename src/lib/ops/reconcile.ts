import "server-only";
import { getGateway, type PaymentGateway, type ProviderPayment } from "@/lib/gateway";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The daily comparison of our paid gifts with the payment provider's own list (payment check, 10/12/2026). It only
 * reads and reports: nothing is marked paid, failed or refunded here. A person checks each difference in Admin,
 * Payments and the provider's dashboard. References and amounts only, never a donor's name or email.
 *
 * Three kinds of difference:
 * - "missing here": the provider took a payment that isn't a paid gift with us (its message may never have arrived);
 * - "different amount": both have it, at different amounts;
 * - "missing there": a paid gift with us that the provider doesn't list as successful (reversed, or never taken).
 */
export type Difference = { reference: string; problem: "missing here" | "different amount" | "missing there"; ourCents: number | null; theirCents: number | null; theirCurrency?: string };
export type Reconciliation = { checked: number; differences: Difference[] } | { notChecked: string };

const HOUR = 3_600_000;
/** The window compared: the provider's payments from 3 days ago to 2 hours ago (late messages have arrived by then). */
export const RECONCILE_DAYS = 3;
/** Our paid gifts are compared over a slightly smaller window, so a payment on the edge is never counted missing. */
const EDGE = HOUR;

type Gift = { gateway_ref: string; status: string; total_charged_cents: number | string; paid_at: string | null };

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
  for (let i = 0; i < refs.length; i += 200) {
    const { data, error } = await db.from("donations").select("gateway_ref, status, total_charged_cents, paid_at").eq("gateway", gateway.name).in("gateway_ref", refs.slice(i, i + 200));
    if (error) throw new Error(`Could not read gifts to compare: ${error.message}`);
    for (const g of (data ?? []) as Gift[]) byRef.set(g.gateway_ref, g);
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
