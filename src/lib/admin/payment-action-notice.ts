/**
 * What Admin, Payments says after a button (code review 02/12/2026): what just happened, or why nothing did, and what
 * next. The action sends a key and the donation's short id in the address; only keys listed here are shown, and the
 * id only when it is 8 hex characters, so nothing typed into the address is ever repeated on the page.
 */

export type PaymentActionKey =
  | "refunded"
  | "refunded_already"
  | "charged_back"
  | "charged_back_already"
  | "not_paid"
  | "not_found"
  | "wrong_gateway"
  | "hold_released"
  | "no_dispute_hold"
  | "monthly_released"
  | "no_monthly_hold"
  | "closed_unpaid"
  | "not_waiting"
  | "hold_cleared"
  | "no_hold"
  | "split_paid"
  | "split_pending"
  | "split_failed"
  | "split_review"
  | "split_reversed"
  | "split_handled"
  | "split_closed"
  | "out_of_date"
  | "error";

type Tone = "success" | "warning" | "danger";

const WORDS: Record<PaymentActionKey, { tone: Tone; text: (d: string) => string }> = {
  refunded: { tone: "success", text: (d) => `${d} is marked refunded. It no longer counts for the charity. If it was on an s18A receipt, that receipt was withdrawn: issue the corrected one under Receipts.` },
  refunded_already: { tone: "success", text: (d) => `${d} was already marked refunded. Nothing more was changed.` },
  charged_back: {
    tone: "success",
    text: (d) => `${d} is marked charged back. It no longer counts for the charity, and a monthly donation paid with that card was stopped. If it was on an s18A receipt, that receipt was withdrawn: issue the corrected one under Receipts.`,
  },
  charged_back_already: { tone: "success", text: (d) => `${d} was already marked charged back. Nothing more was changed.` },
  not_paid: { tone: "warning", text: (d) => `${d} is no longer paid, so nothing was changed. Its current state is shown below.` },
  not_found: { tone: "warning", text: (d) => `We couldn't find ${lower(d)}. Nothing was changed. Refresh the page to see the latest list.` },
  wrong_gateway: { tone: "warning", text: (d) => `${d} was paid through a different payment provider from the one this refers to, so nothing was changed. Check the gift at the provider it was paid through.` },
  hold_released: { tone: "success", text: (d) => `The dispute hold on ${lower(d)} was released. The gift goes back on the charity's s18A receipts, and the donor may resume a monthly donation it paused.` },
  no_dispute_hold: { tone: "warning", text: (d) => `${d} had no dispute hold left to release. Nothing was changed.` },
  monthly_released: {
    tone: "success",
    text: () => "The monthly donation was released. It stays paused and nothing is charged: the donor can now resume it from their account.",
  },
  no_monthly_hold: { tone: "warning", text: () => "That monthly donation wasn't held any more. Nothing was changed." },
  closed_unpaid: { tone: "success", text: (d) => `${d} was closed unpaid. Nothing is owed, and it isn't counted as a declined card.` },
  not_waiting: { tone: "warning", text: (d) => `${d} is no longer waiting for payment, so nothing was changed. Its current state is shown below.` },
  hold_cleared: { tone: "success", text: (d) => `The hold on ${lower(d)} was released. What is left of the gift goes back on the charity's s18A receipts.` },
  no_hold: { tone: "warning", text: (d) => `${d} wasn't held any more. Nothing was changed.` },
  split_paid: { tone: "success", text: (d) => `${d} is marked paid. The donor gets their confirmation, and the gift counts for the charity and on its s18A receipt.` },
  split_pending: { tone: "warning", text: (d) => `The payment provider still shows ${lower(d)} as waiting, so it wasn't marked paid. Check at the provider again later.` },
  split_failed: { tone: "warning", text: (d) => `The payment provider says ${lower(d)} didn't go through, so it wasn't marked paid. Nothing is owed by the donor.` },
  split_review: { tone: "warning", text: (d) => `${d} still needs a person: the payment provider's answer doesn't match what we expected. It stays in the list below.` },
  split_reversed: { tone: "warning", text: (d) => `The payment provider shows ${lower(d)} as refunded or charged back, so it wasn't marked paid.` },
  split_handled: { tone: "warning", text: (d) => `${d} was already handled, so nothing was changed. Its current state is shown below.` },
  split_closed: { tone: "success", text: (d) => `${d} was closed unpaid: refunded to the donor, nothing owed, and it isn't counted as a declined card.` },
  out_of_date: { tone: "warning", text: () => "This button is out of date, so nothing was changed. Refresh the page and try again." },
  error: { tone: "danger", text: (d) => `That didn't go through: something went wrong on our side. Refresh the page to see where ${lower(d)} stands, then try again.` },
};

const lower = (d: string) => d.charAt(0).toLowerCase() + d.slice(1);

export function isPaymentActionKey(v: unknown): v is PaymentActionKey {
  return typeof v === "string" && Object.hasOwn(WORDS, v);
}

/** The words for the page, or null when the address carries nothing we sent. */
export function paymentActionNotice(key: unknown, shortId: unknown): { tone: Tone; text: string } | null {
  if (!isPaymentActionKey(key)) return null;
  const d = typeof shortId === "string" && /^[0-9a-f]{8}$/.test(shortId) ? `Donation ${shortId}` : "This donation";
  const w = WORDS[key];
  return { tone: w.tone, text: w.text(d) };
}
