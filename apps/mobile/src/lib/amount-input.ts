import { COMMA_THOUSANDS_MESSAGE, formatRand, parseRandToCents, usesCommaThousands } from "@shared/money";

/** Longest Rand amount a box takes ("99999999.99"): stops a stray long number breaking the layout. */
export const AMOUNT_MAX_LENGTH = 11;

/**
 * The box's own limit: the digits above plus room for the thousands spaces it adds ("99 999 999 999"). Typing is
 * limited by the digits (keepAmountLength), so the spaces never cost the donor a digit (04/12/2026).
 */
export const AMOUNT_BOX_MAX_LENGTH = AMOUNT_MAX_LENGTH + 4;

/** What the box keeps after a keystroke: `next`, unless it has more than AMOUNT_MAX_LENGTH characters besides spaces. */
export function keepAmountLength(next: string, previous: string): string {
  return next.replace(/[\s\u00A0]/g, "").length <= AMOUNT_MAX_LENGTH ? next : previous;
}

/**
 * The same words for a bad amount in every box in the app (give, goals, income, given elsewhere):
 * null when it reads as more than R0 (and, given `maxCents`, no more than that).
 */
export function amountProblem(input: string, example: string, maxCents?: { cents: number; what: string }): string | null {
  const cents = parseRandToCents(input);
  // Far more than makes sense is a typo, said kindly (break-it, 10/12/2026: R99 999 999 999 was saved as given elsewhere).
  if (cents !== null && maxCents && cents > maxCents.cents) return `That looks like a typo. ${maxCents.what} can be up to ${formatRand(maxCents.cents)}`;
  if (cents !== null && cents > 0) return null;
  if (usesCommaThousands(input)) return COMMA_THOUSANDS_MESSAGE;
  return `Enter an amount in Rand, for example ${example}`;
}

/**
 * An amount as the box shows it once the donor moves on (25/11/2026): Rand thousands with a space and cents only when
 * there are some ("1 234.50", "180"), the way amounts are written everywhere else. Left as typed (null) only when its
 * digits are longer than the box takes; the spaces have their own room (AMOUNT_BOX_MAX_LENGTH, 04/12/2026).
 */
export function groupedAmountInput(cents: number): string | null {
  const c = cents % 100;
  const digits = String((cents - c) / 100);
  const plain = c ? `${digits}.${String(c).padStart(2, "0")}` : digits;
  if (plain.length > AMOUNT_MAX_LENGTH) return null;
  const whole = digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return c ? `${whole}.${String(c).padStart(2, "0")}` : whole;
}
