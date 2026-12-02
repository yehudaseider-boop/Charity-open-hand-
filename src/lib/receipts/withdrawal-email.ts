import type { ReceiptDetails } from "./details";
import { buttonHtml, cardHtml, emailLayout, escHtml, paragraphHtml } from "@/lib/email/html";

/** Why an issued s18A receipt was withdrawn, as the donor is told (02/12/2026). */
export type WithdrawnWhy = "refunded" | "partly_refunded" | "charged_back" | "by_hand";

const BECAUSE: Record<WithdrawnWhy, string> = {
  refunded: "a donation on it was refunded",
  partly_refunded: "part of a donation on it was refunded",
  charged_back: "a payment on it was reversed (a chargeback)",
  by_hand: "it needed correcting",
};

/**
 * The email telling a donor that an s18A receipt they were sent has been withdrawn (code review 02/12/2026): which
 * one, why, that it no longer counts for tax, and what happens next. Plain words, no payment provider named, signed
 * as the receipt email is. Pure.
 */
export function buildWithdrawalEmail(args: { details: ReceiptDetails; reference: string; why: WithdrawnWhy; siteUrl: string; platformName: string }) {
  const { details: d, reference } = args;
  const greeting = d.donor.donor_type === "individual" ? d.donor.name.split(" ")[0] || "there" : d.donor.name || "there";
  const charity = d.charity.legal_name_en;
  const account = `${args.siteUrl.replace(/\/$/, "")}/account`;
  const because = BECAUSE[args.why] ?? BECAUSE.by_hand;
  const subject = `Your s18A receipt ${reference} from ${charity} has been withdrawn`;
  const first = `Your s18A receipt ${reference} from ${charity} for ${d.period} has been withdrawn, because ${because}. It no longer counts for tax and can't be downloaded any more. Please don't use it for your tax return.`;
  const next = `If any of your donations on it still count, a corrected s18A receipt will follow by email once ${charity} has approved it, and it will be in your account.`;
  const ask = `If you have a question about it, please contact ${charity}.`;
  const sign = `${args.platformName}, on behalf of ${charity}`;
  const text = [`Dear ${greeting},`, "", first, "", next, "", `Your account: ${account}`, "", ask, "", sign].join("\n");
  const html = emailLayout({
    title: subject,
    siteUrl: args.siteUrl,
    bodyHtml: [
      paragraphHtml(`Dear ${escHtml(greeting)},`),
      paragraphHtml(escHtml(first)),
      cardHtml([{ label: "Withdrawn s18A receipt", value: reference }]),
      paragraphHtml(escHtml(next)),
      buttonHtml("See your s18A receipts", account),
      paragraphHtml(escHtml(ask)),
      paragraphHtml(escHtml(sign), { muted: true }),
    ].join("\n"),
  });
  return { subject, text, html };
}
