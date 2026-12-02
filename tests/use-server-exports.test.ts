/**
 * A "use server" file may only export async functions (02/12/2026: an exported message constant in app/mfa/actions.ts
 * broke every page in a production build; the type check and the other tests didn't notice). Checks every such file.
 */
import { readFileSync } from "node:fs";
import { globSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = globSync("src/**/*.{ts,tsx}").filter((f) => /^\s*["']use server["'];?/.test(readFileSync(f, "utf8")));

describe('"use server" files export only async functions', () => {
  it("finds the server action files", () => {
    expect(files.length).toBeGreaterThan(5);
  });
  for (const f of files) {
    it(f, () => {
      const src = readFileSync(f, "utf8");
      const bad = src
        .split("\n")
        .filter((l) => /^export\s+(const|let|var|class|enum|default\s+(?!async))/.test(l) || /^export\s+function\s/.test(l) || /^export\s*\{/.test(l));
      expect(bad).toEqual([]);
    });
  }
});
