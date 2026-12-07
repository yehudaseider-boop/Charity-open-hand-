/**
 * The words for a monthly donor whose card charge has changed since they agreed (Yehuda, 07/12/2026, wording agreed
 * from the mockup): the question on the account page and in the app, the ask-first for stopping, and what happened
 * after each choice. Amounts and dates come in already formatted ("R207.12", "01/02/2027"). No imports: the phone app
 * shares this file.
 */

export type ChargeAskAmounts = {
  /** The gift alone. */
  gift: string;
  /** The contribution to Givezy, or null when there is none. */
  contribution: string | null;
  agreedCharge: string;
  todayCharge: string;
  agreedTotal: string;
  newTotal: string;
  withoutCoverTotal: string;
};

export const CHARGE_ASK_TITLE = "The card charge has changed";
export const AGREE_LABEL = (newTotal: string) => `Agree to ${newTotal} a month`;
export const STOP_LABEL = "Stop covering the card charge";

/** The question's two paragraphs. */
export function chargeAskWords(a: ChargeAskAmounts): [string, string] {
  const made = a.contribution
    ? `your ${a.gift} gift, ${a.contribution} to Givezy and ${a.agreedCharge} to cover the card charge`
    : `your ${a.gift} gift plus ${a.agreedCharge} to cover the card charge`;
  return [
    `You agreed to ${a.agreedTotal} a month: ${made}. At today's rates, covering it costs ${a.todayCharge}, so it would be ${a.newTotal} a month.`,
    `Until you choose, we keep collecting ${a.agreedTotal} a month, as you agreed.`,
  ];
}

/** Under the stop button: what stopping means. `charity` is the charity's name. */
export function stopHintWords(withoutCoverTotal: string, charity: string | null): string {
  return `If you stop covering it, you pay ${withoutCoverTotal} a month and ${charity ?? "the charity"} pays the card charge.`;
}

/** Asked first, before stopping. */
export function stopConfirmWords(withoutCoverTotal: string, charity: string | null): string {
  return `Stop covering the card charge? From your next payment you pay ${withoutCoverTotal} a month, and ${charity ?? "the charity"} pays the card charge.`;
}
export const STOP_CONFIRM_YES = "Stop covering it";
export const STOP_CONFIRM_NO = "Keep it as it is";

/**
 * What just happened. `nextDate` is the next payment's date when the monthly donation is active (null when paused:
 * nothing is collected until it is resumed).
 */
export function chargeDoneWords(kind: "agreed" | "stopped" | "undone", total: string, charity: string | null, nextDate: string | null): string {
  const to = charity ?? "the charity";
  const from = nextDate ? `From your next payment on ${nextDate}` : "When you resume it";
  if (kind === "agreed") return `Done. ${from}, we collect ${total} a month for ${to}.`;
  if (kind === "stopped") return `Done. ${from}, you pay ${total} a month to ${to}, and ${to} pays the card charge.`;
  return `Undone. We collect ${total} a month for ${to}, as you agreed before.`;
}

/** When nothing was changed. "too_late" comes with a way to reach a person where it shows. */
export function chargeRefusedWords(reason: "gone" | "nothing" | "moved" | "busy" | "too_late" | "error" | string): string {
  if (reason === "busy") return "A payment on this monthly donation is being collected right now, so nothing was changed. Try again in a few minutes.";
  if (reason === "too_late") return "That can't be undone any more, so nothing was changed. Contact us if you'd like your monthly amount changed.";
  if (reason === "moved") return "The card charge changed again just now, so nothing was changed. Have a look at the new amount and choose again.";
  if (reason === "nothing") return "There's nothing to change: your monthly donation already collects the amount you agreed to.";
  if (reason === "gone") return "We couldn't find that monthly donation. Nothing was changed.";
  return "We couldn't save that just now. Nothing was changed. Please try again.";
}
