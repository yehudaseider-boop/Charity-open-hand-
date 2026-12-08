import { isolate, plural } from "@/lib/text";
import { reviewWithin } from "@/lib/charity/review-time";
import { taxYearName } from "@/lib/dates";
import { REMINDER_SKIPS, reminderOutcome } from "@/lib/charity/s18a-reminder";
import { WEEKLY_LIMIT } from "@/lib/charity/weekly-limit-rule";
import { EXISTING_SKIPS, existingOutcome, journeyName, parseRefKey, winbackOutcome } from "@/lib/charity/journey";
import { ROLE_LABEL } from "./permissions";

/** "2026/27" from a stored tax year, or empty when it is missing. */
const yearName = (y: unknown) => (Number.isInteger(Number(y)) && Number(y) > 2000 ? taxYearName(Number(y)) : "");
/** A donor's name as typed, isolated in the sentence (the plain-string <bdi>), or the words to use without one. */
const nameOf = (d: Details, otherwise: string) => (d.name ? isolate(String(d.name)) : otherwise);
/**
 * The charity dashboard's core flow (18/10/2026, Yehuda): after every action, say what just happened,
 * offer to take it back, and point to what to do next. All the words live here, so they can be
 * changed in one place. Pure: no database, no clock (the caller passes "now").
 */

/** How long an action can be taken back. */
export const UNDO_MINUTES = 30;

export type ActionKind =
  | "profile_saved"
  | "logo_changed"
  | "cover_changed"
  | "video_saved"
  | "video_removed"
  | "focus_saved"
  | "focus_removed"
  | "donation_emails_on"
  | "donation_emails_off"
  | "campaign_started"
  | "campaign_ended"
  | "update_posted"
  | "update_removed"
  | "photo_added"
  | "photo_removed"
  | "organisation_saved"
  | "address_saved"
  | "contact_saved"
  | "bank_saved"
  | "document_uploaded"
  | "document_removed"
  | "application_submitted"
  | "thank_you_sent"
  | "thank_you_wording_saved"
  | "donor_thanked"
  | "receipts_approved"
  | "gift_recorded"
  | "gifts_imported"
  | "gifts_removed"
  | "proof_added"
  | "proof_removed"
  | "member_added"
  | "member_removed"
  | "role_changed"
  | "appeal_sent"
  | "contacts_imported"
  | "contacts_removed"
  | "sars_details_saved"
  | "certificate_approved"
  | "certificate_edited"
  | "certificate_declined"
  | "certificate_reopened"
  | "s18a_reminders_sent"
  | "journey_saved"
  | "journey_on"
  | "journey_off"
  | "journey_existing_added"
  | "journey_winback_added"
  | "donors_thanked"
  | "donors_tagged";

/** Actions that can never be taken back: the dashboard asks first instead (Yehuda, 18/10/2026). */
export const ASK_FIRST: ActionKind[] = ["application_submitted", "thank_you_sent", "donor_thanked", "gifts_removed", "proof_removed", "member_removed", "appeal_sent", "contacts_removed", "certificate_declined", "s18a_reminders_sent", "donors_thanked"];

export type Details = Record<string, string | number | boolean | null | undefined>;
export type Context = {
  base: string;
  publicUrl: string | null;
  approved: boolean;
  /**
   * True only for someone who may see the charity's contact details (permission "details": not a viewer, 07/12/2026).
   * Left out, the sentences don't name the contact's email address or phone number.
   */
  details?: boolean;
};
/** "Bank confirmation letter" -> "bank confirmation letter", but "NPO registration certificate" stays as it is. */
export const lowerFirst = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);

export type Done = { what: string; next: { label: string; href: string } | null };

/** A full stop after names that may end in an initial ("Priya M."), never two. */
const stop = (s: string) => (/[.!?][\u2066-\u2069]*$/.test(s) ? s : `${s}.`);

const quote = (s: unknown) => `"${String(s ?? "").trim() || "it"}"`;

/**
 * Where donors' replies go: the charity's contact email (recorded with the thank-you), named only for someone who may
 * see the charity's contact details (not a viewer, 07/12/2026).
 */
function replyLine(d: Details, c: Context): string {
  if (!d.replyTo) return "";
  return c.details ? ` If they reply, it goes to ${String(d.replyTo)}.` : " If they reply, it goes to your charity's contact email.";
}

function seePage(c: Context, otherwise: { label: string; href: string }) {
  return c.approved && c.publicUrl ? { label: "See your page as donors see it", href: c.publicUrl } : otherwise;
}

/** What just happened, and the one next step, for an action that went through. */
export function describeDone(kind: ActionKind, d: Details, c: Context): Done {
  const app = (step: string) => `${c.base}/application?step=${step}`;
  switch (kind) {
    case "profile_saved":
      return {
        what: d.categoriesNotSaved
          ? "Your public profile is saved, but your categories didn't all save. Check them below and save again."
          : c.approved ? "Your public profile is saved. Donors see the changes now." : "Your public profile is saved. Donors see it once your application is approved.",
        next: seePage(c, { label: "Next: add photos and an update", href: `${c.base}/updates` }),
      };
    case "thank_you_wording_saved":
      return {
        what: d.cleared
          ? "Back to Givezy's wording. The thank-you email after each gift no longer carries a note from you."
          : "Your thank-you note is saved. Donors see it in the thank-you email after each gift from now on, and wherever we thank them for a gift.",
        next: { label: "See your donors", href: `${c.base}/donors` },
      };
    case "logo_changed":
      return { what: "Your new logo is up.", next: seePage(c, { label: "Back to your public profile", href: `${c.base}/profile` }) };
    case "cover_changed":
      return { what: "Your new cover image is up.", next: seePage(c, { label: "Back to your public profile", href: `${c.base}/profile` }) };
    case "video_saved":
      return {
        what: c.approved
          ? `Your video is on your page. Nothing loads from ${String(d.site ?? "the video site")} until a visitor presses play.`
          : "Your video is saved. Donors see it once your application is approved.",
        next: seePage(c, { label: "Back to your public profile", href: `${c.base}/profile` }),
      };
    case "video_removed":
      return { what: "Your video is removed from your page and from the app.", next: seePage(c, { label: "Back to your public profile", href: `${c.base}/profile` }) };
    case "focus_saved": {
      const days = `${String(d.from ?? "")} to ${String(d.to ?? "")}`;
      const when = d.status === "showing" ? `It shows at the top of your page and in the Givezy app until ${String(d.to ?? "its last day")}.` : `It shows at the top of your page and in the Givezy app from ${days}.`;
      return {
        what: `${quote(d.title)} is your focus. ${c.approved ? when : `Donors see it from ${days}, once your application is approved.`} We don't send a notification about it.`,
        next: seePage(c, { label: "Back to your public profile", href: `${c.base}/profile` }),
      };
    }
    case "focus_removed":
      return { what: `${quote(d.title)} is no longer your focus. It's off your page and out of the app.`, next: seePage(c, { label: "Back to your public profile", href: `${c.base}/profile` }) };
    case "donation_emails_on":
      return { what: "Donation emails are on. We'll email you each time a donation comes in.", next: { label: "Back to your overview", href: c.base } };
    case "donation_emails_off":
      return { what: "Donation emails are off. We won't email you about each donation. You can still see every donation here.", next: { label: "See your donations", href: `${c.base}/donations` } };
    case "campaign_started":
      return {
        what: c.approved ? `${quote(d.title)} is live. Donors can give to it now.` : `${quote(d.title)} is saved. Donors see it once your application is approved.`,
        next: { label: "Next: post an update about it", href: `${c.base}/updates` },
      };
    case "campaign_ended":
      return { what: `${quote(d.title)} has ended. Donors can't give to it any more. Donations already made stay with you.`, next: { label: "Next: thank the people who gave", href: `${c.base}/thank-donors` } };
    case "update_posted":
      return {
        what: c.approved ? "Your update is on your page." : "Your update is saved. It shows on your page once your application is approved.",
        next: seePage(c, { label: "Back to your overview", href: c.base }),
      };
    case "update_removed":
      return { what: "Your update is removed from your page.", next: { label: "Back to your overview", href: c.base } };
    case "photo_added":
      return { what: "Your photo is on your page.", next: seePage(c, { label: "Back to your overview", href: c.base }) };
    case "photo_removed":
      return { what: "Your photo is removed from your page.", next: { label: "Back to your overview", href: c.base } };
    case "organisation_saved":
      return { what: "Your organisation details are saved.", next: { label: "Next: your address", href: app("address") } };
    case "address_saved":
      return { what: "Your address is saved.", next: { label: "Next: your contact person", href: app("contact") } };
    case "sars_details_saved":
      return { what: "Your charity's SARS details are saved. They go in your IT3(d) files from now on.", next: { label: "Check your SARS submission again", href: `${c.base}/receipts/sars` } };
    case "contact_saved":
      return c.approved
        ? { what: `Your contact person is saved. We'll email ${c.details && d.email ? String(d.email) : "them"} about your charity.`, next: { label: "Back to your overview", href: c.base } }
        : { what: `Your contact person is saved. We'll email ${c.details && d.email ? String(d.email) : "them"} about your application.`, next: { label: "Next: your bank account", href: app("bank") } };
    case "bank_saved":
      return { what: `Your bank account ending ${String(d.last4 ?? "")} is saved. We check it before you go live.`, next: { label: "Next: upload your documents", href: app("documents") } };
    case "document_uploaded":
      return { what: `${quote(d.fileName)} is uploaded as your ${lowerFirst(String(d.label ?? "document"))}.`, next: { label: "Next: check everything and submit", href: app("submit") } };
    case "document_removed":
      return { what: `${quote(d.fileName)} is removed.`, next: { label: "Upload the right file", href: app("documents") } };
    case "application_submitted":
      return {
        what: `Your application is with us. We check every application by hand and review it within ${reviewWithin()}, then email you. Your details are locked until then.`,
        next: { label: "While you wait: write your public profile", href: `${c.base}/profile` },
      };
    case "thank_you_sent": {
      const sent = Number(d.sent ?? 0);
      const failed = Number(d.failed ?? 0);
      const remaining = Number(d.remaining ?? 0);
      const thisWeek = Number(d.thisWeek ?? 0);
      // Of `failed`, those cut off before the email service answered: they may have gone, and are never sent again
      // (review 23/11/2026). Older records have no `maybeSent` and read as before.
      const maybeSent = Math.min(Number(d.maybeSent ?? 0), failed);
      const surelyFailed = failed - maybeSent;
      const mayHaveGone = maybeSent
        ? ` We couldn't confirm ${plural(maybeSent, "email")}: the connection dropped before the email service answered, so ${maybeSent === 1 ? "it" : "they"} may have gone. ${maybeSent === 1 ? "It won't" : "They won't"} be sent again, so nobody gets it twice.`
        : "";
      const couldNot = surelyFailed ? ` ${plural(surelyFailed, "email")} could not be sent.` : "";
      // Those left out haven't had it yet: the thank-you stays open for them, and "Send the rest" reaches them once
      // their week has passed (from the Monday after, `from`).
      const when = d.from ? `from Monday ${String(d.from)}` : "from Monday";
      const leftOut = thisWeek
        ? ` ${plural(thisWeek, "donor")} already had a message from you this week, so ${thisWeek === 1 ? "hasn't" : "haven't"} had it yet. ${WEEKLY_LIMIT} Press Send the rest ${when} to reach ${thisWeek === 1 ? "them" : "them all"}.`
        : "";
      if (remaining) {
        return {
          // Only when the daily job really carries them on (`byItself`, worked out at the press, 21/11/2026); never a time.
          what: `Your thank-you for ${String(d.month ?? "that month")} has gone to ${plural(sent, "donor")} so far. ${plural(remaining, "donor")} still to go: ${d.byItself === true ? "the rest keep going out by themselves each day, or press Send the rest" : "press Send the rest to send them"}, and nobody gets it twice.${mayHaveGone}${leftOut}`,
          next: { label: "Send the rest", href: `${c.base}/thank-donors#unfinished` },
        };
      }
      return {
        what: sent
          ? `Your thank-you for ${String(d.month ?? "that month")} went to ${plural(sent, "donor")}.${couldNot}${mayHaveGone}${leftOut}`
          : failed
            ? `Your thank-you for ${String(d.month ?? "that month")} is saved, but no email was confirmed as sent.${mayHaveGone}${couldNot}${leftOut}`
            : `Your thank-you for ${String(d.month ?? "that month")} is saved. ${thisWeek ? "Nobody else could be emailed this week." : "Nobody was left to email."}${leftOut}`,
        next: thisWeek ? { label: `Send the rest ${when}`, href: `${c.base}/thank-donors#unfinished` } : { label: "See who gave", href: `${c.base}/donors` },
      };
    }
    case "donor_thanked":
      return {
        what: `Your thank-you went to ${nameOf(d, "your donor")}.${replyLine(d, c)}`,
        next: { label: "Back to your donors", href: `${c.base}/donors` },
      };
    case "donors_thanked": {
      // The sentences are written when the thank-yous go (names isolated there), so the panel says exactly what happened.
      const sent = Number(d.sent ?? 0);
      const reply = sent ? replyLine(d, c) : "";
      return {
        what: `${sent ? stop(`Your thank-you went to ${String(d.sentNames ?? plural(sent, "donor"))}`) : "Nobody was sent a thank-you."}${reply}${d.leftOut ? ` ${String(d.leftOut)}` : ""}`,
        next: d.laterId && d.laterName
          ? { label: `Add a follow-up to thank ${String(d.laterName)}`, href: `${c.base}/donors/${String(d.laterId)}#follow-ups` }
          : Number(d.overHour ?? 0) > 0
            ? { label: "Email the rest from Email donors", href: `${c.base}/email-donors` }
            : { label: "Back to your donors", href: `${c.base}/donors` },
      };
    }
    case "donors_tagged": {
      const added = Number(d.added ?? 0);
      const had = Number(d.had ?? 0);
      return {
        what: `${added ? stop(`${added === 1 ? "1 donor is" : `${added} donors are`} tagged ${quote(d.tag)}${d.names ? `: ${String(d.names)}` : ""}`) : `Nobody new was tagged ${quote(d.tag)}.`}${had ? ` ${had === 1 ? "1 donor already had" : `${had} donors already had`} it.` : ""}`,
        next: d.tagId ? { label: `Email donors tagged ${quote(d.tag)}`, href: `${c.base}/email-donors?to=tag:${String(d.tagId)}` } : { label: "Back to your donors", href: `${c.base}/donors` },
      };
    }
    case "journey_saved":
      return {
        what: `${cap(jName(d))} is saved: ${plural(Number(d.steps ?? 0), "email")}. ${d.on ? "Donors on it get the new wording from their next email." : "It's off, so nothing is sent until you switch it on."}`,
        next: d.on ? { label: "See who is on it", href: `${jHref(c, d)}#people` } : { label: "Switch it on", href: `${jHref(c, d)}#switch` },
      };
    case "journey_on":
      return {
        what: `${cap(jName(d))} is on. ${jJoin(d)} ${plural(Number(d.steps ?? 0), "email")} from you, never more than one message from you a week.`,
        next: jKind(d) === "general" ? { label: "Add your existing donors too", href: `${c.base}/journey#existing` } : jKind(d) === "winback" ? { label: "Find donors to win back", href: `${c.base}/monthly/stopped` } : { label: "Back to your journeys", href: jHref(c, d) },
      };
    case "journey_off":
      return {
        what: `${cap(jName(d))} is off. Nobody gets an email from it and nobody new joins until you switch it on again. Everyone keeps their place.`,
        next: { label: "Back to your journeys", href: jHref(c, d) },
      };
    case "journey_winback_added":
      return {
        what: winbackOutcome({
          added: Number(d.added ?? 0),
          skipped: Object.fromEntries(EXISTING_SKIPS.map((k) => [k, Number(d[`skipped_${k}`] ?? 0)])),
          firstEmail: d.firstEmail ? String(d.firstEmail) : null,
          left: Number(d.left ?? 0),
        }),
        next: { label: "See who is on your win-back journey", href: `${c.base}/journey?j=winback#people` },
      };
    case "journey_existing_added":
      return {
        what: existingOutcome({
          added: Number(d.added ?? 0),
          skipped: Object.fromEntries(EXISTING_SKIPS.map((k) => [k, Number(d[`skipped_${k}`] ?? 0)])),
          firstEmail: d.firstEmail ? String(d.firstEmail) : null,
        }),
        next: { label: "See who is on your journey", href: `${c.base}/journey#people` },
      };
    case "s18a_reminders_sent":
      return {
        what: reminderOutcome({
          sent: Number(d.sent ?? 0),
          failed: Number(d.failed ?? 0),
          unknown: Number(d.unknown ?? 0),
          remaining: Number(d.remaining ?? 0),
          skipped: Object.fromEntries(REMINDER_SKIPS.map((k) => [k, Number(d[`skipped_${k}`] ?? 0)])),
          interrupted: Boolean(d.interrupted),
        }),
        next: { label: "See who still has details missing", href: `${c.base}/donors?s18a=details_missing` },
      };
    case "receipts_approved":
      return {
        what: `You approved ${plural(Number(d.receipts ?? 0), "s18A receipt")} for the ${yearName(d.taxYear)} tax year, ${String(d.total ?? "")} in all. Nothing has gone to your donors yet: Givezy checks the list, then sends each donor their receipt by email.`,
        next: { label: "See your donors", href: `${c.base}/donors` },
      };
    case "certificate_approved":
      return {
        what: `You approved the s18A receipt for ${nameOf(d, "this donor")}, ${String(d.total ?? "")} for the ${yearName(d.taxYear)} tax year. It goes out with your list once Givezy has checked it.`,
        next: nextCertificate(c, d),
      };
    case "certificate_edited":
      return {
        what: `You corrected the donor's ${String(d.changed ?? "details")} and approved the s18A receipt for ${nameOf(d, "this donor")}. The receipt and your SARS file will both show the corrected details.`,
        next: nextCertificate(c, d),
      };
    case "certificate_declined": {
      const emailed = String(d.emailed ?? "");
      const told =
        emailed === "sent" ? (c.details ? `We've emailed them to contact you on ${String(d.phone ?? "your number")} or ${String(d.email ?? "your email")}.` : "We've emailed them your charity's contact details, so they can contact you.")
        : emailed === "no_address" ? "We have no email address for them, so please contact them yourself."
        : emailed === "unknown" ? "The connection dropped while emailing them, so we can't tell whether it reached them. To be safe it won't be sent again: contact them yourself if you're not sure."
        : "The email to them hasn't gone yet: open the receipt and press Send the email again, or contact them yourself.";
      return {
        what: `You declined the s18A receipt for ${nameOf(d, "this donor")}. It's left out of your list. ${told}`,
        next: emailed === "sent" || emailed === "no_address" || emailed === "unknown" || !d.key ? nextCertificate(c, d) : { label: "Open the receipt", href: certificateHref(c, d.taxYear, d.key) },
      };
    }
    case "certificate_reopened":
      return {
        what: `The s18A receipt for ${nameOf(d, "this donor")} is back to "To check".${d.was === "declined" ? " We haven't emailed the donor about it." : ""}`,
        next: d.key ? { label: "Open the receipt", href: certificateHref(c, d.taxYear, d.key) } : { label: "Back to your list", href: `${c.base}/receipts` },
      };
    case "gift_recorded": {
      const recorded = `${String(d.amount ?? "The gift")} from ${nameOf(d, "your donor")} on ${String(d.date ?? "")} is recorded`;
      // Proof (02/12/2026): an s18A gift waits for it; what happened to a file chosen with the gift is said plainly.
      if (d.proof === "added") {
        return { what: `${recorded}, with your proof ${quote(d.proofFile)}.${d.s18a ? " It goes on their s18A receipt for the tax year." : ""}`, next: { label: "Record another gift", href: `${c.base}/donations/record` } };
      }
      const failed = d.proof === "failed" ? ` Your proof file didn't upload, so it wasn't added.` : d.proof === "off" ? " Adding proof isn't switched on yet, so your file wasn't added." : "";
      return {
        what: `${recorded}.${failed}${d.s18a ? ` It goes on their s18A receipt once you add proof that it came in.` : ""}`,
        next: d.s18a && d.proof !== "off" ? { label: "Add proof for this gift", href: `${c.base}/donations/proof${d.giftId ? `?gift=${String(d.giftId)}` : ""}` } : { label: "Record another gift", href: `${c.base}/donations/record` },
      };
    }
    case "proof_added":
      return {
        what: `${quote(d.fileName)} is added as proof for ${plural(Number(d.gifts ?? 0), "gift")}. ${Number(d.gifts ?? 0) === 1 ? "It goes" : "They go"} on s18A receipts with the donor's other gifts once the tax year ends and you approve the list.`,
        next: Number(d.waiting ?? 0) ? { label: `Add proof for the other ${plural(Number(d.waiting), "gift")}`, href: `${c.base}/donations/proof` } : { label: "See your donations", href: `${c.base}/donations` },
      };
    case "proof_removed":
      return { what: `${quote(d.fileName)} is removed. The gifts it covered wait for proof again before they go on s18A receipts.`, next: { label: "Add the right document", href: `${c.base}/donations/proof` } };
    case "gifts_imported": {
      const proof = d.proof === "added" ? ` Your proof ${quote(d.proofFile)} covers all of them.`
        : d.proof === "failed" ? " Your proof file didn't upload, so it wasn't added."
        : d.proof === "off" ? " Adding proof isn't switched on yet, so your proof file wasn't added." : "";
      const waiting = Number(d.s18a ?? 0) && d.proof !== "added" && d.proof !== "off";
      return {
        what: `${plural(Number(d.gifts ?? 0), "gift")} from ${quote(d.file)} ${Number(d.gifts ?? 0) === 1 ? "is" : "are"} recorded, ${String(d.total ?? "")} in all.${Number(d.leftOut ?? 0) ? ` ${plural(Number(d.leftOut), "row")} with problems ${Number(d.leftOut) === 1 ? "was" : "were"} left out: fix ${Number(d.leftOut) === 1 ? "it" : "them"} and import ${Number(d.leftOut) === 1 ? "it" : "them"} again.` : ""}${proof}${waiting ? ` The ${plural(Number(d.s18a), "gift")} for s18A receipts ${Number(d.s18a) === 1 ? "goes" : "go"} on them once you add proof.` : ""}`,
        next: waiting ? { label: "Add proof for these gifts", href: `${c.base}/donations/proof` } : { label: "See your donations", href: `${c.base}/donations` },
      };
    }
    case "gifts_removed":
      return { what: `${plural(Number(d.removed ?? 0), "recorded gift")} removed. ${Number(d.removed ?? 0) === 1 ? "It no longer counts" : "They no longer count"} in your totals or on any s18A receipt.`, next: { label: "See your donations", href: `${c.base}/donations` } };
    case "contacts_imported":
      return {
        what: `${plural(Number(d.contacts ?? 0), "donor")} from ${quote(d.file)} ${Number(d.contacts ?? 0) === 1 ? "is" : "are"} on your list, marked "Imported, no gifts yet". Givezy never emails them.`,
        next: { label: "Import another file", href: `${c.base}/donors/import` },
      };
    case "contacts_removed":
      return { what: `${plural(Number(d.removed ?? 0), "imported donor")} removed from your list.`, next: { label: "See your donors", href: `${c.base}/donors` } };
    case "member_added":
      return {
        what: d.already
          ? `${String(d.email ?? "That person")} already had access, so nothing changed.`
          : `${String(d.email ?? "They")} can now sign in and help manage your charity. We've emailed them how.`,
        next: { label: "Back to your team", href: `${c.base}/team` },
      };
    case "member_removed":
      return { what: `${String(d.email ?? "That person")} no longer has access to your dashboard. We've let them know.`, next: { label: "Back to your team", href: `${c.base}/team` } };
    case "role_changed":
      return {
        what: `${String(d.email ?? "That person")} is now ${roleWord(d.to)}, not ${roleWord(d.from)}. It applies the next time they open a page.`,
        next: { label: "Back to your team", href: `${c.base}/team` },
      };
    case "appeal_sent": {
      const sent = Number(d.sent ?? 0);
      const waiting = Number(d.waiting ?? 0);
      const skipped = Number(d.skipped ?? 0);
      if (!sent && !waiting) {
        return {
          what: `${quote(d.subject)} is saved, but nobody was emailed${skipped ? `: ${plural(skipped, "donor")} left out (they asked not to get emails, already had a message from you this week, already had 4 from you this month, or email isn't switched on here)` : ""}.${Number(d.failed ?? 0) ? ` ${plural(Number(d.failed), "email")} could not be sent: tell us.` : ""}`,
          next: { label: "See your donors", href: `${c.base}/donors` },
        };
      }
      return {
        what: `${quote(d.subject)} went to ${plural(sent, "donor")}.${waiting ? ` ${plural(waiting, "email")} still to send: ${d.byItself === true ? "they keep going out by themselves each day, or press \"Send the rest\" below" : "press \"Send the rest\" below to send them"}.` : ""}${Number(d.failed ?? 0) ? ` ${plural(Number(d.failed), "email")} could not be sent.` : ""}`,
        next: { label: "See your donors", href: `${c.base}/donors` },
      };
    }
  }
}

/**
 * The panel's short headline (Yehuda, 06/12/2026: "it needs to be a bit more obvious that your save was saved"), and
 * whether only part of it went through, so a big green "Saved" never sits over a sentence saying something failed.
 */
export function headlineOf(kind: ActionKind, d: Details): { text: string; partly: boolean } {
  const proofMissed = d.proof === "failed" || d.proof === "off";
  switch (kind) {
    case "profile_saved": return d.categoriesNotSaved ? { text: "Partly saved", partly: true } : ok("Saved");
    case "gift_recorded": return { text: "Gift recorded", partly: proofMissed };
    case "gifts_imported": return { text: "Gifts added", partly: proofMissed || Number(d.leftOut ?? 0) > 0 };
    case "thank_you_sent":
      return !Number(d.sent ?? 0) ? { text: "Nobody emailed", partly: true } : { text: "Thank-you sent", partly: Number(d.failed ?? 0) > 0 };
    case "s18a_reminders_sent": {
      const trouble = Number(d.failed ?? 0) > 0 || Number(d.unknown ?? 0) > 0 || Boolean(d.interrupted);
      return !Number(d.sent ?? 0) ? { text: trouble ? "Reminders not confirmed" : "No reminders sent", partly: true } : { text: "Reminders sent", partly: trouble };
    }
    case "certificate_declined": return { text: "s18A receipt declined", partly: d.emailed !== "sent" && d.emailed !== "no_address" };
    case "member_added": return d.already ? { text: "Nothing changed", partly: true } : ok("Team member added");
    case "journey_existing_added":
    case "journey_winback_added":
      return Number(d.added ?? 0) ? ok("Donors added") : { text: "Nobody new added", partly: true };
    case "donors_thanked": {
      const sent = Number(d.sent ?? 0), chosen = Number(d.chosen ?? 0);
      if (!sent) return { text: "No thank-yous sent", partly: true };
      return sent >= chosen ? ok(sent === 1 ? "Thank-you sent" : "Thank-yous sent") : { text: `Thank-yous sent to ${sent} of ${chosen}`, partly: true };
    }
    case "donors_tagged": return Number(d.added ?? 0) ? ok("Donors tagged") : { text: "Nobody new tagged", partly: true };
    case "appeal_sent": {
      const nobody = !Number(d.sent ?? 0) && !Number(d.waiting ?? 0);
      return nobody ? { text: "Saved, nobody emailed", partly: true } : { text: "Email sent", partly: Number(d.failed ?? 0) > 0 };
    }
    case "thank_you_wording_saved":
    case "focus_saved":
    case "organisation_saved":
    case "address_saved":
    case "sars_details_saved":
    case "contact_saved":
    case "bank_saved":
    case "journey_saved":
      return ok("Saved");
    case "logo_changed": return ok("Logo changed");
    case "cover_changed": return ok("Cover image changed");
    case "video_saved": return ok("Video saved");
    case "video_removed": return ok("Video removed");
    case "focus_removed": return ok("Focus removed");
    case "donation_emails_on": return ok("Donation emails on");
    case "donation_emails_off": return ok("Donation emails off");
    case "campaign_started": return ok("Campaign started");
    case "campaign_ended": return ok("Campaign ended");
    case "update_posted": return ok("Update posted");
    case "update_removed": return ok("Update removed");
    case "photo_added": return ok("Photo added");
    case "photo_removed": return ok("Photo removed");
    case "document_uploaded": return ok("Document added");
    case "document_removed": return ok("Document removed");
    case "application_submitted": return ok("Application sent");
    case "donor_thanked": return ok("Thank-you sent");
    case "receipts_approved": return ok("s18A receipts approved");
    case "gifts_removed": return ok("Gifts removed");
    case "proof_added": return ok("Proof added");
    case "proof_removed": return ok("Proof removed");
    case "member_removed": return ok("Team member removed");
    case "role_changed": return ok("Role changed");
    case "contacts_imported": return ok("Donors added");
    case "contacts_removed": return ok("Donors removed");
    case "certificate_approved": return ok("s18A receipt approved");
    case "certificate_edited": return ok("s18A receipt corrected");
    case "certificate_reopened": return ok("s18A receipt reopened");
    case "journey_on": return ok("Switched on");
    case "journey_off": return ok("Switched off");
  }
}
const ok = (text: string) => ({ text, partly: false });

/** After "Undo": what is back the way it was. */
export function describeUndone(kind: ActionKind, d: Details): string {
  switch (kind) {
    case "profile_saved": return "Taken back. Your public profile is as it was before.";
    case "thank_you_wording_saved": return "Taken back. The thank-you email after each gift is worded as it was before.";
    case "logo_changed": return "Taken back. Your previous logo is back.";
    case "cover_changed": return "Taken back. Your previous cover image is back.";
    case "video_saved": return d.had ? "Taken back. Your previous video is back." : "Taken back. Your page has no video again.";
    case "video_removed": return "Taken back. Your video is on your page again.";
    case "focus_saved": return d.had ? "Taken back. Your previous focus is back as it was." : "Taken back. You have no focus set.";
    case "focus_removed": return `Taken back. ${quote(d.title)} is your focus again, with the same dates.`;
    case "donation_emails_on": return "Taken back. Donation emails are off again.";
    case "donation_emails_off": return "Taken back. Donation emails are on again.";
    case "campaign_started": return `Taken back. ${quote(d.title)} is removed.`;
    case "campaign_ended": return `Taken back. ${quote(d.title)} is running again.`;
    case "update_posted": return "Taken back. The update is removed.";
    case "update_removed": return "Taken back. The update is on your page again.";
    case "photo_added": return "Taken back. The photo is removed.";
    case "photo_removed": return "Taken back. The photo is on your page again.";
    case "organisation_saved": return "Taken back. Your organisation details are as they were before.";
    case "address_saved": return "Taken back. Your address is as it was before.";
    case "contact_saved": return "Taken back. Your previous contact person is back.";
    case "sars_details_saved": return "Taken back. Your charity's SARS details are as they were before.";
    case "bank_saved": return "Taken back. Your previous bank details are back. We still check them before you go live.";
    case "document_uploaded": return `Taken back. ${quote(d.fileName)} is removed.`;
    case "document_removed": return `Taken back. ${quote(d.fileName)} is back.`;
    case "gift_recorded": return `Taken back. The gift is removed and no longer counts anywhere${d.proof === "added" ? ", and its proof is removed with it" : ""}.`;
    case "proof_added": return `Taken back. ${quote(d.fileName)} is removed, and the gifts it covered wait for proof again.`;
    case "certificate_approved": return `Taken back. The s18A receipt for ${nameOf(d, "this donor")} is as it was before you approved it.`;
    case "certificate_edited": return `Taken back. The donor's name and address are as they were before, and the s18A receipt is as it was before you corrected it.`;
    case "certificate_reopened": return `Taken back. The s18A receipt for ${nameOf(d, "this donor")} is ${d.was === "declined" ? "declined" : "approved"} again. We haven't emailed the donor.`;
    case "member_added": return `Taken back. ${String(d.email ?? "They")} no longer ${d.email ? "has" : "have"} access to your dashboard.`;
    case "role_changed": return `Taken back. ${String(d.email ?? "They")} ${d.email ? "is" : "are"} ${roleWord(d.from)} again.`;
    case "gifts_imported": return `Taken back. The ${plural(Number(d.gifts ?? 0), "gift")} from ${quote(d.file)} ${Number(d.gifts ?? 0) === 1 ? "is" : "are"} removed.`;
    case "receipts_approved": return `Taken back. Your approval for the ${yearName(d.taxYear)} tax year is withdrawn and nothing will be issued. You can approve the list again when you're ready.`;
    case "contacts_imported": return `Taken back. The ${plural(Number(d.contacts ?? 0), "donor")} from ${quote(d.file)} ${Number(d.contacts ?? 0) === 1 ? "is" : "are"} removed from your list.`;
    case "journey_saved": return `Taken back. The emails of ${jName(d)} are as they were before.`;
    case "journey_on": return `Taken back. ${cap(jName(d))} is off again.`;
    case "journey_off": return `Taken back. ${cap(jName(d))} is on again.`;
    case "journey_winback_added":
    case "journey_existing_added": {
      const removed = Number(d.removed ?? d.added ?? 0);
      const stayed = Number(d.stayed ?? 0);
      return stayed
        ? `Taken back. Removed ${plural(removed, "donor")} from ${jName(d)}; ${stayed} had already had their first email and ${stayed === 1 ? "stays" : "stay"} on.`
        : `Taken back. Removed ${plural(removed, "donor")} from ${jName(d)}. Nobody was emailed.`;
    }
    case "donors_tagged": return `Taken back. The tag ${quote(d.tag)} came off ${plural(Number(d.removed ?? d.added ?? 0), "donor")}. Donors who had it before keep it.`;
    case "application_submitted":
    case "thank_you_sent":
    case "donors_thanked":
    case "contacts_removed":
    case "donor_thanked":
    case "gifts_removed":
    case "proof_removed":
    case "member_removed":
    case "appeal_sent":
    case "certificate_declined":
    case "s18a_reminders_sent":
      return "This can't be taken back.";
  }
}

/** The dashboard page an action's panel belongs on. */
export function pageOf(kind: ActionKind): string {
  if (["profile_saved", "logo_changed", "cover_changed", "donation_emails_on", "donation_emails_off", "video_saved", "video_removed", "focus_saved", "focus_removed"].includes(kind)) return "profile";
  if (kind.startsWith("campaign_")) return "campaigns";
  if (kind.startsWith("update_") || kind.startsWith("photo_")) return "updates";
  if (kind === "thank_you_sent" || kind === "thank_you_wording_saved") return "thank-donors";
  if (kind === "donor_thanked" || kind === "donors_thanked" || kind === "donors_tagged" || kind === "contacts_imported" || kind === "contacts_removed" || kind === "s18a_reminders_sent") return "donors";
  if (kind === "receipts_approved" || kind === "sars_details_saved" || kind.startsWith("certificate_")) return "receipts";
  if (kind === "gift_recorded" || kind === "gifts_imported" || kind === "gifts_removed" || kind === "proof_added" || kind === "proof_removed") return "donations";
  if (kind === "member_added" || kind === "member_removed" || kind === "role_changed") return "team";
  if (kind === "appeal_sent") return "email-donors";
  if (kind.startsWith("journey_")) return "journey";
  return "application";
}

/** A panel is for the moment just after the action: links opened a day later show nothing. */
export const PANEL_HOURS = 24;

export function isActionKind(s: unknown): s is ActionKind {
  return typeof s === "string" && KINDS.has(s as ActionKind);
}
const KINDS = new Set<ActionKind>([
  "profile_saved", "logo_changed", "cover_changed", "donation_emails_on", "donation_emails_off", "campaign_started", "campaign_ended",
  "video_saved", "video_removed", "focus_saved", "focus_removed",
  "update_posted", "update_removed", "photo_added", "photo_removed", "organisation_saved", "address_saved", "contact_saved", "bank_saved",
  "document_uploaded", "document_removed", "application_submitted", "thank_you_sent", "thank_you_wording_saved", "donor_thanked",
  "receipts_approved", "gift_recorded", "gifts_imported", "gifts_removed", "proof_added", "proof_removed", "member_added", "member_removed", "role_changed", "appeal_sent",
  "contacts_imported", "contacts_removed", "sars_details_saved",
  "certificate_approved", "certificate_edited", "certificate_declined", "certificate_reopened", "s18a_reminders_sent",
  "journey_saved", "journey_on", "journey_off", "journey_existing_added", "journey_winback_added",
  "donors_thanked", "donors_tagged",
]);

/** Which journey an action was on (older records: the general one). */
function jKind(d: Details): "general" | "campaign" | "winback" {
  return parseRefKey(d.jkey)?.kind ?? "general";
}
/** "your welcome journey", "your win-back journey", "the journey for Winter blankets". */
function jName(d: Details): string {
  return journeyName(jKind(d), d.jtitle ? String(d.jtitle) : null);
}
function jHref(c: Pick<Context, "base">, d: Details): string {
  const k = parseRefKey(d.jkey);
  return !k || k.kind === "general" ? `${c.base}/journey` : `${c.base}/journey?j=${encodeURIComponent(String(d.jkey))}`;
}
function jJoin(d: Details): string {
  const k = jKind(d);
  if (k === "winback") return "Donors you add from your lists get";
  if (k === "campaign") return "From now, each donor who first gives to this campaign gets";
  return "From now, each new donor joins on their first gift and gets";
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "an admin", "a viewer": a role in a sentence. */
function roleWord(r: unknown): string {
  const label = typeof r === "string" && r in ROLE_LABEL ? ROLE_LABEL[r as keyof typeof ROLE_LABEL].toLowerCase() : "a member";
  return label === "a member" ? label : `${/^[aeiou]/.test(label) ? "an" : "a"} ${label}`;
}

/** A planned s18A receipt's preview page. */
export function certificateHref(c: Pick<Context, "base">, taxYear: unknown, key: unknown): string {
  return `${c.base}/receipts/certificate?year=${encodeURIComponent(String(taxYear ?? ""))}&c=${encodeURIComponent(String(key ?? ""))}`;
}

/** After a decision on one s18A receipt: the next one still to check, or back to the list to approve it. */
function nextCertificate(c: Context, d: Details): { label: string; href: string } {
  if (d.nextKey) return { label: `Next to check: ${String(d.nextName ?? "the next receipt")}`, href: certificateHref(c, d.taxYear, d.nextKey) };
  return { label: "Back to your list to approve it", href: `${c.base}/receipts#year-${String(d.taxYear ?? "")}` };
}

/** Undo is offered while it is recent, not yet taken back, and the action stored what it needs. */
export function canUndo(row: { undo: unknown; undone_at: string | null; created_at: string }, now: Date): boolean {
  if (row.undo === null || row.undo === undefined || row.undone_at) return false;
  return now.getTime() - new Date(row.created_at).getTime() <= UNDO_MINUTES * 60_000;
}

/** Minutes left to take it back (at least 1 while it can still be taken back). */
export function minutesLeft(createdAt: string, now: Date): number {
  const left = UNDO_MINUTES * 60_000 - (now.getTime() - new Date(createdAt).getTime());
  return Math.max(0, Math.ceil(left / 60_000));
}
