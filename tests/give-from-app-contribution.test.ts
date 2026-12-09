// @vitest-environment jsdom
/**
 * No contribution to Givezy for someone the phone app sent to the website's give page (Yehuda, 04/12/2026: "Do it").
 * The app may link out to a donation to a charity (Apple's guideline 3.2.2(iv)), but a payment to Givezy itself,
 * started from the app, could read to Apple as a purchase outside its own payments. The page doesn't offer one to
 * app visitors (once-off or monthly), and the server refuses one sent anyway.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkShownTotal } from "@/lib/donations/quote";
import { contributionAllowed, offersContribution } from "@/lib/donations/contribution";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

type Sent = { giftCents: number; contributionCents: number; cover: boolean; shownTotalCents: number; fromApp: boolean };
const sent: Sent[] = [];
// Contributions are off for now (09/12/2026); these tests keep the form's contribution working for when it returns.
const contributions = vi.hoisted(() => ({ open: true }));
vi.mock("@/config/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/platform")>();
  return { ...actual, platformConfig: { ...actual.platformConfig, get contributionsOpen() { return contributions.open; } } };
});
vi.mock("@/app/c/[slug]/donate/actions", () => ({
  submitDonation: async (_slug: string, giftCents: number, contributionCents: number, cover: boolean, shownTotalCents: number, fromApp: boolean) => {
    sent.push({ giftCents, contributionCents, cover, shownTotalCents, fromApp });
    const r = checkShownTotal(giftCents, contributionCents, cover, shownTotalCents, null);
    return r.ok ? { ok: false, message: "Accepted by the server." } : r;
  },
}));
vi.mock("@/components/forms/use-form-draft", () => ({ useFormDraft: () => {}, ClearFormDraft: () => null }));
vi.mock("@/components/legal", () => ({ SupportContact: () => null, TermsAndPrivacyLinks: () => null }));

const { DonateFlow } = await import("@/app/c/[slug]/donate/donate-flow");

let root: Root;
let host: HTMLDivElement;
async function render(fromApp: boolean) {
  await act(async () => {
    root.render(createElement(DonateFlow, { slug: "meals", charityName: "Meals for All", receiptsAvailable: false, minimumLabel: "R30", contributionMinimumLabel: "R10", fromApp, initialAmountCents: 25_000 }));
  });
}
beforeEach(() => {
  sent.length = 0;
  contributions.open = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const $ = <T extends Element>(sel: string) => host.querySelector<T>(sel)!;
async function type(sel: string, value: string) {
  const input = $<HTMLInputElement>(sel);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function tick(name: string) {
  await act(async () => $<HTMLInputElement>(`input[name="${name}"]`).click());
}
const giveButton = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Give"))!;
async function give() {
  for (const [name, value] of [["first_name", "Thandi"], ["last_name", "Mokoena"], ["email", "thandi@example.co.za"]]) await type(`input[name="${name}"]`, value);
  for (const name of ["age_confirmed", "popia_consent"]) if (!$<HTMLInputElement>(`input[name="${name}"]`).checked) await tick(name);
  await act(async () => $<HTMLFormElement>("form").requestSubmit());
}

describe("the give page for someone the app sent", () => {
  it("doesn't offer a contribution, and the total is the gift alone", async () => {
    await render(true);
    expect(host.querySelector('input[name="contribution_choice"]')).toBeNull();
    expect(host.textContent).not.toContain("Contribution to Givezy");
    expect(host.textContent).not.toContain("No contribution this time");
    expect(giveButton().textContent).toBe("Give R250");
    await give();
    expect(sent.at(-1)).toEqual({ giftCents: 25_000, contributionCents: 0, cover: false, shownTotalCents: 25_000, fromApp: true });
  });

  it("monthly too: no contribution line and nothing extra each month", async () => {
    await render(true);
    await tick("monthly");
    expect(host.textContent).not.toContain("Contribution to Givezy");
    expect(host.textContent).toContain("collect R250 from my card every month");
    await tick("monthly_authorised");
    await give();
    expect(sent.at(-1)).toMatchObject({ contributionCents: 0, shownTotalCents: 25_000, fromApp: true });
  });

  it("still offers it to everyone else", async () => {
    await render(false);
    expect(host.querySelector('input[name="contribution_choice"]')).not.toBeNull();
    expect(host.textContent).toContain("Contribution to Givezy");
  });
});

describe("while contributions are off (Yehuda, 09/12/2026: \"We not taking contributions anymore\")", () => {
  it("no one is offered a contribution, and the total is the gift alone", async () => {
    contributions.open = false;
    await render(false);
    expect(host.querySelector('input[name="contribution_choice"]')).toBeNull();
    expect(host.textContent).not.toContain("Contribution to Givezy");
    expect(host.textContent).not.toContain("No contribution this time");
    expect(giveButton().textContent).toBe("Give R250");
    await give();
    expect(sent.at(-1)).toEqual({ giftCents: 25_000, contributionCents: 0, cover: false, shownTotalCents: 25_000, fromApp: false });
  });

  it("monthly too: nothing extra each month", async () => {
    contributions.open = false;
    await render(false);
    await tick("monthly");
    expect(host.textContent).not.toContain("Contribution to Givezy");
    expect(host.textContent).toContain("collect R250 from my card every month");
  });

  it("the rule: offered only when open and not from the app", () => {
    expect(offersContribution(false, true)).toBe(true);
    expect(offersContribution(true, true)).toBe(false);
    expect(offersContribution(false, false)).toBe(false);
    expect(offersContribution(true, false)).toBe(false);
  });

  it("the website's setting is off, and the give action and startDonation refuse one before anything is started", async () => {
    const actual = await vi.importActual<typeof import("@/config/platform")>("@/config/platform");
    expect(actual.platformConfig.contributionsOpen).toBe(false);
    const { readFileSync } = await import("node:fs");
    const action = readFileSync("src/app/c/[slug]/donate/actions.ts", "utf8");
    const a = action.indexOf("contributionCents > 0 && !platformConfig.contributionsOpen");
    expect(a).toBeGreaterThan(-1);
    expect(a).toBeLessThan(action.indexOf("await startDonation("));
    const checkout = readFileSync("src/lib/donations/checkout.ts", "utf8");
    const c = checkout.indexOf("args.contributionCents > 0 && !platformConfig.contributionsOpen");
    expect(c).toBeGreaterThan(-1);
    expect(c).toBeLessThan(checkout.indexOf(".from(\"donations\").insert("));
  });
});

describe("the server's rule", () => {
  it("refuses a contribution on a gift the app started, and allows R0", () => {
    expect(contributionAllowed(true, 1_000)).toBe(false);
    expect(contributionAllowed(true, 0)).toBe(true);
    expect(contributionAllowed(false, 1_000)).toBe(true);
  });

  it("the give action checks it before anything is started", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/c/[slug]/donate/actions.ts", "utf8");
    const check = src.indexOf("contributionAllowed(fromApp, contributionCents)");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(src.indexOf("await startDonation("));
  });
});
