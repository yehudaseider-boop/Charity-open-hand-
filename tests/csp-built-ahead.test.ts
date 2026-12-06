/**
 * The pages built ahead of time (BUILT_AHEAD in src/lib/csp.ts) match what the build really built ahead (06/12/2026).
 * A page built ahead of time that is missing from the list would get a nonce its cached copy doesn't carry. Needs a
 * build: the End-to-end checks build the website first and set CSP_BUILD_CHECK=yes, so there a missing build fails.
 * Elsewhere (the push checks, which don't build) it is skipped when there is no build, and checks the local one if
 * there is (run npm run build after adding or changing a static page).
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILT_AHEAD, cspPolicyFor } from "@/lib/csp";

const MANIFEST = ".next/prerender-manifest.json";
const required = process.env.CSP_BUILD_CHECK === "yes";

describe("pages built ahead of time", () => {
  it("there is a build to check, when the check is required", () => {
    if (required) expect(existsSync(MANIFEST), `${MANIFEST} is missing: build the website before this check`).toBe(true);
  });

  it.skipIf(!required && !existsSync(MANIFEST))("the list in src/lib/csp.ts matches the build's", () => {
    const routes = Object.keys((JSON.parse(readFileSync(MANIFEST, "utf8")) as { routes: Record<string, unknown> }).routes)
      .filter((r) => !r.startsWith("/_") && cspPolicyFor(r) !== "nonce")
      .filter((r) => !/\.[a-z0-9]+$|opengraph-image|twitter-image/.test(r));
    expect([...routes].sort()).toEqual([...BUILT_AHEAD].sort());
  });
});
