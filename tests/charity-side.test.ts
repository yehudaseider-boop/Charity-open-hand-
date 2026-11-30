/** Which sign-in, second-step and agreement pages wear the charity header (Yehuda 30/11/2026, option 1). */
import { describe, expect, it } from "vitest";
import { leadsToCharitySide } from "@/lib/charity-side";

describe("leadsToCharitySide", () => {
  it("is true for the dashboard and apply, also when the address sits inside another", () => {
    for (const next of ["/charity-admin", "/charity-admin/abc/receipts", "/apply", "/apply?name=Meals", `/mfa?next=${encodeURIComponent("/charity-admin/abc")}`, `/agree?next=${encodeURIComponent(`/mfa?next=${encodeURIComponent("/charity-admin")}`)}`]) {
      expect([next, leadsToCharitySide(next)]).toEqual([next, true]);
    }
  });

  it("is false for the donor side, Givezy's admin, look-alikes and nonsense", () => {
    for (const next of [undefined, "", "/account", "/admin", "/charity-adminx", "/applying", "/charities", "https://example.com/charity-admin", "/mfa?next=%E0%A4%A", "/mfa?next=%2Faccount", 42]) {
      expect([next, leadsToCharitySide(next)]).toEqual([next, false]);
    }
  });
});
