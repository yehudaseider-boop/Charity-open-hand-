/** What the phone's "Menu:" button names as the page you're on (review 04/12/2026). */
import { describe, expect, it } from "vitest";
import { menuPageLabel } from "@/lib/charity/menu-label";

describe("the dashboard menu's name for the page you're on", () => {
  it("names a Keep in touch page by its own title, so the menu and the page agree", () => {
    expect(menuPageLabel("/thank-donors")).toBe("Thank donors (Keep in touch)");
    expect(menuPageLabel("/journey/winback")).toBe("Journeys (Keep in touch)");
  });

  it("names the pages reached from the Overview's buttons, never 'Dashboard pages'", () => {
    expect(menuPageLabel("/poster")).toBe("QR poster");
    expect(menuPageLabel("/website-button")).toBe("Website button");
  });

  it("leaves the menu's own pages to the menu", () => {
    expect(menuPageLabel("/donations")).toBeNull();
    expect(menuPageLabel("")).toBeNull();
  });
});
