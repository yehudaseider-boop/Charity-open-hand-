/**
 * Givezy characters (06/12/2026): every character the website and the app can ask for has its picture, so no screen
 * shows a broken image, and the link previews' characters have their PNG copies.
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHARACTER_NAMES, characterSrc } from "@/components/character";

describe("Givezy characters", () => {
  it("has a picture in public/characters for every website character", () => {
    for (const name of CHARACTER_NAMES) expect(existsSync(`public${characterSrc(name)}`), name).toBe(true);
  });

  it("has a picture for every character and cause object the app loads", () => {
    const app = readFileSync("apps/mobile/src/components/character.tsx", "utf8");
    const files = [...app.matchAll(/require\("\.\.\/\.\.\/(assets\/[a-z-]+\/[a-z-]+\.webp)"\)/g)].map((m) => m[1]);
    expect(files.length).toBeGreaterThanOrEqual(18); // 6 hearts and 12 cause objects (the petals came off the app on 06/12/2026)
    for (const f of files) expect(existsSync(`apps/mobile/${f}`), f).toBe(true);
  });

  it("has a PNG copy for every character a link preview uses", () => {
    const share = readFileSync("src/lib/seo/share-image.tsx", "utf8");
    const names = /Extract<CharacterName, ([^>]+)>/.exec(share)?.[1].match(/"[a-z-]+"/g)?.map((n) => n.slice(1, -1)) ?? [];
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(existsSync(`src/lib/seo/characters/${n}.png`), n).toBe(true);
  });

  // The placement map (Yehuda, 06/12/2026): the after-donating card and the donor account keep their hearts. The petals,
  // Givy included, came off the website the same night (Yehuda: "100% out of place").
  it("puts the agreed heart on each donor page", () => {
    const uses: [string, string[]][] = [
      ["src/app/donate/return/result.tsx", ["heart-monthly", "heart-gift-confirmed"]],
      ["src/app/account/page.tsx", ["heart-first-gift", "heart-receipt"]],
    ];
    for (const [file, names] of uses) {
      const text = readFileSync(file, "utf8");
      for (const n of names) expect(text.includes(`"${n}"`), `${file}: ${n}`).toBe(true);
    }
  });

  it("shows no petal on the website", () => {
    const hits = execSync("git grep -l -E '\"petal-[a-z-]+\"|givy-face|petal-givy' -- src || true", { encoding: "utf8" })
      .split("\n")
      .filter((f) => f && f !== "src/components/character.tsx");
    expect(hits).toEqual([]);
  });

  // Givy came back on 07/12/2026 as the orange petal in a top hat, glasses and a cane (Yehuda: "a"), only in the
  // dashboard's help button and panel.
  it("shows Givy only in the help assistant, from pictures that exist", () => {
    for (const pose of ["face", "wave", "thinking"]) expect(existsSync(`public/givy/${pose}.webp`), pose).toBe(true);
    const users = execSync("git grep -l 'givy/' -- src apps/mobile/src || true", { encoding: "utf8" }).split("\n").filter(Boolean);
    expect(users).toEqual(["src/components/help-assistant.tsx"]);
    expect(readFileSync("src/components/help-assistant.tsx", "utf8")).not.toContain("/brand/splash.png");
  });
});
