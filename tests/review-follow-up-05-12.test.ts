// @vitest-environment jsdom
/**
 * The reviewer's follow-ups on the small fixes of 05/12/2026 (website side). Each check here fails on the code as it
 * was before the follow-up.
 */
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { taxYearFor, taxYearName } from "@/lib/dates";

vi.mock("server-only", () => ({}));
const viewerCan = vi.fn();
const countWaitingForProof = vi.fn();
vi.mock("@/lib/charity/team", () => ({ viewerCan: (...a: unknown[]) => viewerCan(...a) }));
vi.mock("@/lib/charity/gift-proof-store", () => ({ countWaitingForProof: (...a: unknown[]) => countWaitingForProof(...a), proofsSwitchedOn: async () => true }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("gifts waiting for proof, on the charity's pages", () => {
  it("a role that may not record gifts never has the count run for it", async () => {
    const { ProofWaitingNotice } = await import("@/app/charity-admin/[id]/donations/proof-notice");
    viewerCan.mockResolvedValue(false);
    countWaitingForProof.mockResolvedValue(3);
    expect(await ProofWaitingNotice({ charityId: "c1" })).toBeNull();
    expect(countWaitingForProof).not.toHaveBeenCalled();
    viewerCan.mockResolvedValue(true);
    expect(await ProofWaitingNotice({ charityId: "c1" })).not.toBeNull();
    expect(countWaitingForProof).toHaveBeenCalledWith("c1");
  });
});

describe("the For donors sample of receipts ready to approve", () => {
  it("names the last closed tax year (receipts are issued after a year ends), not the current one", async () => {
    const { ThisTaxYear } = await import("@/components/landing/this-tax-year");
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(createElement(ThisTaxYear, { built: taxYearFor(new Date()) - 1, ago: 1 })));
    expect(host.textContent).toBe(taxYearName(taxYearFor(new Date()) - 1));
    await act(async () => root.render(createElement(ThisTaxYear, {})));
    expect(host.textContent).toBe(taxYearName(taxYearFor(new Date())));
    root.unmount();
    expect(readFileSync("src/components/landing/pictures.tsx", "utf8")).toMatch(/s18A receipts for <ThisTaxYear[^>]*ago=\{1\}/);
  });
});

describe("the donation sum the browser runs", () => {
  it("pulls in no gateway code: the card charge rates are always passed in", () => {
    const imports = [...readFileSync("src/lib/donations/quote.ts", "utf8").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    for (const i of imports) expect(i).not.toMatch(/card-charge|gateway/);
  });
});
