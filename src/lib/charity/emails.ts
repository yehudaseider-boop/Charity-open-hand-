/**
 * Emails to charities along the sign-up journey. DRAFT WORDING for Yehuda to approve before go-live.
 * Pure builders (tested); sending is done by `notifyCharity` and never blocks the action that sent it.
 */
import { getEmailTransport, type EmailMessage } from "@/lib/email";
import { formatRand } from "@/lib/money";
import { reviewWithin } from "@/lib/charity/review-time";

const sign = ["", "The Givezy team"];
const site = (env: Record<string, string | undefined> = process.env) => (env.SITE_URL ?? "").replace(/\/+$/, "");

export function applicationReceivedEmail(to: string, charityName: string, base = site()): EmailMessage {
  return {
    to,
    subject: `We have your application for ${charityName}`,
    text: [
      `Thank you for applying to list ${charityName} on Givezy.`,
      "",
      `We check every application by hand: your registration, your bank confirmation letter and, if you issue s18A receipts, your approval and mandate. We review it within ${reviewWithin()} and email you as soon as it has been reviewed.`,
      "",
      `You can see your application at any time: ${base}/charity-admin`,
      ...sign,
    ].join("\n"),
  };
}

export function publicChangeEmail(to: string, charityName: string, charityId: string, what: string, base = site()): EmailMessage {
  return {
    to,
    subject: `${charityName} changed its public page`,
    text: [`${charityName}, an approved charity, changed ${what}. Check it still matches the organisation you vetted.`, "", `Review it: ${base}/admin/charities/${charityId}`].join("\n"),
  };
}

export function newApplicationEmail(to: string, charityName: string, charityId: string, base = site()): EmailMessage {
  return {
    to,
    subject: `New charity application: ${charityName}`,
    text: [`${charityName} has submitted its application and is waiting for review.`, "", `Review it: ${base}/admin/charities/${charityId}`].join("\n"),
  };
}

/** Where receipts stand at approval: set up, waiting only for the signed mandate, or no s18A approval confirmed yet. */
export type ReceiptsAtApproval = "ready" | "mandate" | "none";

export function approvedEmail(to: string, charityName: string, charityId: string, receipts: ReceiptsAtApproval, base = site()): EmailMessage {
  return {
    to,
    subject: `${charityName} is approved on Givezy`,
    text: [
      `Good news: ${charityName} has been approved and is now listed on Givezy.`,
      "",
      receipts === "ready"
        ? "Donors who ask for an s18A receipt will get your charity's receipt, sent through Givezy under your mandate."
        : receipts === "mandate"
          ? "Your s18A approval is confirmed. To issue s18A receipts we also need your signed receipting mandate: we'll email it to you to sign. Reply with the signed copy and the date you signed it (or tell us if you have sent it already), and we'll set up receipts."
          : "You can't issue s18A receipts through Givezy yet; tell us once you have s18A approval and we'll set it up.",
      "",
      "A few things help donors find you and give:",
      "1. Add a cover photo and a few words about your work.",
      "2. Post a short update about what donations did lately.",
      "3. Start a campaign if you're raising for something specific.",
      "4. Share your Givezy page with your supporters.",
      "",
      `Your dashboard: ${base}/charity-admin/${charityId}`,
      "",
      "Online donations start once we have connected your bank account to our payment provider. We'll do that and let you know.",
      ...sign,
    ].join("\n"),
  };
}

export function suspendedEmail(to: string, charityName: string, charityId: string, reason: string, base = site()): EmailMessage {
  return {
    to,
    subject: `${charityName} is paused on Givezy`,
    text: [
      `We have paused ${charityName} on Givezy. While it is paused, your page is hidden and donors can't give to you. Monthly donations to you are not collected.`,
      "",
      "The reason:",
      reason,
      "",
      `Your dashboard still works, and your past donations and receipts are kept: ${base}/charity-admin/${charityId}`,
      "",
      "To sort this out, reply to this email.",
      ...sign,
    ].join("\n"),
  };
}

export function reinstatedEmail(to: string, charityName: string, charityId: string, connected: boolean, base = site()): EmailMessage {
  return {
    to,
    subject: `${charityName} is back on Givezy`,
    text: [
      connected
        ? `${charityName} is listed on Givezy again, and donors can give to you.`
        : `${charityName} is listed on Givezy again. Online donations start once your bank account is connected to our payment provider; we will email you when that is done.`,
      "",
      `Your dashboard: ${base}/charity-admin/${charityId}`,
      ...sign,
    ].join("\n"),
  };
}

export function connectedEmail(to: string, charityName: string, charityId: string, base = site()): EmailMessage {
  return {
    to,
    subject: `${charityName} can take online donations now`,
    text: [
      `Your bank account is connected to our payment provider, so ${charityName} can take online donations on Givezy from today.`,
      "",
      "Each donation goes straight to your bank account. The payment provider's card fee comes off each donation before it reaches you, unless the donor chooses to cover it.",
      "",
      `Share your page, or print your QR poster: ${base}/charity-admin/${charityId}/poster`,
      ...sign,
    ].join("\n"),
  };
}

export function receiptsReadyEmail(to: string, charityName: string, charityId: string, base = site()): EmailMessage {
  return {
    to,
    subject: `s18A receipts are set up for ${charityName}`,
    text: [
      `We've confirmed your s18A approval and receipting mandate. From now on, donors to ${charityName} can ask for an s18A receipt from you, sent through Givezy under your mandate.`,
      "",
      `See your receipts: ${base}/charity-admin/${charityId}/receipts`,
      ...sign,
    ].join("\n"),
  };
}

export function adminRemovedEmail(to: string, charityName: string): EmailMessage {
  return {
    to,
    subject: `You no longer manage ${charityName} on Givezy`,
    text: [
      `Your access to manage ${charityName} on Givezy has been removed. You can still sign in to Givezy as a donor.`,
      "",
      "If you think this is a mistake, reply to this email.",
      ...sign,
    ].join("\n"),
  };
}

/** Givezy handed a charity's ownership to someone on its team: the new owner, and the one it moved from, are told. */
export function ownerChangedEmail(to: string, charityName: string, isNewOwner: boolean): EmailMessage {
  return {
    to,
    subject: isNewOwner ? `You are now the owner of ${charityName} on Givezy` : `${charityName} on Givezy has a new owner`,
    text: [
      isNewOwner
        ? `Givezy has made you the owner of ${charityName}. As owner you decide the charity's bank account and who is on its team.`
        : `Givezy has handed the ownership of ${charityName} to someone else on its team. You still manage the charity, as an admin.`,
      "",
      "If you did not expect this, reply to this email straight away.",
      ...sign,
    ].join("\n"),
  };
}

export function contactChangedEmail(to: string, charityName: string, newEmail: string): EmailMessage {
  return {
    to,
    subject: `The contact email for ${charityName} on Givezy was changed`,
    text: [
      `The contact email for ${charityName} on Givezy was changed to ${newEmail}. Our emails about the charity now go there instead of to this address.`,
      "",
      "If you did not expect this, reply to this email straight away.",
      ...sign,
    ].join("\n"),
  };
}

/**
 * Givezy calls this number to check who someone is before a second-step reset or a bank change,
 * so the contact address hears when it changes. Only the last digits of the new number are shown.
 */
export function contactPhoneChangedEmail(to: string, charityName: string, newPhone: string | null): EmailMessage {
  const digits = (newPhone ?? "").replace(/\D/g, "");
  const now = digits ? `changed to a number ending in ${digits.slice(-3)}` : "removed";
  return {
    to,
    subject: `The contact phone number for ${charityName} on Givezy was changed`,
    text: [
      `The contact phone number for ${charityName} on Givezy was ${now}. We use this number to check it is really you before we reset a sign-in or change bank details.`,
      "",
      "If you did not expect this, reply to this email straight away.",
      ...sign,
    ].join("\n"),
  };
}

export function secondStepResetEmail(to: string): EmailMessage {
  return {
    to,
    subject: "Your Givezy second step was reset",
    text: [
      "At your request, we removed the authenticator app linked to your Givezy account. Next time you sign in to manage a charity, you'll be asked to set up a new one.",
      "",
      "If you did not ask for this, reply to this email straight away.",
      ...sign,
    ].join("\n"),
  };
}

export function sentBackEmail(to: string, charityName: string, charityId: string, reason: string, base = site()): EmailMessage {
  return {
    to,
    subject: `Your Givezy application for ${charityName} needs a change`,
    text: [
      `We've looked at the application for ${charityName}, and there is something to fix before we can approve it:`,
      "",
      reason,
      "",
      `Make the change and submit again here: ${base}/charity-admin/${charityId}/application`,
      "",
      "If anything is unclear, reply to this email.",
      ...sign,
    ].join("\n"),
  };
}

export function inviteEmail(to: string, charityName: string, link: string): EmailMessage {
  return {
    to,
    subject: `An invitation to list ${charityName} on Givezy`,
    text: [
      `We'd like to invite ${charityName} to join Givezy, where people give to local charities in a few taps.`,
      "",
      "Donations go straight to your bank account, and if you have s18A approval your donors' tax receipts go to them through Givezy.",
      "",
      `Start your application (your name is already filled in): ${link}`,
      "",
      "The link works for 30 days.",
      ...sign,
    ].join("\n"),
  };
}

/**
 * "You received a donation": the amount to the charity only (never the contribution to Givezy) and,
 * if there was one, the campaign. No donor details: the charity sees those on its dashboard.
 */
export function donationReceivedEmail(
  to: string,
  d: { charityName: string; charityId: string; amountCents: number; monthly: boolean; campaignTitle: string | null },
  base = site(),
): EmailMessage {
  const what = d.monthly ? "a monthly donation" : "a donation";
  return {
    to,
    subject: `${d.charityName} received ${formatRand(d.amountCents)} on Givezy`,
    text: [
      `${d.charityName} has received ${what} of ${formatRand(d.amountCents)} through Givezy${d.campaignTitle ? `, for your campaign "${d.campaignTitle}"` : ""}.`,
      "",
      "The money is paid into your bank account by our payment provider. Who gave, and any message or dedication, is on your dashboard.",
      "",
      `Your dashboard: ${base}/charity-admin/${d.charityId}/donations`,
      "",
      `You can turn these emails off on your profile page: ${base}/charity-admin/${d.charityId}/profile`,
      ...sign,
    ].join("\n"),
  };
}

/**
 * Send, and never let a failed email undo or block what already happened. True only when the email went: false when
 * there was no address, the send failed, or it was skipped (email not switched on here), so a page never says
 * "emailed" when nothing went (review 23/11/2026).
 */
export async function notifyCharity(message: EmailMessage | null): Promise<boolean> {
  if (!message?.to) return false;
  try {
    return (await getEmailTransport().send(message)) === "sent";
  } catch (e) {
    console.error("[charity email] not sent", e);
    return false;
  }
}

export function memberAddedEmail(to: string, charityName: string, charityId: string, base = site()): EmailMessage {
  return {
    to,
    subject: `You can now help manage ${charityName} on Givezy`,
    text: [
      `You've been given access to ${charityName}'s dashboard on Givezy, where you can see donations and donors and keep the charity's page up to date.`,
      "",
      `Sign in with your email address (we'll send you a code): ${base}/charity-admin/${charityId}`,
      "The first time, you'll also set up a second step on your phone, to keep donors' details safe.",
      "",
      "If you weren't expecting this, reply to this email.",
      ...sign,
    ].join("\n"),
  };
}

/**
 * Givezy corrected the details that print on the charity's s18A receipts (06/12/2026). Each change is listed with what
 * it was, so the charity can spot a mistake (or a change nobody asked for). Issued receipts are not changed.
 */
export function receiptDetailsCorrectedEmail(to: string, charityName: string, dateText: string, changeLines: string[]): EmailMessage {
  return {
    to,
    subject: `The details on ${charityName}'s s18A receipts were corrected`,
    text: [
      `On ${dateText} Givezy corrected the details that print on ${charityName}'s s18A receipts:`,
      "",
      ...changeLines.map((l) => `- ${l}`),
      "",
      "s18A receipts already issued are not changed: each keeps the details it was issued with. s18A receipts issued from now on show the corrected details.",
      "",
      "If any of this is wrong, or you did not ask for it, please reply to this email straight away.",
      ...sign,
    ].join("\n"),
  };
}

/** The charity's bank details were changed by Givezy. If the old account was connected, giving is paused until the new one is. */
export function bankChangedEmail(to: string, charityName: string, dateText: string, last4: string, wasConnected: boolean): EmailMessage {
  return {
    to,
    subject: `The bank details for ${charityName} were changed`,
    text: [
      `The bank details held by Givezy for ${charityName} were changed on ${dateText}. The new account ends in ${last4}.`,
      ...(wasConnected ? ["", "Online donations are paused until we have connected the new account to our payment provider. We will email you when that is done."] : []),
      "",
      "If you did not ask for this, please tell us straight away.",
      ...sign,
    ].join("\n"),
  };
}
