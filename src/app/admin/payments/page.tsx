import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { heldLabel } from "@/lib/ops/held";
import { requirePlatformAdmin } from "@/lib/auth";
import { monthlyHealth, staleEvents, stalePending, totalsByCharity, MONTHLY_OVERDUE_HOURS, type PaidRow } from "@/lib/admin/payments-overview";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { refundsSoFar, type RecordedRefund } from "@/lib/admin/refunds-so-far";
import { heldForPerson, heldRowNeedsPerson, heldRowState, SPLIT_CLOSED_ACTIONS, type HeldItem } from "@/lib/admin/held-splits";
import { createAdminClient } from "@/lib/supabase/admin";
import { RemoveButton } from "@/components/forms/remove-button";
import { SafeForm } from "@/components/forms/safe-form";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/fields";
import { paymentActionNotice } from "@/lib/admin/payment-action-notice";
import { attentionLine, CHECKED_AT_MOST, formatCount, loadChargeChanged, loadHeldMonthly, type AttentionDb } from "@/lib/admin/monthly-attention";
import { acceptSplit, clearHold, closeRefundedEarly, closeSplit, markDonation, recordPartRefund, releaseHold, releaseMonthly } from "./actions";
import { givingGuardSummary } from "@/lib/donations/giving-guard";
import { GUARD_REASON_LABEL } from "@/lib/donations/giving-guard-rules";

const HELD = Object.keys(heldLabel);

export const metadata: Metadata = { title: "Payments" };

/** The charity name from an embedded row, which the database client types as one row or a list. */
const nameOf = (v: unknown): string => {
  const row = (Array.isArray(v) ? v[0] : v) as { name_en?: string } | null | undefined;
  return row?.name_en ?? "Charity";
};

/** Rows for a long list of ids, read 200 ids at a time (a request address has a length limit). Any error stops the page. */
async function inBatches<T>(ids: readonly string[], read: (batch: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const r = await read(ids.slice(i, i + 200));
    if (r.error) throw r.error;
    out.push(...(r.data ?? []));
  }
  return out;
}

/** The database answers at most 1 000 rows at a time, so a long list is read page by page (up to 50 000). */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const data: T[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const r = await page(from, from + 999);
    if (r.error) return { data: null, error: r.error, capped: false };
    data.push(...(r.data ?? []));
    if (!r.data || r.data.length < 1000) return { data, error: null, capped: false };
  }
  return { data, error: null, capped: true };
}

/** Payment health for the platform team: what is stuck, what needs a person, and what came in. */
export default async function PaymentsPage({ searchParams }: PageProps<"/admin/payments">) {
  await requirePlatformAdmin();
  // What the last button did (review 02/12/2026): only words from our own list, keyed by the address.
  const sp = await searchParams;
  const notice = paymentActionNotice(sp.done, sp.d);
  const db = createAdminClient();
  const now = new Date();
  const since = new Date(now.getTime() - 30 * 24 * 3_600_000).toISOString();

  const [pending, events, recentHeld, splitChecks, paid, monthly, holds, monthlyHeld, chargeChangedList] = await Promise.all([
    db.from("donations").select("id, created_at, total_charged_cents, charities(name_en)").eq("status", "pending").order("created_at").limit(500),
    db.from("gateway_events").select("id, gateway, event_type, received_at, payload").is("processed_at", null).order("received_at").limit(200),
    db.from("audit_log").select("id, action, created_at, entity_type, entity_id, details").in("action", HELD).gte("created_at", since).order("created_at", { ascending: false }).limit(50),
    // Every split check, however old and however many: one still waiting stays listed until a person handles it
    // (reviews 27/11 and 29/11/2026: reading only the newest 200, handled ones included, could still drop one).
    allRows((a, b) => db.from("audit_log").select("id, action, created_at, entity_type, entity_id, details").eq("action", "donation.split_mismatch").order("created_at", { ascending: false }).order("id").range(a, b)),
    allRows((a, b) => db.from("donations").select("charity_id, amount_cents, refunded_cents, contribution_cents, charities(name_en)").eq("status", "paid").neq("gateway", "recorded").gte("paid_at", since).order("id").range(a, b)),
    allRows((a, b) => db.from("recurring_donations").select("id, status, next_charge_at, last_attempt_at, amount_cents, contribution_cents, charities(name_en)").in("status", ["active", "paused", "failed"]).order("id").range(a, b)),
    // Paid gifts kept off s18A receipts until a person has looked (an open dispute, a refund to check).
    db.from("donations").select("id, amount_cents, refunded_cents, receipt_hold, paid_at, charities(name_en)").eq("status", "paid").not("receipt_hold", "is", null).order("paid_at").limit(200),
    // Monthly donations Givezy holds because a payment on them was disputed: the donor can't resume one until it is released.
    loadHeldMonthly(db as unknown as AttentionDb),
    // Monthly donations whose card charge changed since the donor agreed: they were told Givezy will ask them.
    loadChargeChanged(db as unknown as AttentionDb),
  ]);
  for (const r of [pending, events, recentHeld, splitChecks, paid, monthly, holds]) if (r.error) throw r.error;
  // The current state of each donation a held item is about, so a handled one says so.
  const donationIdsOf = (rows: readonly HeldItem[]) => rows.filter((a) => a.entity_type === "donation" && a.entity_id).map((a) => a.entity_id as string);
  const candidateIds = [...new Set([...donationIdsOf((recentHeld.data ?? []) as HeldItem[]), ...donationIdsOf((splitChecks.data ?? []) as HeldItem[])])];
  const statusById = new Map<string, string>();
  const leftById = new Map<string, number>();
  // Held split payments a person already closed as refunded to the donor (they stay "failed", so the log says so).
  const splitClosed = new Set<string>();
  if (candidateIds.length) {
    // In batches of 200, so the request address stays short however many there are.
    const [rows, closedRows] = await Promise.all([
      inBatches(candidateIds, (ids) => db.from("donations").select("id, status, amount_cents, refunded_cents").in("id", ids)),
      inBatches(candidateIds, (ids) => db.from("audit_log").select("entity_id").in("action", SPLIT_CLOSED_ACTIONS).in("entity_id", ids)),
    ]);
    for (const r of rows) {
      statusById.set(r.id as string, r.status as string);
      leftById.set(r.id as string, Number(r.amount_cents) - Number(r.refunded_cents ?? 0));
    }
    for (const c of closedRows) splitClosed.add(c.entity_id as string);
  }
  const review = { data: heldForPerson((recentHeld.data ?? []) as HeldItem[], (splitChecks.data ?? []) as HeldItem[], statusById, splitClosed) };
  const heldDonationIds = donationIdsOf(review.data);
  // The part refunds already recorded on each gift shown here, so a person compares with the provider before typing one.
  const refundGiftIds = [...new Set([...heldDonationIds, ...(holds.data ?? []).map((r) => r.id as string)])];
  let refundLines = new Map<string, string[]>();
  if (refundGiftIds.length) {
    const refundRows = await inBatches(refundGiftIds, (ids) => db.from("donation_refunds").select("donation_id, amount_cents, source, created_at").in("donation_id", ids));
    refundLines = refundsSoFar(refundRows as RecordedRefund[]);
  }
  const held = (holds.data ?? []).filter((r) => r.receipt_hold).map((r) => ({
    id: r.id as string,
    reason: String(r.receipt_hold),
    charity: nameOf(r.charities),
    paidAt: r.paid_at as string | null,
    amountCents: Number(r.amount_cents),
    leftCents: Number(r.amount_cents) - Number(r.refunded_cents ?? 0),
  }));

  const stuckPayments = stalePending(
    (pending.data ?? []).map((r) => ({ id: r.id as string, created_at: r.created_at as string, total_charged_cents: r.total_charged_cents as number, charity: nameOf(r.charities) })),
    now,
  );
  const stuckEvents = staleEvents(
    (events.data ?? []).map((e) => {
      const p = (e.payload ?? {}) as { reference?: string; data?: { reference?: string } };
      return { id: e.id as string, gateway: e.gateway as string, event_type: e.event_type as string, received_at: e.received_at as string, reference: p.data?.reference ?? p.reference ?? null };
    }),
    now,
  );
  const totals = totalsByCharity(
    (paid.data ?? []).map((r): PaidRow => ({ charity_id: r.charity_id as string, charity: nameOf(r.charities), amount_cents: r.amount_cents as number, refunded_cents: r.refunded_cents as number | null, contribution_cents: r.contribution_cents as number })),
  );
  const health = monthlyHealth(
    (monthly.data ?? []).map((r) => ({
      id: r.id as string, status: r.status as string, next_charge_at: r.next_charge_at as string | null, last_attempt_at: r.last_attempt_at as string | null,
      charity: nameOf(r.charities), amount_cents: r.amount_cents as number, contribution_cents: r.contribution_cents as number,
    })),
    now,
  );
  // Card-testing protection: refused gift starts today and recent alarms. A failure here never hides the rest of the page.
  const guard = await givingGuardSummary(now).catch((e) => (console.error("[admin/payments] guard summary", e), null));
  const alarmNames = new Map<string, string>();
  const alarmIds = [...new Set((guard?.alarms ?? []).map((a) => a.charityId).filter((id): id is string => Boolean(id)))];
  if (alarmIds.length) {
    const { data: names } = await db.from("charities").select("id, name_en").in("id", alarmIds);
    for (const n of names ?? []) alarmNames.set(n.id as string, n.name_en as string);
  }
  const blockedTotal = (guard?.blocked ?? []).reduce((sum, b) => sum + b.count, 0);

  // Where each held row stands: a row already handled stays listed (for 30 days) but isn't counted (02/12/2026).
  const stateOf = (a: HeldItem) => {
    const donationId = a.entity_type === "donation" ? a.entity_id : null;
    return heldRowState(a, donationId ? statusById.get(donationId) : undefined, donationId ? splitClosed.has(donationId) : false);
  };
  const heldOpen = review.data.filter((a) => heldRowNeedsPerson(stateOf(a))).length;
  const chargeChanged = chargeChangedList.list;
  const needsAttention = stuckPayments.length + stuckEvents.length + heldOpen + held.length + monthlyHeld.length + chargeChanged.length + health.failed.length + health.overdue;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-indigo">Payments</h1>
      {notice ? (
        <p
          role={notice.tone === "danger" ? "alert" : "status"}
          className={`rounded-control p-3 text-sm ${notice.tone === "success" ? "bg-success-soft text-success" : notice.tone === "warning" ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger"}`}
        >
          {notice.text}
        </p>
      ) : null}
      <p className={`rounded-control p-3 text-sm ${needsAttention || chargeChangedList.mayBeMore ? "bg-warning-soft text-warning" : "bg-success-soft text-success"}`} role="status">
        {attentionLine(needsAttention, chargeChangedList.mayBeMore)}
      </p>

      <Section title="Payments still pending" empty="None older than 30 minutes." count={stuckPayments.length}>
        <p className="mb-2 text-xs text-muted">The donor paid (or left) and we have not heard a result. Check the payment in the gateway&apos;s dashboard using the reference.</p>
        {stuckPayments.map((p) => (
          <Row key={p.reference} left={`${p.reference} · ${p.charity}`} right={`${formatRand(p.totalCents)} · ${ageText(p.minutes)}`} />
        ))}
      </Section>

      <section className="space-y-1 rounded-card border border-border bg-surface p-4 text-sm">
        <h2 className="font-semibold">Card-testing protection</h2>
        <p className="mb-2 text-xs text-muted">Gift starts refused in the last 24 hours, by reason, and alarms from the last 7 days. An alarm never blocks anyone: it means one charity had far more gift starts or declined cards than usual, which can be someone trying stolen cards. Check the payment provider&apos;s dashboard when one shows.</p>
        {guard === null ? <p className="text-warning">Couldn&apos;t load this just now. Refresh the page to try again.</p> : null}
        {guard && blockedTotal === 0 ? <p className="text-muted">No gift starts refused in the last 24 hours.</p> : null}
        {(guard?.blocked ?? []).map((b) => (
          <Row key={b.reason} left={GUARD_REASON_LABEL[b.reason]} right={`${b.count}`} />
        ))}
        {guard && guard.alarms.length === 0 ? <p className="text-muted">No alarms in the last 7 days.</p> : null}
        {(guard?.alarms ?? []).map((a) => (
          <Row
            key={`${a.at}-${a.charityId}-${a.kind}`}
            left={`${a.kind === "declines" ? "Many declined cards" : "Many gift starts"} · ${(a.charityId && alarmNames.get(a.charityId)) || "Charity"}`}
            right={formatDateTime(a.at)}
          />
        ))}
      </section>

      <Section title="Gateway messages not finished" empty="None." count={stuckEvents.length}>
        <p className="mb-2 text-xs text-muted">The gateway told us about a payment and we could not finish handling it. It is tried again whenever the gateway re-sends it.</p>
        {stuckEvents.map((e) => (
          <Row key={e.id} left={`${e.gateway} · ${e.type}${e.reference ? ` · ${e.reference}` : ""}`} right={formatDateTime(e.receivedAt)} />
        ))}
      </Section>

      <Section title="Held for a person" empty="None." count={review.data?.length ?? 0}>
        <p className="mb-2 text-xs text-muted">
          Payments, refunds and disputes the system would not decide on its own. Check each in the gateway&apos;s dashboard. A full refund is marked
          automatically, and so is part of a gift refunded when nothing else was charged with it; for anything else, mark the donation here once
          you have checked it. Refunded and charged-back donations stop counting in the charity&apos;s totals, campaigns and s18A receipts; a part
          refunded comes off the s18A receipt. Items from the last 30 days are listed here; a payment still waiting for the check of where its
          money landed stays until someone handles it.
        </p>
        {(review.data ?? []).map((a) => {
          const donationId = a.entity_type === "donation" ? (a.entity_id as string | null) : null;
          const status = donationId ? statusById.get(donationId) : undefined;
          const state = stateOf(a);
          // Without a matching donation, the gateway's reference is what to look up in its dashboard.
          const reference = (a.details as { reference?: string | null } | null)?.reference ?? null;
          // A provider refund that matched one already recorded by hand: say so, or a person records it a second time.
          const heldDetails = a.details as { matchesRecordedByHand?: boolean; amountCents?: number | null } | null;
          const matchesByHand = a.action === "donation.refund_review" && heldDetails?.matchesRecordedByHand === true;
          const matchedCents = matchesByHand && typeof heldDetails?.amountCents === "number" ? heldDetails.amountCents : null;
          // A provider refund at a different amount from one recorded by hand (01/12/2026): maybe the same refund.
          const other = a.details as { differsFromRecordedByHand?: boolean; amountCents?: number | null; recordedByHandCents?: number[] } | null;
          const differs = a.action === "donation.refund_review" && other?.differsFromRecordedByHand === true;
          return (
            <div key={a.id as string} className="border-t border-border py-1.5 first:border-t-0">
              <Row left={heldLabel[a.action as string] ?? (a.action as string)} right={formatDate(a.created_at as string)} />
              {matchesByHand ? (
                <p className="pt-1 text-xs text-muted">
                  The payment provider reported a part refund{matchedCents ? ` of ${formatRand(matchedCents)}` : ""}. A refund of the same amount was already recorded here by hand, so it
                  was not taken off the gift again. Same refund: nothing to record, clear the hold under &quot;Kept off s18A receipts&quot; below. A second,
                  separate refund: record it here and tick the box.
                </p>
              ) : null}
              {differs ? (
                <p className="pt-1 text-xs text-muted">
                  The payment provider reported a part refund{typeof other?.amountCents === "number" ? ` of ${formatRand(other.amountCents)}` : ""}, but this gift already has
                  {(other?.recordedByHandCents ?? []).length ? ` ${(other?.recordedByHandCents ?? []).map((c) => formatRand(c)).join(" and ")}` : " a refund"} recorded here by hand, so it was
                  not taken off the gift. Check at the payment provider which is right. A second, separate refund: record it here and tick the box. The same
                  refund typed in at the wrong amount: it can&apos;t be corrected here yet; ask for it to be corrected before clearing the hold.
                </p>
              ) : null}
              {donationId && state === "paid" ? (
                <div className="flex flex-wrap gap-3 pt-1 text-xs">
                  <span className="text-muted">Donation {donationId.slice(0, 8)}</span>
                  <ButtonForm action={markDonation.bind(null, donationId, "refunded")} label="Mark refunded" what={`donation ${donationId.slice(0, 8)}`} confirmText="Mark this donation refunded? It stops counting for the charity and on s18A receipts, and the donor is emailed that it was refunded. Only do this once the gateway shows the refund." />
                  <ButtonForm action={markDonation.bind(null, donationId, "charged_back")} label="Mark charged back" what={`donation ${donationId.slice(0, 8)}`} confirmText="Mark this donation charged back? It stops counting for the charity and on s18A receipts, a monthly donation paid with it stops, and the donor is emailed. This can't be taken back. Only do this once the gateway shows the dispute was lost." />
                  {a.action === "donation.dispute_opened" || a.action === "donation.dispute_resolved" ? (
                    <ButtonForm action={releaseHold.bind(null, donationId)} label="Dispute won: release the hold" what={`on donation ${donationId.slice(0, 8)}`} confirmText="Release the hold this dispute put on the donation? It goes back on the charity's s18A receipts, and the donor may resume a monthly donation it paused. Only do this once the gateway shows the dispute was won." />
                  ) : null}
                  {a.action === "donation.refund_review" && (leftById.get(donationId) ?? 0) > 0 ? (
                    <PartRefundForm donationId={donationId} leftCents={leftById.get(donationId) ?? 0} recorded={refundLines.get(donationId) ?? []} />
                  ) : null}
                </div>
              ) : donationId && state === "refunded_early" ? (
                <div className="flex flex-wrap gap-3 pt-1 text-xs">
                  <span className="text-muted">Donation {donationId.slice(0, 8)} was refunded before it was confirmed</span>
                  <ButtonForm action={closeRefundedEarly.bind(null, donationId)} label="Close: nothing owed" what={`donation ${donationId.slice(0, 8)}`} confirmText="Close this payment as refunded before it was confirmed? It ends unpaid, nothing is owed, and it isn't counted as a declined card. Only do this once the gateway shows the refund." />
                </div>
              ) : donationId && state === "split_open" ? (
                // Held because the provider didn't say the money reached the charity's own account (25/11/2026): check
                // at the provider first, then one of these two.
                <div className="flex flex-wrap gap-3 pt-1 text-xs">
                  <span className="text-muted">Donation {donationId.slice(0, 8)}: check at the payment provider where the money landed</span>
                  <ButtonForm action={acceptSplit.bind(null, donationId)} label="It reached the charity: mark paid" what={`donation ${donationId.slice(0, 8)}`} confirmText="Mark this payment paid? Only do this once the payment provider shows the charity's share went into the charity's own account. The donor then gets their confirmation, and the gift counts for the charity and on its s18A receipt." />
                  <ButtonForm action={closeSplit.bind(null, donationId)} label="Refunded to the donor: close" what={`donation ${donationId.slice(0, 8)}`} confirmText="Close this payment unpaid? Only do this once you have refunded the donor at the payment provider. Nothing is owed, and it isn't counted as a declined card." />
                </div>
              ) : donationId && state === "split_closed" ? (
                <p className="pt-1 text-xs text-muted">Donation {donationId.slice(0, 8)} was closed: refunded to the donor, nothing owed.</p>
              ) : donationId && state === "closed_unpaid" ? (
                <p className="pt-1 text-xs text-muted">Donation {donationId.slice(0, 8)} is now closed unpaid: nothing is owed, and it isn&apos;t counted as a declined card.</p>
              ) : donationId && status ? (
                <p className="pt-1 text-xs text-muted">Donation {donationId.slice(0, 8)} is now {status.replace("_", " ")}.</p>
              ) : !donationId && reference ? (
                <p className="pt-1 text-xs text-muted">Gateway reference: <span className="font-mono">{reference}</span></p>
              ) : null}
            </div>
          );
        })}
      </Section>

      <Section title="Kept off s18A receipts" empty="None. Every paid gift can go on its s18A receipt." count={held.length}>
        <p className="mb-2 text-xs text-muted">
          Paid gifts the yearly s18A receipts leave out until a person has looked: an open dispute, or a refund to check. Check each in the
          gateway&apos;s dashboard. Record any part of the gift that was refunded, then release the hold so what is left is receipted. A gift
          whose dispute was lost: mark it charged back above.
        </p>
        {held.map((h) => (
          <div key={h.id} className="border-t border-border py-1.5 first:border-t-0">
            <Row left={`${h.reason.charAt(0).toUpperCase()}${h.reason.slice(1)} · ${h.charity}`} right={h.paidAt ? formatDate(h.paidAt) : ""} />
            <p className="pt-1 text-xs text-muted">
              Donation {h.id.slice(0, 8)} · gift {formatRand(h.amountCents)}
              {h.leftCents !== h.amountCents ? ` · ${formatRand(h.leftCents)} left after refunds` : ""}
            </p>
            <div className="flex flex-wrap items-start gap-3 pt-1 text-xs">
              <ButtonForm action={clearHold.bind(null, h.id)} label="Release the hold" what={`on the s18A receipt of donation ${h.id.slice(0, 8)}`} confirmText={`Release the hold? ${formatRand(h.leftCents)} of this gift goes back on the charity's s18A receipts. Only do this once the gateway shows nothing more is owed back.`} />
              {h.leftCents > 0 ? <PartRefundForm donationId={h.id} leftCents={h.leftCents} recorded={refundLines.get(h.id) ?? []} /> : null}
            </div>
          </div>
        ))}
      </Section>

      <Section title="Monthly donations held for a dispute" empty="None. No monthly donation is held." count={monthlyHeld.length}>
        <p className="mb-2 text-xs text-muted">
          Paused by Givezy because a payment on them was disputed (a chargeback). Nothing is collected, and the donor can&apos;t resume one
          until it is released here. Check the dispute in the gateway&apos;s dashboard first. A dispute that was lost: mark the gift charged
          back under Held for a person, which stops the monthly donation for good.
        </p>
        {monthlyHeld.map((m) => (
          <div key={m.id} className="border-t border-border py-1.5 first:border-t-0">
            <Row left={`${m.charity} · ${formatRand(m.monthCents)} a month`} right={m.pausedAt ? `Paused ${formatDate(m.pausedAt)}` : "Paused"} />
            <div className="flex flex-wrap items-start gap-3 pt-1 text-xs">
              <ButtonForm
                action={releaseMonthly.bind(null, m.id)}
                label="Release"
                what={`monthly donation ${m.id.slice(0, 8)}`}
                confirmText="Release this monthly donation? It stays paused and nothing is charged, but the donor can then resume it from their account. Only do this once the gateway shows the dispute was won or withdrawn."
              />
            </div>
          </div>
        ))}
      </Section>

      <Section
        title="Card charge changed since the donor agreed"
        empty={
          chargeChangedList.mayBeMore
            ? `None among the first ${formatCount(CHECKED_AT_MOST)} monthly donations checked. There are more than that, and they weren't checked here.`
            : chargeChangedList.ratesKnown
              ? "None. Every monthly donation that covers the card charge still has the card charge the donor agreed to at today's rates."
              : "None flagged. The card-charge rates aren't set for the payment provider in use, so today's card charge can't be compared."
        }
        count={chargeChanged.length}
      >
        {chargeChangedList.mayBeMore ? (
          <p className="mb-2 rounded-control bg-warning-soft p-2 text-xs text-warning">
            Only the first {formatCount(CHECKED_AT_MOST)} monthly donations that cover the card charge were checked. There may be more whose card
            charge changed: they aren&apos;t listed or counted here.
          </p>
        ) : null}
        <p className="mb-2 text-xs text-muted">
          These donors cover the card charge and agreed to a monthly amount with the card charge of that day. The rates have changed
          since, so the card charge today would be different. We still collect the amount they agreed to, and their account page tells
          them Givezy will ask them before that changes. Ask each donor whether they agree to the new amount. There is no button for
          that yet: a donor who agrees starts a new monthly donation at today&apos;s amount and cancels this one.
        </p>
        {chargeChanged.map((m) => (
          <div key={m.id} className="border-t border-border py-1.5 first:border-t-0">
            <Row left={`${m.donor}${m.email ? ` · ${m.email}` : ""} · ${m.charity}`} right={m.since ? `Since ${formatDate(m.since)}` : "Not charged since the change"} />
            <p className="pt-1 text-xs text-muted">
              Agreed {formatRand(m.monthCents)} a month, with a card charge of {formatRand(m.agreedChargeCents)}.{" "}
              {m.todayChargeCents === null
                ? "Today's card-charge rates aren't set, so today's card charge can't be shown."
                : `At today's rates the card charge would be ${formatRand(m.todayChargeCents)}.`}
            </p>
          </div>
        ))}
      </Section>

      <Section title="Monthly donations" empty="" count={health.failed.length + health.overdue}>
        <p className="text-sm">
          {health.active} active · {health.paused} paused · {health.failed.length} stopped after failed attempts
        </p>
        <p className="mt-1 text-xs text-muted">
          {health.lastAttemptAt ? `Last collection attempt: ${formatDateTime(health.lastAttemptAt)}.` : "No collection has been attempted yet."}
        </p>
        {health.overdue > 0 ? (
          <p role="status" className="mt-2 rounded-control bg-warning-soft p-2 text-sm text-warning">
            {health.overdue} monthly {health.overdue === 1 ? "donation is" : "donations are"} more than {MONTHLY_OVERDUE_HOURS} hours late. The monthly job may not be running.
          </p>
        ) : null}
        {health.failed.map((f) => (
          <Row key={f.id} left={`Stopped: ${f.charity}`} right={`${formatRand(f.monthlyCents)} a month`} />
        ))}
      </Section>

      <section className="space-y-2 rounded-card border border-border bg-surface p-4 text-sm">
        <h2 className="font-semibold">Last 30 days, by charity</h2>
        <p className="text-xs text-muted">From our own records of confirmed payments. Compare with the gateway&apos;s settlement report. The donation goes to the charity; the contribution is Givezy&apos;s. Donations count what is left after part refunds, so they can be less than the gateway&apos;s report shows.</p>
        {totals.list.length === 0 ? <p className="text-muted">No confirmed payments in the last 30 days.</p> : null}
        {totals.list.map((t) => (
          <Row key={t.charity} left={`${t.charity} · ${t.count} ${t.count === 1 ? "payment" : "payments"}`} right={`${formatRand(t.donationCents)}${t.contributionCents ? ` + ${formatRand(t.contributionCents)}` : ""}`} />
        ))}
        {totals.list.length > 0 ? (
          <div className="flex justify-between gap-3 border-t border-border pt-2 font-semibold">
            <span>All charities · {totals.count}</span>
            <span>{formatRand(totals.donationCents)}{totals.contributionCents ? ` + ${formatRand(totals.contributionCents)}` : ""}</span>
          </div>
        ) : null}
        {paid.capped ? <p className="text-xs text-warning">Showing the first 50 000 payments only.</p> : null}
      </section>
    </div>
  );
}

/**
 * Record the part of a paid gift that was refunded. A fresh entry id each time the page is shown, so pressing the
 * button twice records it once. Asks first: it can't be taken back here.
 */
function PartRefundForm({ donationId, leftCents, recorded }: { donationId: string; leftCents: number; recorded: string[] }) {
  return (
    <ActionForm
      action={recordPartRefund.bind(null, donationId, randomUUID())}
      submitLabel="Record part refunded"
      pendingLabel="Saving…"
      confirm="Record this part of the gift as refunded? It comes off the s18A receipt, the donor is emailed, and it can't be taken back here. Only do this once the gateway shows the refund."
      className="w-full max-w-sm"
    >
      <div className="text-xs">
        <p className="font-medium">Part refunds already recorded on this gift</p>
        {recorded.length ? (
          <ul className="list-disc pl-4 text-muted">
            {recorded.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">None yet.</p>
        )}
      </div>
      <TextField
        name="amount"
        label="Part of the gift refunded, in Rand"
        hint={`Only the gift's share, not the contribution or card charge. At most ${formatRand(leftCents)}.`}
        inputMode="decimal"
        required
      />
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" name="separate" className="mt-0.5" />
        <span>This is a second, separate refund (only if this gift already has a refund recorded)</span>
      </label>
    </ActionForm>
  );
}

/**
 * One button that changes a payment, asking first. A SafeForm, so a press offline (or a lost connection) stays on the
 * page and says nothing was changed, instead of throwing the whole admin page to the error screen (02/12/2026).
 */
function ButtonForm({ action, label, what, confirmText }: { action: () => Promise<void>; label: string; what: string; confirmText: string }) {
  return (
    <SafeForm action={action} confirmText={confirmText} nothingChanged>
      <RemoveButton label={label} what={what} ask={false} />
    </SafeForm>
  );
}

function ageText(min: number) {
  return min < 120 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} days`;
}

function Section({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1 rounded-card border border-border bg-surface p-4 text-sm">
      <h2 className="font-semibold">{title}</h2>
      {count === 0 && empty ? <p className="text-muted">{empty}</p> : children}
    </section>
  );
}

function Row({ left, right }: { left: string; right: string }) {
  return (
    <div className="flex justify-between gap-3 border-t border-border py-1.5 first:border-t-0">
      <span className="min-w-0 break-words">{left}</span>
      <span className="shrink-0 text-right text-muted">{right}</span>
    </div>
  );
}
