/**
 * Petal moments (07/12/2026): petals that act at one moment each on the website (waiting for a payment, and a
 * search on Find a charity that finds nothing). Their pictures are used only by those moments, each moment keeps
 * still for anyone who asks for less motion, and the sizes on file match the pictures.
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PETAL_PICTURES, petalSize, petalSrc } from "@/components/petal-moments/petals";
import { CHECK_TRIES, checkingState, stillChecking } from "@/app/donate/return/checking";

const FOLDER = "src/components/petal-moments/";

/** A WebP picture's width and height, read from its header (lossy, lossless and extended files). */
function webpSize(file: string): [number, number] {
  const b = readFileSync(file);
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === "VP8L") {
    const bits = b.readUInt32LE(21);
    return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
  }
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

describe("petal moments", () => {
  it("knows every picture in public/petals at its real size", () => {
    const files = readdirSync("public/petals").filter((f) => f.endsWith(".webp")).map((f) => f.replace(/\.webp$/, ""));
    expect(files.sort()).toEqual(Object.keys(PETAL_PICTURES).sort());
    for (const [name, size] of Object.entries(PETAL_PICTURES)) expect(webpSize(`public/petals/${name}.webp`), name).toEqual(size);
  });

  it("shows a petal at its size divided by one factor, never stretched on its own", () => {
    expect(petalSize("catch-blue", 6.6)).toEqual({ width: 48, height: 57 });
    expect(petalSize("shrug", 4)).toEqual({ width: 90, height: 79 });
    expect(petalSrc("point")).toBe("/petals/point.webp");
  });

  it("uses the petal pictures only in the petal moments", () => {
    const hits = execSync("git grep -l -E 'petals/|petalSrc' -- src || true", { encoding: "utf8" }).split("\n").filter(Boolean);
    // Files not yet added to git are searched too.
    const untracked = execSync("git ls-files --others --exclude-standard -- src", { encoding: "utf8" }).split("\n").filter(Boolean);
    const all = [...hits, ...untracked.filter((f) => /petals\/|petalSrc/.test(readFileSync(f, "utf8")))];
    expect(all.length).toBeGreaterThan(0);
    // The holding address's list of pictures it serves names the folder, not a picture (08/12/2026).
    for (const f of all.filter((f) => f !== "src/lib/coming-soon.ts")) expect(f.startsWith(FOLDER), f).toBe(true);
  });

  it("keeps every moment still for anyone who asks for less motion", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const still = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    const moving: [string, string[]][] = [
      ["payment-relay.tsx", ["relay-x", "relay-y", "relay-catch-blue", "relay-catch-lilac"]],
      ["nothing-found.tsx", ["nothing-shrug", "nothing-point"]],
      ["hello.tsx", ["petal-still"]],
    ];
    for (const [file, classes] of moving) {
      const text = readFileSync(`${FOLDER}${file}`, "utf8");
      for (const c of classes) {
        expect(text.includes(c), `${file} uses .${c}`).toBe(true);
        expect(new RegExp(`\\.${c}\\b`).test(still), `.${c} is still under reduced motion`).toBe(true);
      }
    }
  });

  it("puts each moment where it belongs, and nowhere near receipts, admin or the dashboard", () => {
    // The logo hello came off on 07/12/2026 (Yehuda didn't like the petals flying in): nothing flies in. On 08/12/2026
    // (design review, option A) the three petals waving came to the home page's close instead, standing still on a
    // shadow after one soft rise; the home page uses no other petal moment.
    const home = readFileSync("src/app/page.tsx", "utf8");
    expect(home).toContain("<HelloPetals");
    expect(home.match(/petal-moments\/[a-z-]+/g)).toEqual(["petal-moments/hello"]);
    expect(readFileSync(`${FOLDER}hello.tsx`, "utf8")).toContain("petal-still");
    // Also on 08/12/2026 (Yehuda): the same hello at the top of the public holding page only (For charities, `soon`),
    // and the holding address serves their picture.
    const forCharities = readFileSync("src/app/for-charities/view.tsx", "utf8");
    expect(forCharities).toMatch(/\{soon \? <HelloPetals [^>]*\/> : null\}/);
    expect(forCharities.match(/<HelloPetals/g)).toHaveLength(1);
    expect(readFileSync("src/lib/coming-soon.ts", "utf8")).toContain('pathname.startsWith("/petals/")');
    expect(existsSync(`${FOLDER}logo-assembly.tsx`)).toBe(false);
    expect(readFileSync("src/app/donate/return/result.tsx", "utf8")).toContain("<PaymentRelay");
    // The search peek came off on 07/12/2026 (design review: product calm, marketing loud).
    expect(readFileSync("src/components/charity-search.tsx", "utf8")).not.toContain("petal-moments");
    expect(readFileSync("src/app/charities/view.tsx", "utf8")).toContain("<NothingFoundPetal />");
    const users = execSync("git grep -l 'petal-moments/' -- src || true", { encoding: "utf8" }).split("\n").filter(Boolean);
    for (const f of users) expect(/receipt|admin|dashboard/.test(f), f).toBe(false);
  });
});

describe("the waiting card's checking", () => {
  it("checks 12 times, then stops", () => {
    expect(CHECK_TRIES).toBe(12);
    expect(stillChecking(0)).toBe(true);
    expect(stillChecking(11)).toBe(true);
    expect(stillChecking(12)).toBe(false);
    expect(checkingState(3)).toBe("yes");
    expect(checkingState(12)).toBe("done");
  });

  it("rests the petals' heart once the page stops checking", () => {
    expect(readFileSync("src/app/donate/return/keep-checking.tsx", "utf8")).toContain("data-checking={checkingState(tries)}");
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/section:has\(\[data-checking="done"\]\) \.relay-moving \.relay-x,\s*section:has\(\[data-checking="done"\]\) \.relay-moving \.relay-y,[^{]*\.relay-catch-lilac \{\s*animation: none;/);
  });
});

describe("the nothing-found petal", () => {
  it("shrugs for about 3 seconds, then turns to point (Yehuda, 07/12/2026)", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.nothing-shrug \{\s*animation: nothing-out 260ms ease-out 3000ms both;/);
    expect(css).toMatch(/\.nothing-point \{\s*animation: nothing-in 260ms ease-out 3000ms both;/);
  });

  it("points only at Ask us to add it, after a typed search", () => {
    const view = readFileSync("src/app/charities/view.tsx", "utf8");
    expect(view).toContain("Boolean(empty && q && requestsOpen && empty.actions.at(-1)?.href === requestHref(q))");
    expect(view).toContain("pointAtRequest && i === empty.actions.length - 1");
    expect(view).toContain('{pointAtRequest ? null : (');
  });
});
