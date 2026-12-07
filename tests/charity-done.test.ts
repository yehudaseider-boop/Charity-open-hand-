/** The dashboard's core flow: what just happened, taking it back, what to do next. */
import { describe, expect, it } from "vitest";
import { ASK_FIRST, canUndo, describeDone, describeUndone, headlineOf, minutesLeft, UNDO_MINUTES, type ActionKind } from "@/lib/charity/done";

const ALL: ActionKind[] = [
  "profile_saved", "logo_changed", "cover_changed", "donation_emails_on", "donation_emails_off", "campaign_started", "campaign_ended",
  "update_posted", "update_removed", "photo_added", "photo_removed", "organisation_saved", "address_saved", "contact_saved", "bank_saved",
  "document_uploaded", "document_removed", "application_submitted", "thank_you_sent", "donor_thanked", "receipts_approved", "gift_recorded", "gifts_imported", "gifts_removed", "proof_added", "proof_removed", "member_added", "member_removed", "appeal_sent",
  "contacts_imported", "contacts_removed", "certificate_approved", "certificate_edited", "certificate_declined", "certificate_reopened", "s18a_reminders_sent",
];
const ctx = { base: "/charity-admin/c1", publicUrl: "/c/meals", approved: true };

describe("what just happened, and what next", () => {
  it("every action says what happened in a sentence, and offers one next step on the dashboard or the public page", () => {
    for (const kind of ALL) {
      const d = describeDone(kind, { title: "Winter food parcels", fileName: "letter.pdf", label: "Bank confirmation letter", last4: "1234", month: "October 2026", sent: 18 }, ctx);
      expect(d.what.length, kind).toBeGreaterThan(10);
      expect(d.what, kind).toMatch(/[.]$/);
      expect(d.what, kind).not.toMatch(/!/);
      expect(d.next, kind).not.toBeNull();
      expect(d.next!.href.startsWith("/charity-admin/c1") || d.next!.href === "/c/meals", kind).toBe(true);
    }
  });

  it("names the thing that changed", () => {
    expect(describeDone("campaign_started", { title: "Winter food parcels" }, ctx).what).toBe('"Winter food parcels" is live. Donors can give to it now.');
    expect(describeDone("thank_you_sent", { month: "October 2026", sent: 18, failed: 1 }, ctx).what).toBe("Your thank-you for October 2026 went to 18 donors. 1 email could not be sent.");
    expect(describeDone("bank_saved", { last4: "1234" }, ctx).what).toContain("ending 1234");
  });

  it("a monthly thank-you whose emails were cut off says plainly they may have gone, never 'nobody was left' (review 23/11/2026)", () => {
    expect(describeDone("thank_you_sent", { month: "October 2026", sent: 0, failed: 2, maybeSent: 2, remaining: 0 }, ctx).what).toBe(
      "Your thank-you for October 2026 is saved, but no email was confirmed as sent. We couldn't confirm 2 emails: the connection dropped before the email service answered, so they may have gone. They won't be sent again, so nobody gets it twice.",
    );
    expect(describeDone("thank_you_sent", { month: "October 2026", sent: 3, failed: 2, maybeSent: 1, remaining: 0 }, ctx).what).toBe(
      "Your thank-you for October 2026 went to 3 donors. 1 email could not be sent. We couldn't confirm 1 email: the connection dropped before the email service answered, so it may have gone. It won't be sent again, so nobody gets it twice.",
    );
    const rest = describeDone("thank_you_sent", { month: "October 2026", sent: 0, failed: 1, maybeSent: 1, remaining: 4 }, ctx);
    expect(rest.what).toContain("press Send the rest to send them");
    expect(rest.what).toContain("may have gone");
    expect(rest.next!.label).toBe("Send the rest");
  });

  it("before approval, says when donors will see it, and doesn't link to a page that isn't public yet", () => {
    const early = { ...ctx, approved: false };
    expect(describeDone("campaign_started", { title: "Roof" }, early).what).toContain("once your application is approved");
    expect(describeDone("profile_saved", {}, early).next!.href).toBe("/charity-admin/c1/updates");
    expect(describeDone("profile_saved", {}, ctx).next!.href).toBe("/c/meals");
  });

  it("registration steps lead on to the next step", () => {
    expect(describeDone("organisation_saved", {}, ctx).next!.href).toBe("/charity-admin/c1/application?step=address");
    expect(describeDone("bank_saved", {}, ctx).next!.href).toBe("/charity-admin/c1/application?step=documents");
  });

  it("after Undo, every action says what is back; the ones that can't be taken back say so", () => {
    for (const kind of ALL) expect(describeUndone(kind, { title: "Roof" }).length, kind).toBeGreaterThan(10);
    expect(ASK_FIRST).toEqual(["application_submitted", "thank_you_sent", "donor_thanked", "gifts_removed", "proof_removed", "member_removed", "appeal_sent", "contacts_removed", "certificate_declined", "s18a_reminders_sent", "donors_thanked"]);
    for (const kind of ASK_FIRST) expect(describeUndone(kind, {})).toBe("This can't be taken back.");
  });
});

describe("taking it back", () => {
  const at = (min: number) => new Date(Date.parse("2026-10-18T10:00:00Z") + min * 60_000);
  const row = { undo: { type: "delete" }, undone_at: null, created_at: "2026-10-18T10:00:00Z" };

  it(`is offered for ${UNDO_MINUTES} minutes, once, and only when the action stored what it needs`, () => {
    expect(canUndo(row, at(1))).toBe(true);
    expect(canUndo(row, at(UNDO_MINUTES))).toBe(true);
    expect(canUndo(row, at(UNDO_MINUTES + 1))).toBe(false);
    expect(canUndo({ ...row, undone_at: "2026-10-18T10:05:00Z" }, at(6))).toBe(false);
    expect(canUndo({ ...row, undo: null }, at(1))).toBe(false);
  });

  it("counts down the minutes left, rounding up", () => {
    expect(minutesLeft(row.created_at, at(0))).toBe(30);
    expect(minutesLeft(row.created_at, at(29.5))).toBe(1);
    expect(minutesLeft(row.created_at, at(31))).toBe(0);
  });
});

describe("the panel's headline (06/12/2026: a save must be hard to miss)", () => {
  it("every action has a short headline with no exclamation mark", () => {
    for (const kind of ALL) {
      const h = headlineOf(kind, { sent: 3 });
      expect(h.text.length, kind).toBeGreaterThan(2);
      expect(h.text.length, kind).toBeLessThanOrEqual(26);
      expect(h.text, kind).not.toMatch(/[!.]/);
    }
  });

  it("says Saved and Gift recorded when it all went through", () => {
    expect(headlineOf("profile_saved", {})).toEqual({ text: "Saved", partly: false });
    expect(headlineOf("gift_recorded", { proof: "added" })).toEqual({ text: "Gift recorded", partly: false });
    expect(headlineOf("gift_recorded", {})).toEqual({ text: "Gift recorded", partly: false });
  });

  it("never shows a plain green success when part of it failed", () => {
    expect(headlineOf("profile_saved", { categoriesNotSaved: true })).toEqual({ text: "Partly saved", partly: true });
    expect(headlineOf("gift_recorded", { proof: "failed" }).partly).toBe(true);
    expect(headlineOf("gift_recorded", { proof: "off" }).partly).toBe(true);
    expect(headlineOf("gifts_imported", { gifts: 3, leftOut: 1 }).partly).toBe(true);
    expect(headlineOf("thank_you_sent", { sent: 18, failed: 1 }).partly).toBe(true);
    expect(headlineOf("appeal_sent", { sent: 0, waiting: 0 })).toEqual({ text: "Saved, nobody emailed", partly: true });
    expect(headlineOf("appeal_sent", { sent: 5, failed: 2 }).partly).toBe(true);
    expect(headlineOf("appeal_sent", { sent: 5 }).partly).toBe(false);
    expect(headlineOf("thank_you_sent", { sent: 0 })).toEqual({ text: "Nobody emailed", partly: true });
    expect(headlineOf("s18a_reminders_sent", { sent: 0 })).toEqual({ text: "No reminders sent", partly: true });
    expect(headlineOf("s18a_reminders_sent", { sent: 0, unknown: 2 })).toEqual({ text: "Reminders not confirmed", partly: true });
    expect(headlineOf("s18a_reminders_sent", { sent: 4, interrupted: true }).partly).toBe(true);
    expect(headlineOf("s18a_reminders_sent", { sent: 4 }).partly).toBe(false);
    expect(headlineOf("certificate_declined", { emailed: "sent" }).partly).toBe(false);
    expect(headlineOf("certificate_declined", { emailed: "no_address" }).partly).toBe(false);
    expect(headlineOf("certificate_declined", { emailed: "unknown" }).partly).toBe(true);
    expect(headlineOf("certificate_declined", {}).partly).toBe(true);
    expect(headlineOf("member_added", { already: true })).toEqual({ text: "Nothing changed", partly: true });
    expect(headlineOf("journey_existing_added", { added: 0 }).partly).toBe(true);
    expect(headlineOf("journey_winback_added", { added: 3 }).partly).toBe(false);
  });
});

describe("a viewer doesn't see the contact's details in the done panel (07/12/2026)", () => {
  const d = { email: "thandi@meals.org.za", status: "approved" };
  it("names the contact's email only for someone who may see the charity's details", () => {
    expect(describeDone("contact_saved", d, { ...ctx, details: true }).what).toBe("Your contact person is saved. We'll email thandi@meals.org.za about your charity.");
    expect(describeDone("contact_saved", d, { ...ctx, details: false }).what).toBe("Your contact person is saved. We'll email them about your charity.");
    // Left out, it isn't named.
    expect(describeDone("contact_saved", d, ctx).what).not.toContain("@");
  });
});
