/**
 * The app's browser preview (public/app-preview/index.html) says it uses made-up charities and gifts on every screen
 * size (review 02/12/2026): on a phone the laptop's side text is hidden, so a short note stays above the app.
 * Checked at 375px wide with Playwright when it was made; this keeps the rule from slipping back.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../public/app-preview/index.html", import.meta.url), "utf8");
const phoneRules = /@media \(max-width: 480px\) \{([\s\S]*?)\}\s*\n/.exec(html)?.[1] ?? "";

describe("the app preview page", () => {
  it("has a phone note that says the charities and gifts are made up and nothing is saved or charged", () => {
    const note = /<p class="phone-note"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    expect(note).toMatch(/made-up charities and gifts/);
    expect(note).toMatch(/Nothing here is saved or charged/);
  });

  it("shows the note on phones, where the side text is hidden", () => {
    expect(phoneRules).toMatch(/\.copy \{ display: none; \}/);
    expect(phoneRules).toMatch(/\.phone-note \{[^}]*display: block/);
    // The app's frame leaves room for it, so the note never covers the app.
    // (03/12/2026: the frame sits in a ".fit" wrapper that is scaled to the window on a laptop; on a phone the wrapper fills the space.)
    const fit = /\.fit \{([^}]*)\}/.exec(phoneRules)?.[1] ?? "";
    const phone = /\.phone \{([^}]*)\}/.exec(phoneRules)?.[1] ?? "";
    expect(fit).not.toMatch(/100dvh|100vh/);
    expect(phone).not.toMatch(/100dvh|100vh/);
    expect(fit).toMatch(/flex: 1 1 auto/);
  });

  it("fits the frame to the window on a laptop, so it never runs off the screen and the page never scrolls", () => {
    expect(html).toMatch(/\.stage \{[^}]*height: 100dvh/);
    expect(html).toMatch(/transform: scale\(var\(--s, 1\)\)/);
    expect(html).toMatch(/window\.innerHeight - 48\) \/ 868/);
  });

  it("keeps the note out of the way on a laptop, where the side text says it", () => {
    expect(html).toMatch(/\.phone-note \{[^}]*display: none/);
  });
});
