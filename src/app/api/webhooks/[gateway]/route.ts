import { NextResponse, type NextRequest } from "next/server";
import { confirmPayment } from "@/lib/donations/confirm";
import { handleDispute, handleRefund } from "@/lib/donations/reverse";
import type { DisputeFinding } from "@/lib/gateway/types";
import { logAudit } from "@/lib/audit";
import { gatewayForEvents } from "@/lib/gateway";
import { alertGivezy } from "@/lib/ops/alert";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The longest this may run (13/11/2026): checking a payment with the provider can take up to 20 seconds, and the
 * confirmation emails follow. If it is ever cut off, the provider sends the message again and it is handled once.
 */
export const maxDuration = 60;

/**
 * Payment notifications from the gateway.
 * 1. Check the signature (reject anything we can't verify).
 * 2. Store the event once. A repeat delivery is acknowledged and ignored,
 *    unless the first delivery never finished processing: then it is retried.
 * 3. Ask the gateway's API directly before marking anything paid.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/webhooks/[gateway]">) {
  const { gateway: name } = await ctx.params;
  let gateway;
  try {
    gateway = gatewayForEvents(name);
  } catch {
    return new NextResponse("Unknown gateway", { status: 404 });
  }

  const raw = await request.text();
  let event = await gateway.parseWebhook(raw, request.headers);
  if (!event) return new NextResponse("Bad signature", { status: 401 });

  const db = createAdminClient();
  const { data: stored, error } = await db
    .from("gateway_events")
    .upsert(
      { gateway: gateway.name, event_id: event.eventId, event_type: event.type, payload: event.raw as object },
      { onConflict: "gateway,event_id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) return new NextResponse("Error", { status: 500 });

  let eventRowId = stored?.[0]?.id;
  // This delivery stored the event: the first time it arrived (a repeat finds the row already there).
  const firstDelivery = Boolean(eventRowId);
  if (!eventRowId) {
    // Seen before. Only skip it if that delivery was fully processed; if it
    // failed part-way (say the gateway's API was down), process it now.
    const { data: earlier, error: lookupError } = await db
      .from("gateway_events")
      .select("id, processed_at")
      .eq("gateway", gateway.name)
      .eq("event_id", event.eventId)
      .single();
    if (lookupError || !earlier) return new NextResponse("Error", { status: 500 });
    if (earlier.processed_at) return NextResponse.json({ ok: true, duplicate: true });
    eventRowId = earlier.id;
  }

  // An event the gateway must be asked about first (a refund or dispute looked up by the gateway's own id) is looked up
  // only now that it is stored (code review 27/11/2026). If the lookup fails (an outage, a missing permission) or the
  // answer isn't final yet, the event stays stored and unfinished: listed in Admin, Payments and the daily email, and
  // looked up again when the gateway sends it again. Never lost, and handled only once.
  let lookedUp = false;
  if (event.needsLookup && gateway.completeWebhook) {
    try {
      event = await gateway.completeWebhook(event);
      lookedUp = true;
    } catch (e) {
      console.error(`[webhook] ${gateway.name} event ${event.eventId} not looked up yet`, e);
      // A chargeback has a deadline for evidence: the team hears at once even when the lookup fails, once per event
      // (only on the delivery that stored it, never on every retry). It is still retried (code review 02/12/2026).
      if (event.type === "dispute_opened" && firstDelivery) {
        await alertGivezy("a donor disputed a payment (chargeback)", [
          "The payment provider opened a dispute on a payment, but we couldn't look up which payment yet, so it has no reference here. We keep trying.",
          "It is in Admin, Payments under the gateway messages not finished. Find the dispute in the payment provider's dashboard and answer it before its deadline, with the charity's help if needed.",
        ]);
      }
      return new NextResponse("Still checking", { status: 503, headers: { "Retry-After": "60" } });
    }
  }

  // confirmPayment is safe to repeat: a donation only moves pending -> paid/failed once.
  // Only an event we have finished with is marked processed. Anything unfinished
  // (still pending at the gateway, or a database or gateway error) leaves
  // processed_at empty and answers with an error status, so the gateway sends the
  // event again and the repeat is processed (see the lookup above).
  if (event.reference && (event.type === "payment_succeeded" || event.type === "payment_failed")) {
    let outcome;
    try {
      outcome = await confirmPayment(event.reference);
    } catch (e) {
      console.error(`[webhook] ${gateway.name} event ${event.eventId} not finished`, e);
      return new NextResponse("Try again", { status: 500, headers: { "Retry-After": "60" } });
    }
    if (outcome === "pending") {
      return new NextResponse("Still confirming", { status: 503, headers: { "Retry-After": "60" } });
    }
    if (outcome === "not_found" || outcome === "review") {
      // Needs a person. The audit log is the durable follow-up (review is logged by
      // confirmPayment); a repeat delivery would not change the answer.
      if (outcome === "not_found") {
        await logAudit({
          actorUserId: null,
          action: "webhook.unmatched_payment",
          entityType: "gateway_event",
          entityId: eventRowId,
          details: { gateway: gateway.name, eventId: event.eventId, reference: event.reference },
        });
      }
    }
  }
  // Refunds and disputes: a full refund marks the donation refunded; anything else is held for a person
  // (Admin, Payments). Signed by the gateway, so trusted; repeats change nothing twice.
  if (event.type === "refund_processed" || event.type === "dispute_opened" || event.type === "dispute_resolved") {
    try {
      // The provider that signed the message: a gift paid through another provider is never touched (02/12/2026).
      if (event.type === "refund_processed") await handleRefund(gateway.name, event.reference, event.amountCents ?? null, eventRowId, event.currency ?? null);
      else {
        // A closed dispute: ask the provider directly how it ended (only a provider whose wording is confirmed can).
        // If that fails, it is left with a person, as before: never retried, never guessed (Yehuda, 10/12/2026).
        let finding: DisputeFinding | null = null;
        if (event.type === "dispute_resolved" && gateway.lookupDispute) {
          finding = await gateway.lookupDispute(event).catch((e) => {
            console.error(`[webhook] ${gateway.name} event ${event.eventId}: dispute outcome not looked up, left with a person`, e);
            return null;
          });
        }
        await handleDispute(gateway.name, event.reference, event.type === "dispute_opened" ? "opened" : "resolved", event.detail ?? null, eventRowId, finding);
      }
    } catch (e) {
      console.error(`[webhook] ${gateway.name} event ${event.eventId} not finished`, e);
      return new NextResponse("Try again", { status: 500, headers: { "Retry-After": "60" } });
    }
  }
  // A refund that failed at the gateway gave nothing back: nothing changes on the gift. Recorded for a person (Admin,
  // Payments, and the daily email) and finished, so it is not sent again (code review 02/12/2026).
  if (event.type === "refund_failed") {
    try {
      // The donor is waiting for money that didn't come: the team hears now, once (payment check, 10/12/2026),
      // before the audit write, so a failed write and its retry (no longer the first delivery) can't lose it.
      if (firstDelivery) {
        await alertGivezy("a refund failed at the payment provider", [
          `The payment provider couldn't pay back a refund on payment ${event.reference ?? "(no reference)"}. The donor hasn't had the money back, and nothing changed on the gift here.`,
          "Check it in the payment provider's dashboard and try the refund again there, or pay it back another way, then let the donor know.",
        ]);
      }
      await logAudit({
        actorUserId: null,
        action: "refund.failed_at_provider",
        entityType: "gateway_event",
        entityId: eventRowId,
        details: { gateway: gateway.name, eventId: event.eventId, reference: event.reference, amountCents: event.amountCents ?? null, currency: event.currency ?? null },
      });
    } catch (e) {
      console.error(`[webhook] ${gateway.name} event ${event.eventId} not finished`, e);
      return new NextResponse("Try again", { status: 500, headers: { "Retry-After": "60" } });
    }
  }
  const { error: doneError } = await db
    .from("gateway_events")
    // What the lookup found replaces what the message alone said.
    .update({ processed_at: new Date().toISOString(), ...(lookedUp ? { event_type: event.type, payload: event.raw as object } : {}) })
    .eq("id", eventRowId);
  if (doneError) return new NextResponse("Error", { status: 500 });
  return NextResponse.json({ ok: true });
}
