/**
 * The payment gateway adapter. Nothing outside src/lib/gateway may refer to
 * a specific gateway; everything goes through this interface.
 */

export type CheckoutRequest = {
  /** Our reference for the payment (unique per donation). */
  reference: string;
  /** What the donor pays, in cents: the two lines below added together. */
  totalCents: number;
  /**
   * The separate line items, always recorded apart. `contributionCents` is everything that stays with Givezy: the
   * donor's contribution plus Givezy's cut of the gift (platform fee, 09/12/2026). Built with `paymentLines`.
   */
  lines: { charityCents: number; contributionCents: number };
  /**
   * The charity's own account at the gateway, only when this gateway splits
   * payments (see `splitsPayments`). Null means the whole payment settles to
   * Givezy, which then owes the charity its line.
   */
  charityAccountRef: string | null;
  /**
   * Who pays the gateway's own charge when a payment is split: the charity (out of its
   * donation), Givezy (out of its share), or each on its own share ("each", in proportion; decided by
   * Yehuda 09/11/2026). Null until decided, and a split payment is never started without it.
   */
  feeBearer: "charity" | "givezy" | "each" | null;
  email: string;
  /**
   * The donor is starting a monthly donation: take the payment by card only, so the gateway
   * returns a reusable card authorisation (see `VerifiedTransaction.authorization`).
   */
  saveCard?: boolean;
  /** Where the donor returns after paying. */
  returnUrl: string;
  description: string;
};

export type TransactionStatus = "success" | "failed" | "pending";

/** A card the donor allowed us to charge again (monthly donations). A secret: store it encrypted, never show it. */
export type CardAuthorization = {
  code: string;
  /** False when the gateway will not let us charge this card again (not every payment method can be reused). */
  reusable: boolean;
  last4: string | null;
  brand: string | null;
  /** "mm/yyyy" */
  expires: string | null;
};

export type VerifiedTransaction = {
  reference: string;
  status: TransactionStatus;
  amountCents: number;
  currency: string;
  /** The gateway's own id for the payment. */
  gatewayTransactionId: string;
  /** When the gateway says the payment went through, if it says. */
  paidAt?: string | null;
  /** The card used, when the gateway returns one that can be charged again. */
  authorization?: CardAuthorization | null;
  /**
   * How the gateway says the payment was made, as it says it, tidied to lower case letters, digits and underscores
   * (for example "card"). Null when it doesn't say. Saved on the donation; see `donationNature` for what a receipt prints.
   */
  channel?: string | null;
  /**
   * The gateway says the donor opened its payment page and left without paying (still "pending": they could come
   * back). Only an old payment in this state is closed as failed, by the daily check (see confirm.ts).
   */
  abandoned?: boolean;
  /**
   * The gateway took this payment and then gave the money back (a refund or reversal). That is never a declined card:
   * `status` is "failed" (no money is held), so a caller that only asks "was it paid?" reads it as not paid, but
   * anything that records a payment's outcome must check this first. confirm.ts holds such a payment for a person and
   * never marks it failed, counts it as a decline or closes a monthly donation over it.
   */
  reversed?: boolean;
  /**
   * The gateway turned the payment down for a reason it says isn't the donor's card (its own side, a set-up problem),
   * as opposed to a card the bank declined (review 03/12/2026). `status` is "failed" (nothing was taken), but
   * confirm.ts holds it for a person: it is never marked failed, counted as a decline, emailed to the donor as a
   * declined card, or allowed to stop a monthly donation. Only from gateways that say why a payment failed.
   */
  notTheCard?: boolean;
  /**
   * The accounts at the gateway this payment names as getting a share (a charity's subaccount), as the gateway reports
   * them; an empty list when it names none. Only from gateways with `reportsSplit`. confirm.ts holds a split payment
   * that doesn't name the charity's own account (fresh review, 25/11/2026: nothing checked where the money landed).
   */
  settledTo?: string[];
  /**
   * Each account the gateway says this payment was split to, with the amount it split to it in cents (null when it
   * doesn't say). Only from a gateway that reports split amounts; left out, only the account is checked. confirm.ts
   * holds a split payment whose amount to the charity's own account isn't the charity's line (code review 27/11/2026).
   */
  splits?: { account: string; cents: number | null }[];
};

export type ChargeRequest = {
  /** Our reference for this charge (unique per attempt); the donation id. */
  reference: string;
  authorizationCode: string;
  email: string;
  totalCents: number;
  lines: { charityCents: number; contributionCents: number };
  charityAccountRef: string | null;
  feeBearer: "charity" | "givezy" | "each" | null;
  description: string;
  /** A monthly collection (the default) or a once-off gift charged to the donor's saved card. Recorded with the charge. */
  monthly?: boolean;
};

export type WebhookEvent = {
  /** Unique per event, for idempotency. */
  eventId: string;
  /**
   * What happened. A refund or dispute names the original payment in `reference`. Only a full refund is
   * acted on by itself; partial refunds and disputes are held for a person (see donations/reverse.ts).
   * "refund_failed": a refund the gateway says failed. It changes nothing on the gift; it is recorded for a person
   * (Admin, Payments) and finished, never retried (code review 02/12/2026).
   */
  type: "payment_succeeded" | "payment_failed" | "refund_processed" | "refund_failed" | "dispute_opened" | "dispute_resolved" | "other";
  reference: string | null;
  /** For a refund: the amount refunded, in cents, when the gateway says. */
  amountCents?: number | null;
  /** For a refund: the currency of that amount, when the gateway says ("ZAR"). Anything else is held for a person. */
  currency?: string | null;
  /** For a resolved dispute: the gateway's own word for the outcome, kept for the person who checks it. */
  detail?: string | null;
  /**
   * True when the event only counts once the gateway has been asked about it (`completeWebhook`), for example a refund
   * or dispute looked up by the gateway's own id. Until then `type` and `reference` are only what the message says.
   */
  needsLookup?: boolean;
  raw: unknown;
};

/**
 * How a closed dispute (chargeback) ended, as the payment provider says when asked directly (`lookupDispute`), never
 * from the message alone (Yehuda, 10/12/2026: a lost one is marked charged back automatically, with guards).
 * "lost": the provider says the money went back to the donor. Anything else, or a word not yet confirmed in the
 * provider's test mode, is "other" and stays with a person.
 */
export type DisputeFinding = {
  outcome: "lost" | "other";
  /** Our reference for the disputed payment, as the provider's own record names it. */
  reference: string | null;
  /** What the provider took back from the charity, in cents, when it says. */
  amountCents: number | null;
  currency: string | null;
  /** The provider's own word for the outcome, kept for the person who checks it. */
  word: string | null;
};

export type CharityAccountRequest = {
  charityId: string;
  businessName: string;
  bankName: string;
  accountNumber: string;
  branchCode: string;
  accountHolder: string;
};

/** A charity's bank account, to ask the gateway whether it is real and in the charity's name. */
export type BankAccountCheckRequest = {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
};

/**
 * What the gateway says about a charity's bank account. Information for the Givezy admin only: it never
 * approves anything by itself, and a charity is never held up because the check couldn't run.
 */
export type BankAccountCheck = {
  verified: boolean;
  accountOpen: boolean;
  acceptsCredits: boolean;
  holderMatches: boolean;
  openMoreThanThreeMonths: boolean;
  /** The gateway's own words, if it gives any. */
  message: string | null;
};

/** One line of a payout: a payment paid out to the charity, or money taken back out of the payout. */
export type PayoutLine = {
  /** Our reference for the payment (the donation id), when the gateway gives it. */
  reference: string | null;
  kind: "payment" | "refund" | "chargeback" | "other";
  /** What the gateway counts for this line before its fee, in cents. Negative for money taken back. */
  grossCents: number;
  /** The gateway's own fee on this line, in cents, as it reports it. Never worked out by us. */
  feeCents: number;
  /** What this line adds to the deposit, in cents. Negative for money taken back. */
  netCents: number;
};

/** A payout: one deposit the gateway made, or will make, into a charity's bank account. */
export type Payout = {
  /** The gateway's own id for the payout. */
  ref: string;
  /** The day the money was (or will be) paid out, yyyy-mm-dd, as the gateway says. */
  paidOutOn: string;
  /** The deposit amount, in cents, as the gateway says. */
  amountCents: number;
  status: "paid" | "pending" | "failed";
  lines: PayoutLine[];
};

export interface PaymentGateway {
  /** Short name stored on donations and charities, e.g. "test". */
  readonly name: string;
  /**
   * Can this gateway pay the charity's line straight into the charity's own
   * account (a split payment)? Never assumed: set per gateway only once it is
   * confirmed for South African merchants.
   */
  readonly splitsPayments: boolean;
  /**
   * True only for a pretend gateway that moves no real money (the test gateway). It may take a gift with no split and
   * before who pays the gateway's charge is decided; a real gateway never may. Callers ask this, never the name.
   */
  readonly practiceOnly: boolean;
  /**
   * False when this gateway cannot yet save a card or charge one later (monthly gifts and saved cards). Said to the donor
   * before anything is recorded. Left out, it means it can.
   */
  readonly supportsSavedCards?: boolean;
  /**
   * True when `verifyTransaction` says which account a split payment went to (`settledTo`). Then a split payment is
   * only marked paid if it names the charity's own account; a gateway that can't say yet is left unchecked.
   */
  readonly reportsSplit?: boolean;
  /**
   * How long a page from `createCheckout` can still be paid, in minutes from when it was opened, when this gateway puts
   * an expiry on every page it opens (the one place that number lives is the adapter). Left out when the gateway's pages
   * have no expiry we set or know of: a caller must then assume a page may stay payable for its own longest hold.
   */
  readonly paymentPageMinutes?: number;
  /** Start a hosted checkout. Returns the page to send the donor to. */
  createCheckout(req: CheckoutRequest): Promise<{ redirectUrl: string }>;
  /**
   * Charge a card the donor authorised earlier (a monthly donation). The answer is only a
   * first indication: the result is always confirmed with `verifyTransaction` before it counts.
   */
  chargeAuthorization(req: ChargeRequest): Promise<{ status: TransactionStatus }>;
  /** Ask the gateway directly whether a payment went through. */
  verifyTransaction(reference: string): Promise<VerifiedTransaction>;
  /** Check a webhook's signature and read it. Returns null if the signature is wrong. */
  parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent | null>;
  /**
   * Optional: finish an event that `needsLookup`, by asking the gateway. Called only after the event is stored (code
   * review 27/11/2026), so a lookup that fails (an outage, a missing permission) or an answer that isn't final yet
   * throws and leaves the event stored and unhandled: listed in Admin, Payments and the daily email, and tried again
   * when the gateway sends it again. Never lost, never counted twice.
   */
  completeWebhook?(event: WebhookEvent): Promise<WebhookEvent>;
  /**
   * Optional: ask the gateway directly how a closed dispute ended. Only a provider whose word for a lost dispute has
   * been confirmed in its test mode has this; without it a closed dispute is always left with a person. An error is
   * never retried for this: the dispute is then left with a person, as before.
   */
  lookupDispute?(event: WebhookEvent): Promise<DisputeFinding>;
  /** Register a charity's settlement bank account. Returns the gateway's reference. */
  createCharityAccount(req: CharityAccountRequest): Promise<{ accountRef: string }>;
  /**
   * The payouts the gateway made into one charity's account since a day (yyyy-mm-dd), each with its lines:
   * the payments in it, each payment's fee, and anything taken back out (refunds, chargebacks).
   */
  listPayouts(args: {
    charityId: string;
    charityAccountRef: string;
    since: string;
    /** Payouts (by `ref`) already kept as final: left out without reading their lines again. */
    skipRefs?: ReadonlySet<string>;
    /** Don't start reading another payout after this time (epoch ms); what was read in full is still returned. */
    deadline?: number;
  }): Promise<Payout[]>;
  /**
   * Optional: the payments the gateway says succeeded between two times (ISO), for the daily comparison with our own
   * paid gifts (payment check, 10/12/2026). Only reads; a gateway without it is simply not compared.
   */
  listSuccessfulPayments?(args: { from: string; to: string; deadline?: number }): Promise<ProviderPayment[]>;
  /**
   * Optional: check a charity's bank account with the bank (is it open, does it take payments in, is it in the
   * charity's name). A gateway without it simply shows "not checked".
   */
  checkBankAccount?(req: BankAccountCheckRequest): Promise<BankAccountCheck>;
}

/**
 * One payment as the gateway lists it: our reference, what it took in cents, and the currency. `charityCents`: what
 * the gateway says it sent to the charity's own account for it, before the gateway's own charge (the split amount
 * check, Yehuda 10/12/2026). An adapter sets it only once that field is confirmed in the provider's test mode; left
 * out, the split isn't compared.
 */
export type ProviderPayment = { reference: string; amountCents: number; currency: string; charityCents?: number | null };

export class GatewayError extends Error {
  /** True when the gateway says it has no record of the reference (it never received the payment). */
  readonly notFound: boolean;
  /**
   * True when the gateway answered and turned the request down (for example a card authorisation it
   * will no longer charge). False for "never received", timeouts, network failures and outages.
   */
  readonly refused: boolean;
  /** The gateway's own words when it turned a request down (for showing a person why), if it gave any. */
  readonly said: string | null;
  /** True when the gateway could not be reached at all (network failure or timeout). */
  readonly unreachable: boolean;
  /**
   * True only when the gateway's answer says the card itself was declined or can no longer be charged (a refusal
   * whose words the adapter recognises). A refusal for any other reason (a field it didn't like, a split it
   * couldn't make) is our problem or the gateway's, never the donor's card: it is not a decline.
   */
  readonly declined: boolean;
  /**
   * True when this error was raised before anything was sent to the gateway (a missing key, a payment we would not
   * start, a feature not built yet): nothing can have been charged. False for every error that came from a call.
   */
  readonly beforeSend: boolean;
  constructor(message: string, opts: { notFound?: boolean; refused?: boolean; said?: string | null; unreachable?: boolean; declined?: boolean; beforeSend?: boolean } = {}) {
    super(message);
    this.notFound = opts.notFound ?? false;
    this.refused = opts.refused ?? false;
    this.said = opts.said ?? null;
    this.unreachable = opts.unreachable ?? false;
    this.declined = (opts.declined ?? false) && this.refused;
    this.beforeSend = opts.beforeSend ?? false;
  }
}

/**
 * The gateway answered that the card was declined (or can't be charged again). Only this counts as a declined
 * monthly collection: any other error (an outage, a request it refused for another reason) never tells a donor
 * their card was declined, never stops a monthly donation and never drops a saved card.
 */
export function isGatewayDecline(e: unknown): boolean {
  return e instanceof GatewayError && e.declined;
}

/** The gateway answered and said no, as opposed to never receiving the request or being unreachable. */
export function isGatewayRefusal(e: unknown): boolean {
  return e instanceof GatewayError && e.refused;
}

/** The gateway has never heard of this payment, as opposed to being unreachable or failing. */
export function isGatewayNotFound(e: unknown): boolean {
  return e instanceof GatewayError && e.notFound;
}
