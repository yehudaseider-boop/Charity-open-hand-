/**
 * Platform configuration. The ONLY place fee, VAT, minimum and tax-year
 * values are defined. Nothing else in the code may hard-code them.
 *
 * Percentages are written as decimal strings ("3" means 3%) and converted to
 * integer parts-per-million by `percentToPpm`, so no floating point is ever
 * involved in money maths.
 */

export const platformConfig = {
  appName: "Givezy",
  appTagline: "Give to the causes you care about, simply.",

  locale: "en-ZA",
  timeZone: "Africa/Johannesburg",
  currency: "ZAR",

  fees: {
    /**
     * No platform fee and no processing fee on donations (Yehuda, 08/10/2026). Givezy earns a monthly fee from each
     * charity, invoiced outside the platform (Yehuda, 13/11/2026): nothing here bills charities.
     * The donor may give Givezy a separate contribution (the buttons below, or "No thanks").
     *
     * The gateway's own charge: each side pays it on its own share, in proportion
     * (Yehuda, 09/11/2026: "Givezy should cover ... its charge"). The charity pays the
     * charge on its gift, Givezy on the contribution. Was the charity on the whole
     * payment (14/10/2026). The donor may tick "cover the card charge" so the
     * charity gets the full gift (Yehuda, 25/10/2026); the box only shows once
     * the gateway's rates below are filled in.
     */
    gatewayChargePaidBy: "each" as "charity" | "givezy" | "each" | null,
    /**
     * The gateway's charge: South African local cards, 2.9% + R1 excluding VAT (Paystack support's answer of
     * 13/11/2026; Yehuda chose the local rate, 13/11/2026: "Yes"). International cards cost 3.1% + R1, so covering
     * one falls a little short (about 0.2% of the gift). VAT at 15% is added on top of the charge.
     */
    gatewayPercent: "2.9" as string | null,
    gatewayFixedCents: 100 as number | null,
    /** The rates above exclude VAT (Paystack, 13/11/2026). */
    gatewayRatesIncludeVat: false as boolean | null,
    /**
     * Whose rates the three above are: the PAYMENT_GATEWAY name they were given for. The "cover the card charge" box
     * only shows while that gateway takes payments (code review 02/12/2026), so a switch of provider hides it until
     * the new provider's rates are written here, in writing from that provider. Null hides the box.
     */
    gatewayRatesFor: "paystack" as string | null,
  },

  /**
   * Givezy's cut of each gift (Yehuda, 09/12/2026). Built switched off: `on` stays false until Yehuda says it starts.
   * Founding charities (the first 10, marked in Admin) pay no cut, for life. Every other charity: this share of each
   * gift, VAT included, taken out of the gift (the donor never pays more), rounded down to the cent in the charity's
   * favour. Each side pays the card charge on its own share (`gatewayChargePaidBy: "each"`). The monthly fee (R200
   * for founding charities, R400 for every other, Yehuda 09/12/2026) is billed outside the platform and is not here. Before switching on, see the go-live list
   * ("Platform fee").
   */
  platformFee: {
    on: false as boolean,
    /**
     * The database change that adds the founding mark and each donation's cut (20261209000001_platform_fee.sql) has
     * been applied where this code runs (TEST: 09/12/2026, Yehuda's "go"). Turn on once it has, and before `on`. Separate from `on` (code review
     * 09/12/2026): a gift already started with a cut is still checked and charged with that cut after `on` goes off.
     */
    columnsReady: true as boolean,
    /** 5% as parts per million. */
    ratePpm: 50_000,
    /** The rate already includes VAT: nothing is added on top. */
    includesVat: true as const,
  },

  /** Minimum donation to a charity. Confirmed: R30. */
  minDonationCents: 3_000,

  /**
   * How quickly we promise to review a charity's application once it is submitted (Yehuda, 30/10/2026:
   * "within 2 working days"). Shown on the apply page, after submitting and in the email; one place to change.
   */
  applicationReviewWorkingDays: 2,

  /** Largest single gift we accept online: R1 000 000. Above that, a typo is far more likely than a gift. */
  maxDonationCents: 100_000_000,

  /**
   * Whether the give form offers a contribution to Givezy. Off (Yehuda, 09/12/2026: "We not taking contributions
   * anymore", for now): the form shows no contribution and the server refuses one. Monthly donations set up before
   * then stop carrying one from their next collection (Yehuda, 10/12/2026; migration 20261210000003, which sets them
   * to 0 and logs each). If it comes back, it is for new gifts only. If it is ever switched off again while monthly
   * donations carry one, run the same change again. The settings below stay for when it comes back.
   */
  contributionsOpen: false as boolean,

  /** Minimum optional contribution to Givezy, for an amount the donor types under "Other". Confirmed: R10. */
  minContributionCents: 1_000,

  /**
   * Most a donor can add for Givezy on one gift: R5 000 (Yehuda, 22/11/2026). With a monthly gift it is per month.
   * Kept apart from the gift's maximum: a contribution this big is far more likely a typo than a choice.
   */
  maxContributionCents: 500_000,

  /**
   * The contribution to Givezy on the give form (Yehuda, 09/11/2026): these amount buttons, then "Other" and
   * "No thanks" (R0). Rand amounts, not a percentage. The default is preselected and must be one of the presets
   * (anything else starts on "No thanks"). With a monthly gift the contribution repeats each month.
   */
  contributionPresetsCents: [1_000, 1_500, 2_000],
  contributionDefaultCents: 1_000,

  vat: {
    /** Off until the company is VAT-registered. */
    enabled: false,
    ratePercent: "15",
  },

  taxYear: {
    /** SA tax year starts 1 March (month 3) and ends end of February. */
    startMonth: 3,
    /**
     * "Add my details after paying" (decided 04/11/2026 by Yehuda's CTO): a donor may add missing s18A details to a
     * gift of the tax year just closed only until this day (Johannesburg time) of the year it closed, the date the
     * annual IT3(d) return is due. The date is from accounting-firm and PBO-support sources, not SARS's own page:
     * confirm it with the accountant (go-live list).
     */
    lateDetailsUntil: { month: 5, day: 31 },
  },

  donor: {
    minimumAge: 18,
  },

  /**
   * Card-testing protection on every way a gift starts: the website's give form, monthly sign-up and the phone app
   * (built 11/11/2026). STARTING VALUES, for Yehuda to confirm before launch (go-live list). "tries" is how many are
   * allowed in "minutes"; the next one is refused with a plain "too many tries" message (nothing is charged).
   * An address is shared by many donors (an office, a school hall, a mobile network), so it gets more than an email.
   */
  givingGuard: {
    /**
     * Gift starts per email on one internet address (changed 23/11/2026, security review: these used to count per
     * email alone, so anyone could stop a named donor giving for a day by starting unpaid gifts with their email).
     * The values are unchanged; they now count an email together with the address it came from, like sign-in.
     */
    perEmail: { tries: 5, minutes: 10 },
    perEmailDay: { tries: 20, minutes: 1_440 },
    /**
     * Each email's own ceiling across all addresses (23/11/2026): ten times the limits above, so locking a donor out
     * needs starts from at least ten different internet addresses at once (each address is held to the limits above
     * for that email), and a donor signed in with that same email is never counted here at all. Card testing with
     * one email from many addresses still meets the per-address limits below and the wait after declined cards.
     * Starting values for Yehuda to confirm (go-live list).
     */
    perEmailAnyAddress: { tries: 50, minutes: 10 },
    perEmailAnyAddressDay: { tries: 200, minutes: 1_440 },
    /**
     * Gift starts per internet address. Raised on 12/11/2026 (from 30 and 150): South African mobile networks put
     * very many phones behind one shared address, so a busy campaign evening must not stop real donors. Starting
     * values for Yehuda to confirm (go-live list); the per-email limits above stay as they were.
     */
    perAddress: { tries: 60, minutes: 10 },
    perAddressDay: { tries: 300, minutes: 1_440 },
    /**
     * Declined cards: this many, and new gifts wait until the oldest is this old. An address gets far more than an
     * email, so a few declines on a shared office or mobile network address don't stop everyone behind it.
     */
    declinesPerEmail: { tries: 3, minutes: 60 },
    /** Raised from 15 on 12/11/2026, for shared mobile-network addresses. A starting value for Yehuda to confirm. */
    declinesPerAddress: { tries: 30, minutes: 60 },
    /** Alarms for the Givezy team (an email and Admin, Payments); these never stop anyone giving. */
    charityStartsAlarm: { tries: 60, minutes: 10 },
    charityDeclinesAlarm: { tries: 10, minutes: 60 },
    /** A give form sent sooner than this after the page opened is asked to press Give again (bots fill forms instantly). */
    minFillSeconds: 3,
  },

  /**
   * Sign-in limits on the website (security review, 12/11/2026). Counted per email together with the internet
   * address, so a stranger asking for links or typing wrong codes for someone's email cannot lock that person out
   * from their own phone or computer. Each email also has a much higher ceiling of its own (many addresses at once),
   * and each address a limit of its own across emails. Only wrong codes count, never a right one.
   */
  signInGuard: {
    linksPerEmailAndAddress: { tries: 5, minutes: 60 },
    linksPerEmail: { tries: 30, minutes: 60 },
    linksPerAddress: { tries: 20, minutes: 60 },
    wrongCodesPerEmailAndAddress: { tries: 10, minutes: 60 },
    wrongCodesPerEmail: { tries: 50, minutes: 60 },
    wrongCodesPerAddress: { tries: 30, minutes: 60 },
  },

  /**
   * The link a donor comes back on after paying (/donate/return, holding the gift's private credential) opens the
   * gift's status and its "Add your s18A details" form for this many days from when it was issued (Yehuda,
   * 23/11/2026). After that the page says the link has expired and offers "Email me a fresh link", which goes only to
   * the email the gift was made with and works for the same number of days. A signed-in donor always has the gift on
   * their account.
   */
  confirmationLink: {
    days: 30,
    /** "Email me a fresh link": per gift (a day) and per internet address (an hour). Counted before any lookup. */
    freshPerGift: { tries: 3, minutes: 1_440 },
    freshPerAddress: { tries: 10, minutes: 60 },
  },

  checkout: {
    /**
     * One tick on the website's give form instead of two: "I'm 18 or older and I agree to the Terms and Privacy
     * Policy, and that my details are shared with {charity} so they can record my donation." It records the same
     * agreements as the two ticks (decided 04/11/2026).
     * ON for the test site since 12/11/2026 (Yehuda: the form felt like too many ticks). Yosef must still approve the
     * wording before launch (go-live list); switch off to go back to the two ticks.
     */
    singleAgreementTick: true as boolean,
    /**
     * How a donor may pay a once-off gift on the payment provider's page (Yehuda, 07/12/2026: card only at launch).
     * A monthly donation is always card, whatever this says: only a card can be charged again. To widen it later, add
     * any of "apple_pay", "google_pay", "eft", "capitec_pay" or "qr": each provider's adapter offers the ones it has and
     * leaves out the rest. Before widening, the s18A receipt's "nature of donation" (printed as "Card (online)") must
     * come from the method actually used (go-live list, "Receipt nature of donation").
     */
    onceOffPaymentMethods: ["card"] as readonly PaymentMethod[],
  },
} as const;

/** A way to pay on the payment provider's page, in our own words (each gateway adapter maps it to its own). */
export type PaymentMethod = "card" | "apple_pay" | "google_pay" | "eft" | "capitec_pay" | "qr";

