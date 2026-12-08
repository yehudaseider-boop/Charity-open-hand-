/**
 * What a monthly donor is asked when the card charge changed since they agreed (Yehuda, 07/12/2026), the wording
 * agreed from the mockup, the one-time email, and the app's copy of the question (only without an amount added on our
 * website, which the app doesn't name). Pure.
 */
import { describe, expect, it } from "vitest";
import { cardChargeOffer, monthlyCardChargeAt, type CardChargeRates } from "@/lib/fees";
import { chargeAskWords, chargeDoneWords, chargeRefusedWords, stopConfirmWords, stopHintWords } from "@/lib/donations/card-charge-words";
import { cardChargeChangedEmail } from "@/lib/donations/monthly-email";
import { toRecurring, type RecurringRow } from "../apps/mobile/src/lib/live-giving";

const RATES: CardChargeRates = { percentPpm: 29_000, fixedCents: 100, vatOnTopPpm: 150_000 };

describe("the card charge question", () => {
  it("is asked only when a saved charge differs from today's", () => {
    expect(cardChargeOffer({ amountCents: 20_000, contributionCents: 0, covers: true, savedRaw: 637 }, 712)).toEqual({
      agreedChargeCents: 637,
      todayChargeCents: 712,
      withoutCoverTotalCents: 20_000,
      agreedTotalCents: 20_637,
      newTotalCents: 20_712,
    });
    expect(cardChargeOffer({ amountCents: 20_000, contributionCents: 0, covers: true, savedRaw: 712 }, 712)).toBeNull();
    expect(cardChargeOffer({ amountCents: 20_000, contributionCents: 0, covers: true, savedRaw: 637 }, null)).toBeNull();
    expect(cardChargeOffer({ amountCents: 20_000, contributionCents: 0, covers: false, savedRaw: 637 }, 712)).toBeNull();
    expect(cardChargeOffer({ amountCents: 20_000, contributionCents: 0, covers: true, savedRaw: null }, 712)).toBeNull();
    // Lower rates are asked about too: agreeing then lowers what they pay.
    expect(cardChargeOffer({ amountCents: 20_000, contributionCents: 1_000, covers: true, savedRaw: 700 }, 650)?.newTotalCents).toBe(21_650);
  });

  it("says it in the agreed words", () => {
    const a = { gift: "R200", contribution: null, agreedCharge: "R6.37", todayCharge: "R7.12", agreedTotal: "R206.37", newTotal: "R207.12", withoutCoverTotal: "R200" };
    expect(chargeAskWords(a)).toEqual([
      "You agreed to R206.37 a month: your R200 gift plus R6.37 to cover the card charge. At today's rates, covering it costs R7.12, so it would be R207.12 a month.",
      "Until you choose, we keep collecting R206.37 a month, as you agreed.",
    ]);
    expect(chargeAskWords({ ...a, contribution: "R10", withoutCoverTotal: "R210" })[0]).toContain("your R200 gift, R10 to Givezy and R6.37 to cover the card charge");
    expect(stopHintWords("R200", "Sample Home")).toBe("If you stop covering it, you pay R200 a month and Sample Home pays the card charge.");
    expect(stopConfirmWords("R200", "Sample Home")).toBe("Stop covering the card charge? From your next payment you pay R200 a month, and Sample Home pays the card charge.");
    expect(chargeDoneWords("agreed", "R207.12", "Sample Home", "01/02/2027")).toBe("Done. From your next payment on 01/02/2027, we collect R207.12 a month for Sample Home.");
    expect(chargeDoneWords("agreed", "R207.12", "Sample Home", null)).toBe("Done. When you resume it, we collect R207.12 a month for Sample Home.");
    expect(chargeDoneWords("undone", "R206.37", "Sample Home", null)).toBe("Undone. We collect R206.37 a month for Sample Home, as you agreed before.");
    for (const r of ["moved", "nothing", "gone", "error"]) expect(chargeRefusedWords(r)).toMatch(/[Nn]othing (was changed|to change)/);
  });

  it("emails once in the agreed words, naming the app only when the app can ask", () => {
    const base = { charityName: "Sample Home", gift: "R200", contribution: null, agreedTotal: "R206.37", todayCharge: "R7.12", newTotal: "R207.12", withoutCoverTotal: "R200", manageUrl: "https://test.givezy.co.za/account", helpEmail: "hello@example.org" };
    const m = cardChargeChangedEmail(base);
    expect(m.subject).toBe("The card charge on your monthly donation has changed");
    expect(m.text).toContain("You give Sample Home R200 a month and chose to cover the card charge, so you agreed to R206.37 a month.");
    expect(m.text).toContain("Nothing changes unless you say so. We keep collecting R206.37 a month until you choose.");
    expect(m.text).toContain("Choose on your account:\nhttps://test.givezy.co.za/account");
    expect(m.text).toContain("Givezy app (Progress tab)");
    const withContribution = cardChargeChangedEmail({ ...base, contribution: "R10", withoutCoverTotal: "R210" });
    expect(withContribution.text).toContain("R200 a month, with R10 to Givezy, and chose");
    expect(withContribution.text).not.toContain("Givezy app");
    expect(m.text).not.toMatch(/paystack|stitch|!/i);
  });

  it("is asked in the app with the same amounts, only when the rates are known and nothing was added on our website", () => {
    const today = monthlyCardChargeAt(20_000, 0, true, RATES);
    const row = (over: Partial<RecurringRow> = {}): RecurringRow => ({ id: "r1", amount_cents: 20_000, contribution_cents: 0, covers_card_charge: true, card_charge_cents: today - 75, status: "active", next_charge_at: "2027-01-05T06:00:00Z", charities: { slug: "s", name_en: "Sample Home" }, ...over });
    const [r] = toRecurring([row()], { known: true, rates: RATES });
    expect(r.chargeOffer).toEqual({ agreedChargeCents: today - 75, todayChargeCents: today, withoutCoverTotalCents: 20_000, agreedTotalCents: 20_000 + today - 75, newTotalCents: 20_000 + today });
    expect(toRecurring([row()], { known: false })[0].chargeOffer).toBeUndefined();
    expect(toRecurring([row({ contribution_cents: 1_000 })], { known: true, rates: RATES })[0].chargeOffer).toBeUndefined();
    expect(toRecurring([row({ card_charge_cents: today })], { known: true, rates: RATES })[0].chargeOffer).toBeUndefined();
    expect(toRecurring([row({ status: "failed" })], { known: true, rates: RATES })[0].chargeOffer).toBeUndefined();
  });
});
