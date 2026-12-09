import { formatDate } from "@/lib/dates";
import { formatRand } from "@/lib/money";
import { noteHeading, thankYouNoteToShow } from "@/lib/charity/thank-you-note";
import { legalConfig } from "@/config/legal";
import { donationReference } from "./reference";

/**
 * The donor's payment confirmation. DRAFT WORDING for Yehuda's review.
 * This is a payment confirmation, not an s18A receipt: that comes once a
 * year, after the tax year closes.
 */
export function confirmationEmail(d: {
  id: string;
  charityName: string;
  amountCents: number;
  contributionCents: number;
  /** The card charge the donor chose to cover (not part of the donation, and not on the s18A receipt). */
  cardChargeCents?: number;
  totalCents: number;
  paidAt: string;
  wants18a: boolean;
  /** Asked for an s18A receipt with "Add my details after paying" and hasn't added them yet (04/11/2026). */
  s18aDetailsMissing?: boolean;
  /** The last day the details can be added (dd/mm/yyyy, 31 May after the gift's tax year), when they are missing. */
  s18aDetailsDeadline?: string;
  /** The account page, where the donor adds them. */
  accountUrl?: string;
  /** Part of a monthly donation: its first payment, a later one, or a first payment whose card cannot be charged again. */
  monthly?: { kind: "first"; chargeDay: number; cardLast4: string | null } | { kind: "repeat" } | { kind: "not_started" };
  /** Where a donor manages their monthly donation on the website, when known. */
  manageUrl?: string;
  /** "In memory of Chaim Cohen", if the donor dedicated the donation. */
  dedication?: string | null;
  /**
   * The charity's own thank-you paragraph, if it wrote one (10/11/2026). Plain text. It sits under its own
   * "A note from <charity>" label; every other line here is Givezy's and is the same with or without it.
   */
  charityNote?: string | null;
}) {
  const ref = donationReference(d.id);
  const note = thankYouNoteToShow(d.charityNote);
  const heading = `${noteHeading(d.charityName)}:`;
  // In the plain-text version each line of the note is marked as quoted, so none of it can pass for a line of ours.
  const inText = note ? [heading, ...note.split("\n").map((l) => (l ? `> ${l}` : ">"))].join("\n") : "";
  // Design review 09/12/2026: the headline is "Thank you" (the reference stays in the summary, not broken over the
  // headline), one blue button to the account instead of the address twice, a way to reach a person, and no app line
  // while the app isn't in the stores (Yehuda: "drop the app line").
  const account = d.manageUrl ?? d.accountUrl;
  const help = [legalConfig.supportEmail, legalConfig.supportWhatsApp ? `WhatsApp ${legalConfig.supportWhatsApp}` : null].filter(Boolean).join(" or ");
  const lines = [
    `Your donation to ${d.charityName} has gone through.`,
    "",
    ...(note ? [inText, ""] : []),
    `Donation to ${d.charityName}: ${formatRand(d.amountCents)}`,
    ...(d.contributionCents > 0 ? [`Contribution to Givezy: ${formatRand(d.contributionCents)}`] : []),
    ...(d.cardChargeCents ? [`Card charge you covered, so ${d.charityName} gets the full donation: ${formatRand(d.cardChargeCents)}`] : []),
    `Total paid: ${formatRand(d.totalCents)} on ${formatDate(d.paidAt)}`,
    `Reference: ${ref}`,
    ...(d.dedication ? [d.dedication] : []),
    "",
    d.wants18a && d.s18aDetailsMissing
      ? `You asked for an s18A receipt. To get it, add your SA ID number (or registration number), income tax number and address: sign in to your Givezy account with this email address${d.s18aDetailsDeadline ? `, by ${d.s18aDetailsDeadline}` : ""}. Until then this donation can't go on your s18A receipt, which we send after the tax year closes at the end of February.`
      : d.wants18a
        ? "This donation will be on your annual s18A receipt, which we send after the tax year closes at the end of February."
        : "You did not ask for an s18A receipt for this donation.",
    "",
    ...monthlyLines(d),
    "You can see all your donations in your Givezy account. Sign in with this email address.",
    // The one button (src/lib/email/html.ts makes a short "words: address" line on our own site into it).
    ...(account ? [`See or manage your gift: ${account}`] : []),
    "",
    ...(help ? [`Need a person? ${help}.`, ""] : []),
    "Givezy",
  ];
  return {
    subject: `Your ${d.monthly && d.monthly.kind !== "not_started" ? "monthly donation" : "donation"} to ${d.charityName} (${ref})`,
    headline: "Thank you",
    text: lines.join("\n"),
    // The thank-you heart above the headline in the HTML version (character map, 06/12/2026).
    character: "heart-thank-you" as const,
    // The HTML email sets the note apart in its own box, and never turns anything in it into a link or a button.
    ...(note ? { quoted: { heading, body: note, inText } } : {}),
  };
}

function monthlyLines(d: { monthly?: Parameters<typeof confirmationEmail>[0]["monthly"]; totalCents: number }): string[] {
  const manage = "You can pause or cancel at any time from your Givezy account.";
  if (!d.monthly) return [];
  if (d.monthly.kind === "first") {
    return [
      `This is the first payment of your monthly donation. Unless you cancel, we will collect ${formatRand(d.totalCents)} on day ${d.monthly.chargeDay} of each month${d.monthly.cardLast4 ? ` from your card ending ${d.monthly.cardLast4}` : ""}. If a month has fewer days, we collect on its last day.`,
      manage,
      "",
    ];
  }
  if (d.monthly.kind === "repeat") return ["This was your monthly donation.", manage, ""];
  return [
    "Your payment went through, but the payment method you used cannot be charged again, so your monthly donation has not been set up. To give monthly, start again and pay by card.",
    "",
  ];
}
