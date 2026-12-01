/** Fixes from the new-charity walkthrough (01/12/2026). */
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAGES_AFTER_APPROVAL, menuWaitsForApproval } from "@/lib/charity/permissions";
import { lowerFirst, describeDone } from "@/lib/charity/done";
import { DONOR_JOURNEY_PAGES } from "@/lib/charity/donor-journey-tabs";

describe("a charity's menu before approval", () => {
  it("waits for approval in every status but approved and suspended", () => {
    for (const s of ["draft", "pending_review", "rejected"]) expect([s, menuWaitsForApproval(s)]).toEqual([s, true]);
    for (const s of ["approved", "suspended"]) expect([s, menuWaitsForApproval(s)]).toEqual([s, false]);
  });

  it("keeps Overview, Application, Public profile and Photos and updates, and names only real pages", () => {
    for (const keep of ["/application", "/profile", "/updates"]) expect(PAGES_AFTER_APPROVAL).not.toContain(keep);
    for (const p of PAGES_AFTER_APPROVAL) expect([p, existsSync(`src/app/charity-admin/[id]${p}/page.tsx`)]).toEqual([p, true]);
    // Every donor-journey page is held back, so the area's menu item goes too.
    for (const p of DONOR_JOURNEY_PAGES) expect(PAGES_AFTER_APPROVAL).toContain(p.href);
  });
});

describe("document names in messages", () => {
  it("keeps capitals that belong to the name", () => {
    expect(lowerFirst("NPO registration certificate")).toBe("NPO registration certificate");
    expect(lowerFirst("PBO approval letter (SARS)")).toBe("PBO approval letter (SARS)");
    expect(lowerFirst("s18A approval (SARS)")).toBe("s18A approval (SARS)");
    expect(lowerFirst("Bank confirmation letter")).toBe("bank confirmation letter");
    const ctx = { base: "/charity-admin/c1", approved: false, slug: "x" } as unknown as Parameters<typeof describeDone>[2];
    expect(describeDone("document_uploaded", { fileName: "npo.pdf", label: "NPO registration certificate" }, ctx).what).toBe('"npo.pdf" is uploaded as your NPO registration certificate.');
  });
});
