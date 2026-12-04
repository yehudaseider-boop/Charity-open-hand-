import { describe, expect, it } from "vitest";
import { nextDayOfMonth } from "@/lib/dates";

/** The For donors sample monthly card's "Next gift" date (review 04/12/2026: a fixed date went stale). */
describe("the next time a monthly day comes round, in Johannesburg", () => {
  it("is later this month when the day is still to come", () => {
    expect(nextDayOfMonth(new Date("2026-12-01T08:00:00Z"), 3)).toBe("03/12/2026");
  });
  it("is next month on and after the day, across a new year", () => {
    expect(nextDayOfMonth(new Date("2026-12-03T08:00:00Z"), 3)).toBe("03/01/2027");
    expect(nextDayOfMonth(new Date("2026-12-04T08:00:00Z"), 3)).toBe("03/01/2027");
  });
  it("uses Johannesburg's date, not UTC's (23:30 UTC on the 2nd is already the 3rd there)", () => {
    expect(nextDayOfMonth(new Date("2026-12-02T23:30:00Z"), 3)).toBe("03/01/2027");
  });
  it("takes the last day of a shorter month", () => {
    expect(nextDayOfMonth(new Date("2027-01-31T08:00:00Z"), 31)).toBe("28/02/2027");
  });
});
