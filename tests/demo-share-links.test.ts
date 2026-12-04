import { describe, expect, it } from "vitest";
import { demoGiveSlug } from "@/app/demo/dashboard/sample";

// Review 04/12/2026: the demo's share link and poster pointed at the demo itself (dropping the amount) or at
// /c/sample-charity, which doesn't exist. On the test site they now open Givezy's test charity; elsewhere the
// demo says plainly that the address is a sample.
describe("where the demo's share links lead", () => {
  it("opens the test charity on the test site and on a local machine", () => {
    expect(demoGiveSlug("https://test.givezy.co.za")).toBe("demo-charity");
    expect(demoGiveSlug("https://test.givezy.co.za/")).toBe("demo-charity");
    expect(demoGiveSlug("http://localhost:3000")).toBe("demo-charity");
  });

  it("never points the live site's demo at a real charity's page", () => {
    expect(demoGiveSlug("https://givezy.co.za")).toBeNull();
    expect(demoGiveSlug("https://www.givezy.co.za")).toBeNull();
    expect(demoGiveSlug("")).toBeNull();
    expect(demoGiveSlug("not a url")).toBeNull();
  });
});
