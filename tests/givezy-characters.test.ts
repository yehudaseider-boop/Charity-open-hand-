/**
 * Givezy characters (06/12/2026): every character the website and the app can ask for has its picture, so no screen
 * shows a broken image, and the link previews' characters have their PNG copies.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHARACTER_NAMES, characterSrc } from "@/components/character";

describe("Givezy characters", () => {
  it("has a picture in public/characters for every website character", () => {
    for (const name of CHARACTER_NAMES) expect(existsSync(`public${characterSrc(name)}`), name).toBe(true);
    // Givy's round face, on the help button and panel.
    expect(existsSync("public/characters/givy-face.webp")).toBe(true);
  });

  it("has a picture for every character and cause object the app loads", () => {
    const app = readFileSync("apps/mobile/src/components/character.tsx", "utf8");
    const files = [...app.matchAll(/require\("\.\.\/\.\.\/(assets\/[a-z-]+\/[a-z-]+\.webp)"\)/g)].map((m) => m[1]);
    expect(files.length).toBeGreaterThanOrEqual(26);
    for (const f of files) expect(existsSync(`apps/mobile/${f}`), f).toBe(true);
  });

  it("has a PNG copy for every character a link preview uses", () => {
    const share = readFileSync("src/lib/seo/share-image.tsx", "utf8");
    const names = /Extract<CharacterName, ([^>]+)>/.exec(share)?.[1].match(/"[a-z-]+"/g)?.map((n) => n.slice(1, -1)) ?? [];
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(existsSync(`src/lib/seo/characters/${n}.png`), n).toBe(true);
  });

  // The placement map (Yehuda, 06/12/2026): the after-donating card, the home page, the error and not-found pages,
  // Find a charity's empty state and the donor account each show their character. A name the website doesn't know
  // would fail the type check; this catches one being dropped by a later edit.
  it("puts the agreed character on each donor page", () => {
    const uses: [string, string[]][] = [
      ["src/app/page.tsx", ["petal-welcome"]],
      ["src/app/charities/view.tsx", ["petal-search"]],
      ["src/app/donate/return/result.tsx", ["heart-monthly", "heart-gift-confirmed", "petal-loading", "petal-error", "petal-help"]],
      ["src/app/account/page.tsx", ["heart-first-gift", "heart-receipt"]],
      ["src/app/not-found.tsx", ["petal-search"]],
      ["src/app/error.tsx", ["petal-error"]],
      ["src/app/charities/error.tsx", ["petal-error"]],
    ];
    for (const [file, names] of uses) {
      const text = readFileSync(file, "utf8");
      for (const n of names) expect(text.includes(`"${n}"`), `${file}: ${n}`).toBe(true);
    }
  });
});
