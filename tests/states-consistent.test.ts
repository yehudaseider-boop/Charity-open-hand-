// @vitest-environment jsdom
/**
 * One product, not a pile of screens (states sweep, 02/12/2026): every loading, empty, error and offline state on the
 * website says the same thing the same way. One retry wording ("Try again", and "Refresh the page" when that is the
 * advice), one "nothing was changed", one offline wording, the same home link, a person to reach on every error a
 * donor or charity can hit, and a loading state on every page people wait on.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/components/legal", () => ({ SupportContact: () => createElement("span", { "data-support": "" }, "support") }));
// Page not found reads the address asked for (review 04/12/2026: access words only where access applies).
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-givezy-path": "/c/no-such-charity" }) }));

const root = path.resolve(import.meta.dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

/** The file without its comments, so only what a person can see (and code) is checked. */
function withoutComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/(^|[\s;])\/\/.*$/gm, "$1");
}

const website = ["src/app", "src/components", "src/lib"].flatMap((d) => files(path.join(root, d)));
const sources = website.map((f) => ({ file: path.relative(root, f), text: withoutComments(readFileSync(f, "utf8")) }));

function offenders(pattern: RegExp): string[] {
  return sources.filter((s) => pattern.test(s.text)).map((s) => s.file);
}

describe("one wording per meaning", () => {
  it("never says Retry or Reload: the button says Try again, the advice says Refresh the page", () => {
    expect(offenders(/\bRetry\b(?!-After)/)).toEqual([]);
    expect(offenders(/(?<!\.)\b[Rr]eload\b/)).toEqual([]);
    expect(offenders(/Refresh to try again/)).toEqual([]);
  });

  it('says "Nothing was changed", never "Nothing has changed"', () => {
    expect(offenders(/[Nn]othing has changed/)).toEqual([]);
  });

  it('says "You\'re offline", never "No connection"', () => {
    expect(offenders(/No connection\./)).toEqual([]);
  });

  it('the way home is "Go to the home page" everywhere', () => {
    expect(offenders(/>\s*Givezy home\s*</)).toEqual([]);
  });

  it("a person to reach is always the shared contact line, never a hand-written one", () => {
    expect(offenders(/a person will help/).filter((f) => !f.startsWith("src/lib/"))).toEqual([]);
    // Pages only: emails are plain HTML and write the address themselves.
    expect(offenders(/mailto:\$\{legalConfig\.supportEmail\}/).filter((f) => f.startsWith("src/app/") || (f.startsWith("src/components/") && f !== "src/components/legal.tsx"))).toEqual([]);
  });
});

describe("the error cards", () => {
  it("the page-not-found card is the same card as the error pages, with a person to reach", async () => {
    const { default: SiteError } = await import("@/app/error");
    const { default: NotFound } = await import("@/app/not-found");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const host = document.createElement("div");
    const r = createRoot(host);
    await act(async () => r.render(createElement(SiteError, { error: new Error("boom"), retry: () => {} })));
    const errorCard = host.querySelector("h1")?.parentElement?.className;
    await act(async () => r.unmount());
    const html = renderToStaticMarkup(await NotFound());
    const nf = document.createElement("div");
    nf.innerHTML = html;
    expect(nf.querySelector("h1")?.parentElement?.className).toBe(errorCard);
    expect(nf.querySelector("[data-support]")).not.toBeNull();
    expect([...nf.querySelectorAll("a")].map((a) => a.textContent)).toContain("Go to the home page");
  });

  it("the last-resort page uses the same card and contact line", () => {
    const src = readFileSync(path.join(root, "src/app/global-error.tsx"), "utf8");
    expect(src).toContain("<ErrorPanel");
  });

  it("a dashboard page that couldn't load says nothing was changed, offers Try again and a person to reach", async () => {
    const { LoadError } = await import("@/components/dash");
    const html = renderToStaticMarkup(createElement(LoadError, { title: "We couldn't load this list", retryHref: "/x", back: { href: "/y", label: "Back" } }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Nothing was changed.");
    expect(html).toMatch(/href="\/x"[^>]*>Try again</);
    expect(html).toContain("data-support");
    for (const f of ["src/app/charity-admin/[id]/error.tsx", "src/app/charity-admin/[id]/keeping/page.tsx", "src/app/charity-admin/[id]/monthly/stopped/page.tsx", "src/app/charity-admin/[id]/journey/winback/page.tsx"]) {
      expect(readFileSync(path.join(root, f), "utf8"), f).toContain("<LoadError");
    }
  });

  it("the stop-emails pages give a person to reach when something fails on our side", () => {
    for (const f of ["src/app/thanks/stop/page.tsx", "src/app/news/stop/page.tsx"]) {
      expect(readFileSync(path.join(root, f), "utf8"), f).toContain("<SupportContact />");
    }
  });
});

describe("loading states", () => {
  it("every page people wait on has one", () => {
    for (const dir of ["account", "admin", "charity-admin", "charity-admin/[id]", "charities", "browse-charities", "c/[slug]", "donate/return"]) {
      expect(existsSync(path.join(root, "src/app", dir, "loading.tsx")), dir).toBe(true);
    }
  });

  it("coming back from paying says the payment is being checked, and not to pay again", () => {
    const src = readFileSync(path.join(root, "src/app/donate/return/loading.tsx"), "utf8");
    expect(src).toContain("Please don&apos;t pay again.");
    expect(src).toContain('role="status"');
  });
});
