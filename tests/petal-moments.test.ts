/**
 * Petal moments (07/12/2026): three petals that act at one moment each on the website (the home page's first visit,
 * waiting for a payment, a search on Find a charity that finds nothing). Their pictures are used only by those moments, each moment keeps
 * still for anyone who asks for less motion, the sizes on file match the pictures, and the first-visit check is safe.
 */
import { execSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOGO_HELLO_KEY, PETAL_PICTURES, claimFirstVisit, notSeenYet, petalSize, petalSrc } from "@/components/petal-moments/petals";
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

/** A map of storage, for the first-visit check. */
function memory(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

describe("petal moments", () => {
  it("knows every picture in public/petals at its real size", () => {
    const files = readdirSync("public/petals").filter((f) => f.endsWith(".webp")).map((f) => f.replace(/\.webp$/, ""));
    expect(files.sort()).toEqual(Object.keys(PETAL_PICTURES).sort());
    for (const [name, size] of Object.entries(PETAL_PICTURES)) expect(webpSize(`public/petals/${name}.webp`), name).toEqual(size);
  });

  it("shows a petal at its size divided by one factor, never stretched on its own", () => {
    expect(petalSize("fly-blue")).toEqual({ width: 142, height: 118 });
    expect(petalSize("shrug", 4)).toEqual({ width: 90, height: 79 });
    expect(petalSrc("point")).toBe("/petals/point.webp");
  });

  it("uses the petal pictures only in the petal moments", () => {
    const hits = execSync("git grep -l -E 'petals/|petalSrc' -- src || true", { encoding: "utf8" }).split("\n").filter(Boolean);
    // Files not yet added to git are searched too.
    const untracked = execSync("git ls-files --others --exclude-standard -- src", { encoding: "utf8" }).split("\n").filter(Boolean);
    const all = [...hits, ...untracked.filter((f) => /petals\/|petalSrc/.test(readFileSync(f, "utf8")))];
    expect(all.length).toBeGreaterThan(0);
    for (const f of all) expect(f.startsWith(FOLDER), f).toBe(true);
  });

  it("keeps every moment still for anyone who asks for less motion", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const still = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    // The logo assembly checks before it starts, and its layer is hidden besides.
    expect(readFileSync(`${FOLDER}logo-assembly.tsx`, "utf8")).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    const moving: [string, string[]][] = [
      ["logo-assembly.tsx", ["petal-assemble"]],
      ["payment-relay.tsx", ["relay-x", "relay-y", "relay-catch-blue", "relay-catch-lilac"]],
      ["nothing-found.tsx", ["nothing-shrug", "nothing-point"]],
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
    expect(readFileSync("src/app/page.tsx", "utf8")).toContain("<LogoAssembly />");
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
  it("points only at Ask us to add it, after a typed search", () => {
    const view = readFileSync("src/app/charities/view.tsx", "utf8");
    expect(view).toContain("Boolean(empty && q && requestsOpen && empty.actions.at(-1)?.href === requestHref(q))");
    expect(view).toContain("pointAtRequest && i === empty.actions.length - 1");
    expect(view).toContain('{pointAtRequest ? null : (');
  });
});

describe("notSeenYet", () => {
  it("is true only for a browser that hasn't seen it and can be read, and remembers nothing", () => {
    const s = memory();
    expect(notSeenYet(() => s)).toBe(true);
    expect(s.data.size).toBe(0);
    expect(notSeenYet(() => memory({ [LOGO_HELLO_KEY]: "1" }))).toBe(false);
    expect(notSeenYet(() => null)).toBe(false);
    expect(notSeenYet(() => { throw new Error("blocked"); })).toBe(false);
  });

  it("is remembered only after the pictures have loaded", () => {
    const text = readFileSync(`${FOLDER}logo-assembly.tsx`, "utf8");
    expect(text.indexOf("claimFirstVisit(() =>")).toBeGreaterThan(text.indexOf("img.decode()"));
    expect(text.indexOf("notSeenYet(() =>")).toBeLessThan(text.indexOf("img.decode()"));
  });
});

describe("claimFirstVisit", () => {
  it("says yes once, then remembers", () => {
    const s = memory();
    expect(claimFirstVisit(() => s)).toBe(true);
    expect(s.data.get(LOGO_HELLO_KEY)).toBe("1");
    expect(claimFirstVisit(() => s)).toBe(false);
  });

  it("says no to a browser that has been before", () => {
    expect(claimFirstVisit(() => memory({ [LOGO_HELLO_KEY]: "1" }))).toBe(false);
  });

  it("says no when storage can't be reached, read or written", () => {
    expect(claimFirstVisit(() => null)).toBe(false);
    expect(claimFirstVisit(() => { throw new Error("blocked"); })).toBe(false);
    expect(claimFirstVisit(() => ({ getItem: () => null, setItem: () => { throw new Error("full"); } }))).toBe(false);
    // Writes that don't stick (some private windows): not shown, rather than shown on every visit.
    expect(claimFirstVisit(() => ({ getItem: () => null, setItem: () => {} }))).toBe(false);
  });
});
