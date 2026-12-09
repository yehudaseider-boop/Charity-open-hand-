/**
 * Told to the donor when a monthly payment could not be collected. DRAFT WORDING for Yehuda's review.
 * Says what happened and what didn't ("nothing more is charged"), gives one next step (put in a new card,
 * which carries the same monthly donation on), and a way to reach a person when we have an address.
 */
export function monthlyFailedEmail(d: {
  charityName: string;
  totalText: string;
  cardLast4: string | null;
  final: boolean;
  manageUrl?: string;
  /** The donor's own "Update my card" link (signed, for this monthly donation only). */
  newCardUrl?: string;
  /** Givezy's support address, once there is one. */
  helpEmail?: string | null;
}) {
  const card = d.cardLast4 ? `your card ending ${d.cardLast4}` : "your card";
  const newCard = d.newCardUrl
    ? `To use a different card, put it in here. This month's ${d.totalText} is paid with it, and your monthly donation carries on as before:\n${d.newCardUrl}`
    : null;
  const lines = d.final
    ? [
        `We could not collect your monthly donation of ${d.totalText} to ${d.charityName} from ${card}. We tried three times over the last few days.`,
        "",
        "We have stopped your monthly donation, so nothing more will be charged to that card.",
        ...(newCard ? ["", newCard] : ["", "To carry on giving monthly, start a new monthly donation on the charity's page."]),
      ]
    : [
        `We could not collect your monthly donation of ${d.totalText} to ${d.charityName} from ${card}. Nothing was charged.`,
        "",
        "We will try the same card again within the next few days.",
        ...(newCard ? ["", newCard] : []),
      ];
  // No app line while the app isn't in the stores (Yehuda, 09/12/2026: "Drop the app line from the monthly emails too").
  lines.push("", `You can pause or cancel a monthly donation at any time${d.manageUrl ? ` at ${d.manageUrl}` : " from your Givezy account"}.`);
  if (d.helpEmail) lines.push("", `Questions? Email us at ${d.helpEmail} and a person will help.`);
  lines.push("", "Givezy");
  return { subject: d.final ? `Your monthly donation to ${d.charityName} has stopped` : `We could not collect your monthly donation to ${d.charityName}`, text: lines.join("\n") };
}

/**
 * Told once when the card charge on a monthly donation changes after the donor agreed to their amount (Yehuda,
 * 07/12/2026, wording agreed from the mockup). Nothing changes unless they say so: the agreed amount is still
 * collected. Amounts come in already formatted ("R207.12"). The way to reach a person is the support address (a reply
 * goes to the sending address, which nobody reads). The app isn't named (09/12/2026): the account page is the one place
 * to choose, while the app isn't in the stores.
 */
export function cardChargeChangedEmail(d: {
  charityName: string;
  gift: string;
  /** The contribution to Givezy on it, or null when there is none. */
  contribution: string | null;
  agreedTotal: string;
  todayCharge: string;
  newTotal: string;
  withoutCoverTotal: string;
  manageUrl?: string;
  helpEmail?: string | null;
}) {
  const gives = d.contribution ? `${d.gift} a month, with ${d.contribution} to Givezy,` : `${d.gift} a month`;
  const lines = [
    "Hi,",
    "",
    `You give ${d.charityName} ${gives} and chose to cover the card charge, so you agreed to ${d.agreedTotal} a month.`,
    "",
    `The card charge has changed. Covering it now costs ${d.todayCharge}, so it would be ${d.newTotal} a month.`,
    "",
    `Nothing changes unless you say so. We keep collecting ${d.agreedTotal} a month until you choose.`,
    "",
    ...(d.manageUrl ? ["Choose on your account:", d.manageUrl, ""] : []),
    `${d.manageUrl ? "There" : "On your Givezy account"} you can agree to ${d.newTotal} a month, or stop covering the card charge and pay ${d.withoutCoverTotal} a month (${d.charityName} then pays the card charge).`,
  ];
  if (d.helpEmail) lines.push("", `Questions? Email us at ${d.helpEmail} and a person will help.`);
  lines.push("", "Givezy");
  return { subject: "The card charge on your monthly donation has changed", text: lines.join("\n") };
}
