/** Erasure: a "recorded a gift" row names the donor even after the gift was taken back (review 30/11/2026). */
import { describe, expect, it } from "vitest";
import { recordedGiftNamesThem } from "@/lib/privacy/scrub-actions";

describe("a recorded-gift action that names an erased donor", () => {
  const donors = new Set(["d1"]);
  it("is found by the donor record it was recorded for, even when the gift is gone", () => {
    expect(recordedGiftNamesThem({ details: { name: "Mrs S Cohen", donorId: "d1" }, undo: null }, new Set(), donors)).toBe(true);
  });
  it("older rows are found by one of their gifts in its undo", () => {
    expect(recordedGiftNamesThem({ details: { name: "S. Cohen" }, undo: { donationIds: ["g1"] } }, new Set(["g1"]), new Set())).toBe(true);
  });
  it("another donor's row is left alone", () => {
    expect(recordedGiftNamesThem({ details: { name: "David Mokoena", donorId: "d2" }, undo: { donationIds: ["g9"] } }, new Set(["g1"]), donors)).toBe(false);
    expect(recordedGiftNamesThem({ details: {}, undo: null }, new Set(), donors)).toBe(false);
  });
});
