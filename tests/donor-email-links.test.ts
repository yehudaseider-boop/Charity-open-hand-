import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { checkAppeal } from "@/lib/charity/appeals-rules";
import { checkThankYou } from "@/lib/charity/thank-you";
import { hasOutsideWebAddress } from "@/lib/charity/thank-you-note";
import { ownSiteHosts } from "@/lib/request-origin";

// Review 02/12/2026: news, appeals and thank-yous carry no links, except to Givezy's own site (the email-donors page
// pre-fills "See more on our page: <SITE_URL>/c/<slug>", which must still go through).
const own = ["givezy.co.za", "test.givezy.co.za"];

describe("links in a charity's emails to donors", () => {
  it("reads the site's own addresses from SITE_URL and COMING_SOON_HOSTS", () => {
    expect(ownSiteHosts({ SITE_URL: "https://Test.Givezy.co.za/", COMING_SOON_HOSTS: "givezy.co.za, https://other.example:443/x" })).toEqual([
      "test.givezy.co.za",
      "givezy.co.za",
      "other.example",
    ]);
    expect(ownSiteHosts({ SITE_URL: "http://127.0.0.1:3000" })).toEqual(["127.0.0.1"]);
    expect(ownSiteHosts({})).toEqual([]);
  });

  it("lets Givezy's own addresses through, and nothing else", () => {
    for (const ok of [
      "See more on our page: https://givezy.co.za/c/soup-kitchen",
      "See more on our page: https://test.givezy.co.za/c/soup-kitchen.",
      "Our page: www.givezy.co.za/c/soup-kitchen and givezy.co.za",
      "Write to hello@soupkitchen.org.za with questions.",
      "We packed 3.5 tonnes of food, e.g. rice.",
    ]) expect(hasOutsideWebAddress(ok, own), ok).toBe(false);
    for (const bad of [
      "Give here: https://donate.example/x",
      "https://givezy.co.za.evil.com/c/x",
      "https://givezy.co.za@evil.com/",
      "https://givezy.co.za/c/x?next=https://evil.com",
      "evil.com",
      "www.evil.co.za",
      "https://notgivezy.co.za/c/x",
    ]) expect(hasOutsideWebAddress(bad, own), bad).toBe(true);
    // Without any own address set, every web address is refused.
    expect(hasOutsideWebAddress("https://givezy.co.za/c/x", [])).toBe(true);
  });

  it("refuses an appeal with an outside link, saying nothing was sent", () => {
    const r = checkAppeal({ subject: "Winter parcels at bit.ly/x", body: "Give now at https://donate.example/winter please." }, own);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fieldErrors.subject).toMatch(/web address/i);
      expect(r.fieldErrors.body).toMatch(/Nothing was sent/);
    }
    const prefilled = checkAppeal({ subject: "News from Soup Kitchen", body: "We packed 200 parcels.\n\nSee more on our page: https://givezy.co.za/c/soup-kitchen" }, own);
    expect(prefilled.ok).toBe(true);
  });

  it("refuses a thank-you with an outside link, saying nothing was sent", () => {
    const r = checkThankYou("Thank you. Read more at soupkitchen.org.za", own);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/web address.*Nothing was sent/s);
    expect(checkThankYou("Thank you. See what you helped do: https://givezy.co.za/c/soup-kitchen", own)).toEqual({
      ok: true,
      body: "Thank you. See what you helped do: https://givezy.co.za/c/soup-kitchen",
    });
  });
});
