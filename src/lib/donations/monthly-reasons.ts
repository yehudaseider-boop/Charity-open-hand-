/**
 * Why a monthly donation stopped, as written to `recurring_donations.ended_reason`. The server writes these and
 * the website and the phone app read them to decide what to offer, so they live here, with no imports (the app
 * shares this file).
 */
export const DECLINED_REASON = "the card was declined every time we tried this month";
export const NEW_CARD_NOT_REUSABLE = "the new card can't be used for monthly payments";

/**
 * Why a monthly donation is held by Givezy, as written to `recurring_donations.held_reason` when a payment on it was
 * disputed (a chargeback). While it is set the donor cannot resume it (the database refuses); only a Givezy admin
 * releases it (Yehuda, 07/12/2026).
 */
export const DISPUTE_HELD_REASON = "a payment was disputed";

/** What the donor sees instead of Resume while it is held, on the website and in the app, under its status "Paused by Givezy". */
export const DISPUTE_HELD_WORDS =
  "A payment on it was disputed with your bank (a chargeback). Nothing will be charged while it is paused. It stays paused until Givezy has looked into it, and we'll be in touch. You can still cancel it.";

/**
 * The payment provider's card charge changed after the donor agreed to their monthly amount (Yehuda, 07/12/2026). The
 * agreed amount (already formatted, "R196", or null to leave the figure out) is still what is collected; they will be asked
 * before it changes.
 */
export function cardChargeChangedWords(agreedMonthly: string | null): string {
  return agreedMonthly
    ? `The card charge has changed since you agreed to ${agreedMonthly} a month. We still collect ${agreedMonthly} a month, as you agreed, and Givezy will ask you before that changes.`
    : "The card charge has changed since you set this up. We still collect the amount you agreed to, and Givezy will ask you before that changes.";
}
