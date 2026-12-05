/**
 * The small items left from the code review of fa4fcb71..aaac285a (fixed 05/12/2026), website side. Each check here
 * fails on the code as it was before the fix.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { asSentence } from "@/lib/text";
import { hasOutsideWebAddress } from "@/lib/charity/thank-you-note";
import { looksLikeNpoNumber, looksLikePboNumber } from "@/lib/charity/validation";
import { DOCUMENT_MIME, IMAGE_MIME, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "@/lib/charity/upload-limits";
import * as validation from "@/lib/charity/validation";
import { SENT_PROOF_MINUTES, SIGN_IN_CODE_MINUTES } from "@/lib/sign-in";
import { quoteFromTyped } from "@/lib/donations/quote";

const src = (path: string) => readFileSync(path, "utf8");
/** The modules a file imports (static `from "..."` only). */
const importsOf = (path: string) => [...src(path).matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);

describe("form messages as sentences", () => {
  it("a message ending in a colon, semicolon or comma ends in one full stop, never two marks", () => {
    expect(asSentence("Check these:")).toBe("Check these.");
    expect(asSentence("Check these: ")).toBe("Check these.");
    expect(asSentence("Check these ;")).toBe("Check these.");
    expect(asSentence("Check these,")).toBe("Check these.");
    expect(asSentence("Enter an amount")).toBe("Enter an amount.");
    expect(asSentence("Enter an amount.")).toBe("Enter an amount.");
    expect(asSentence("Is that right?")).toBe("Is that right?");
    expect(asSentence("Wait…")).toBe("Wait…");
    expect(asSentence("")).toBe("");
  });
});

describe("the upload limits", () => {
  it("live in a module with no dependencies, which the browser's file picker uses (no zod in the give page)", () => {
    expect(importsOf("src/lib/charity/upload-limits.ts")).toEqual([]);
    expect(importsOf("src/components/forms/fields.tsx")).not.toContain("@/lib/charity/validation");
    expect(importsOf("src/components/forms/fields.tsx")).toContain("@/lib/charity/upload-limits");
    expect(importsOf("src/lib/charity/gift-proof.ts")).not.toContain("@/lib/charity/validation");
  });

  it("are the same numbers the server checks", () => {
    expect(MAX_UPLOAD_MB).toBe(4);
    expect(MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
    expect(validation.MAX_UPLOAD_BYTES).toBe(MAX_UPLOAD_BYTES);
    expect(validation.DOCUMENT_MIME).toBe(DOCUMENT_MIME);
    expect(validation.IMAGE_MIME).toBe(IMAGE_MIME);
  });
});

describe("the landing page's phone picture", () => {
  it("is served as it is, like the other landing screens, not through the paid image service", () => {
    const phone = src("src/components/landing/pictures.tsx").split("export function PhonePicture")[1].split("export function")[0];
    expect(phone).toMatch(/<Image[\s\S]*?\bunoptimized\b[\s\S]*?\/>/);
  });
});

describe("the typed sign-in address", () => {
  it("is kept only as long as the emailed code works (10 minutes), not an hour", () => {
    expect(SIGN_IN_CODE_MINUTES).toBe(10);
    expect(SENT_PROOF_MINUTES).toBe(SIGN_IN_CODE_MINUTES);
    // The same as Supabase's own setting for the local database.
    expect(src("supabase/config.toml")).toMatch(new RegExp(`otp_expiry = ${SIGN_IN_CODE_MINUTES * 60}\\b`));
  });
});

describe("Page not found", () => {
  it("reads no request headers, so a 404 stays a static page; the address-dependent words are chosen in the browser", () => {
    const page = src("src/app/not-found.tsx");
    expect(page).not.toMatch(/next\/headers|headers\(\)|cookies\(\)/);
    expect(page).toContain("<NotFoundWords />");
    expect(src("src/components/not-found-words.tsx")).toMatch(/^"use client";/);
  });
});

describe("tax years in the sample pictures", () => {
  it("are worked out from today with the rules in platform.ts, never written in", () => {
    for (const f of ["src/components/landing/pictures.tsx", "src/components/landing/gift-story.tsx"]) {
      const code = src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/\b20\d\d\/\d\d\b/);
      expect(code, f).not.toMatch(/\d\d\/0[23]\/20\d\d/);
    }
  });
});

describe("the card charge rates on the give form", () => {
  const rates = { percentPpm: 29_000, fixedCents: 100, vatOnTopPpm: 0 };

  it("come from the server: the browser's sum uses the rates it is given, and none when given none", () => {
    const withRates = quoteFromTyped("250", "none", "", true, rates);
    const without = quoteFromTyped("250", "none", "", true, null);
    expect(withRates.ok && withRates.quote.cardChargeCents).toBeGreaterThan(0);
    expect(without.ok && without.quote.cardChargeCents).toBe(0);
  });

  it("the give form never asks which payment provider is active (a server setting the browser can't read)", () => {
    const flow = src("src/app/c/[slug]/donate/donate-flow.tsx");
    expect(flow).not.toMatch(/activeGatewayName|cardChargeRates\(|PAYMENT_GATEWAY/);
    expect(flow).toMatch(/quoteFromTyped\([^)]*cardRates\)/);
    expect(src("src/app/c/[slug]/donate/give-page.tsx")).toContain("cardRates={cardChargeRates()}");
  });
});

describe("Givezy's own links in a charity's words", () => {
  const own = ["givezy.co.za"];
  it("a path with // in it is an outside address", () => {
    expect(hasOutsideWebAddress("Read more at givezy.co.za//evil.com", own)).toBe(true);
    expect(hasOutsideWebAddress("Read more at https://givezy.co.za//evil.com today", own)).toBe(true);
    expect(hasOutsideWebAddress("See givezy.co.za/c//evil.com", own)).toBe(true);
  });

  it("our own pages still pass", () => {
    expect(hasOutsideWebAddress("Give at givezy.co.za/c/our-kitchen.", own)).toBe(false);
    expect(hasOutsideWebAddress("Give at https://www.givezy.co.za/c/our-kitchen/", own)).toBe(false);
    expect(hasOutsideWebAddress("See givezy.co.za", own)).toBe(false);
  });
});

describe("NPO and PBO numbers", () => {
  it("take the long dashes a number copied from a PDF or Word document carries", () => {
    expect(looksLikeNpoNumber("123–456 NPO")).toBe(true);
    expect(looksLikeNpoNumber("123—456")).toBe(true);
    expect(looksLikePboNumber("930 012 345")).toBe(true);
    expect(looksLikeNpoNumber("hello")).toBe(false);
    expect(looksLikeNpoNumber("NPO")).toBe(false);
  });
});

describe("pages search engines must not list", () => {
  it("the holding-frame copies of the policies and the deletion page say noindex", () => {
    for (const p of ["privacy", "terms", "delete-account"]) {
      expect(src(`src/app/holding/${p}/page.tsx`), p).toMatch(/robots:\s*\{\s*index:\s*false/);
    }
  });

  it("the charity page preview does too", () => {
    expect(src("src/app/preview/charity/[slug]/page.tsx")).toMatch(/robots:\s*\{\s*index:\s*false/);
  });
});
