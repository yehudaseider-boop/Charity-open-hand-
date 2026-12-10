/**
 * The give-journey design review (09/12/2026): the declined page says which gift it was and leads back to the charity,
 * the give form shows who the gift goes to (logo, Verified, s18A tick), and the monthly box no longer repeats the
 * split that the total just above already shows.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe("the declined page", () => {
  const src = read("src/app/donate/return/page.tsx");

  it("names the amount and the charity, with every month for a monthly gift", () => {
    expect(src).toContain("{formatRand(d.amount_cents)} to <bdi>{charity.name_en}</bdi>{d.recurring_id ? \", every month\" : \"\"}");
  });

  it("offers a way back to the charity beside Try again, but not when updating a card", () => {
    expect(src).toMatch(/charity && !cardUpdate \? \(\s*<Link href=\{`\/c\/\$\{charity\.slug\}`\}/);
  });

  it("a gift from the app opened in the phone's browser gets Try again and a way back to the app (10/12/2026)", () => {
    expect(src).toContain("returnActions({ cameFrom: d?.came_from, fromParam, sheetParam, status: \"failed\" }).tryAgain");
    expect(src).toMatch(/\{fromApp \? \(\s*<a href=\{APP_RETURN_LINK\}[^>]*>Back to the Givezy app<\/a>/);
  });

  it("trying a new card again from the app keeps the way back to the app", () => {
    expect(src).toContain('cardUpdate ? `${newCardPath(cardUpdate.recurringId, new Date())}${fromApp ? "&from=app" : ""}`');
  });
});

describe("the give form", () => {
  it("shows the charity's logo (or initials) and its badges under the heading", () => {
    const page = read("src/app/c/[slug]/donate/give-page.tsx");
    const strip = page.slice(page.indexOf('data-testid="give-trust-strip"'), page.indexOf("</div>", page.indexOf('data-testid="give-trust-strip"')));
    expect(strip).toContain("charity.logo_path ?");
    expect(strip).toContain("initials(charity.name_en)");
    expect(strip).toContain("<CharityBadges charity={charity} />");
    expect(page.indexOf("give-trust-strip")).toBeGreaterThan(page.indexOf("<h1"));
  });

  it("does not repeat the monthly split under the total", () => {
    expect(read("src/app/c/[slug]/donate/donate-flow.tsx")).not.toContain("monthlyParts");
  });
});
