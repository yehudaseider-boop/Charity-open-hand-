import { formatDate } from "@/lib/dates";
import { buttonHtml, cardHtml, emailLayout, escHtml, linkify, paragraphHtml } from "@/lib/email/html";
import { formatRand } from "@/lib/money";

/**
 * The email telling a donor that a gift of theirs was refunded, partly refunded or charged back (Yehuda, 10/12/2026).
 * Plain words: what happened, what it means for their giving and s18A receipt, what happened to a monthly donation the
 * chargeback stopped, and who to ask. No payment provider named, no blame. Pure.
 *
 * Sent only when no issued s18A receipt was withdrawn for the same gift (that donor already gets the withdrawal
 * email), except when a chargeback also stopped a monthly donation, which the withdrawal email doesn't mention.
 */
export type ReversalKind = "refunded" | "charged_back" | "part";

export function buildReversalEmail(args: {
  kind: ReversalKind;
  donorType: "individual" | "company" | "trust";
  donorName: string;
  charityName: string;
  charitySlug: string;
  /** The gift itself (never a card charge or contribution added to it). */
  giftCents: number;
  paidAt: string | null;
  /** A part refund: how much of the gift, and how much of it still counts. */
  partCents?: number;
  leftCents?: number;
  /** A full refund that follows earlier part refunds (the donor already had a part email): "refunded in full". */
  afterParts?: boolean;
  /** The donor asked for an s18A receipt with this gift. */
  wantsS18a: boolean;
  /** A chargeback stopped the monthly donation this gift belonged to: its monthly amount. */
  monthlyStoppedCents?: number | null;
  contact?: { phone: string | null; email: string | null };
  supportEmail?: string | null;
  siteUrl: string;
  platformName: string;
}) {
  const greeting = args.donorType === "individual" ? args.donorName.split(" ")[0] || "there" : args.donorName || "there";
  const c = args.charityName;
  const site = args.siteUrl.replace(/\/$/, "");
  const account = `${site}/account`;
  const gift = formatRand(args.giftCents);
  const on = args.paidAt ? ` on ${formatDate(args.paidAt)}` : "";
  const receipt = args.wantsS18a ? " or your s18A receipt" : "";

  let subject: string;
  const body: string[] = [];
  if (args.kind === "charged_back") {
    subject = `Your payment to ${c} was reversed`;
    body.push(`Your bank reversed your payment for your donation of ${gift} to ${c}${on} (a chargeback). The donation no longer counts towards your giving${receipt}.`);
  } else if (args.kind === "part") {
    const part = formatRand(args.partCents ?? 0);
    const left = formatRand(args.leftCents ?? 0);
    subject = `Part of your donation to ${c} was refunded`;
    body.push(`${part} of your donation of ${gift} to ${c}${on} was refunded. The other ${left} still counts towards your giving${args.wantsS18a ? " and your s18A receipt" : ""}.`);
  } else {
    subject = `Your donation to ${c} was refunded`;
    body.push(
      args.afterParts
        ? `Your donation of ${gift} to ${c}${on} has now been refunded in full. It no longer counts towards your giving${receipt}.`
        : `Your donation of ${gift} to ${c}${on} was refunded. It no longer counts towards your giving${receipt}.`,
    );
  }
  if (args.kind !== "charged_back") body.push("When it shows on your statement depends on your bank.");
  const monthly = args.kind === "charged_back" && args.monthlyStoppedCents ? formatRand(args.monthlyStoppedCents) : null;
  if (monthly) {
    body.push(`Because the payment was reversed, your monthly donation of ${monthly} to ${c} has been stopped and nothing more will be collected. If you'd like to give again, you can start a new one on ${c}'s page.`);
  }

  const phone = args.contact?.phone?.trim() || null;
  const email = args.contact?.email?.trim() || null;
  const contactRows = [phone ? { label: "Phone", value: phone } : null, email ? { label: "Email", value: email } : null].filter((r): r is { label: string; value: string } => r !== null);
  const support = args.supportEmail?.trim() || null;
  const unexpected = args.kind === "charged_back" ? "If you didn't ask your bank for this" : "If you didn't expect this";
  const ask = contactRows.length
    ? `${unexpected}, or have a question, please contact ${c}:`
    : support
      ? `${unexpected}, or have a question, please contact ${c}, or write to us at ${support} and we'll put you in touch.`
      : `${unexpected}, or have a question, please contact ${c}.`;
  const sign = `${args.platformName}, on behalf of ${c}`;
  const charityPage = `${site}/c/${encodeURIComponent(args.charitySlug)}`;

  const text = [
    `Dear ${greeting},`,
    "",
    ...body.flatMap((p) => [p, ""]),
    `Your giving: ${account}`,
    ...(monthly ? [`${c}'s page: ${charityPage}`] : []),
    "",
    ask,
    ...contactRows.map((r) => `${r.label}: ${r.value}`),
    "",
    sign,
  ].join("\n");
  const html = emailLayout({
    title: subject,
    siteUrl: args.siteUrl,
    bodyHtml: [
      paragraphHtml(`Dear ${escHtml(greeting)},`),
      ...body.map((p) => paragraphHtml(escHtml(p))),
      ...(monthly ? [paragraphHtml(linkify(`${c}'s page: ${charityPage}`))] : []),
      buttonHtml("See your giving", account),
      paragraphHtml(escHtml(ask)),
      ...(contactRows.length ? [cardHtml(contactRows)] : []),
      paragraphHtml(escHtml(sign), { muted: true }),
    ].join("\n"),
  });
  return { subject, text, html };
}
