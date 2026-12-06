import { describe, expect, it } from "vitest";
import { isFirstOnlineGift } from "@/app/charity-admin/[id]/overview-view";

// The charity dashboard's "Your first donation has arrived" card (character map, 06/12/2026).
describe("isFirstOnlineGift", () => {
  const online = { status: "paid" as const, recorded_method: null };
  it("shows for a single online gift", () => expect(isFirstOnlineGift(1, [online])).toBe(true));
  it("not for a gift the charity recorded or imported", () => expect(isFirstOnlineGift(1, [{ status: "paid", recorded_method: "eft" }])).toBe(false));
  it("not once a second gift is in", () => expect(isFirstOnlineGift(2, [online, online])).toBe(false));
  it("not when a refund brought the count back to one", () => expect(isFirstOnlineGift(1, [online, { status: "refunded", recorded_method: null }])).toBe(false));
  it("not with no gifts", () => expect(isFirstOnlineGift(0, [])).toBe(false));
});
