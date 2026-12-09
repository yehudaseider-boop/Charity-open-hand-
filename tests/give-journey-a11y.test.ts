// @vitest-environment jsdom
/**
 * Keyboard and screen-reader pass of the give journey (02/12/2026), found with Playwright and axe at 375 and 1440 px:
 * - the total was read as a bare figure ("R260") each time it changed, with no word of what it was: a short spoken
 *   line now says "Total R260", and the long breakdown is no longer read out on every key press;
 * - pressing Give disabled the button, so keyboard focus fell to the top of the page while the gift started, and a
 *   refusal without a field to fix left the donor there: the button now keeps focus and refuses a second press;
 * - the contribution choices showed keyboard focus only as a pale lilac ring (about 1.3:1 on white): they now take
 *   the site's orange focus ring, like every other control;
 * - the contribution group could not shrink below its widest row, so at large text the page scrolled sideways;
 * - "Save these details?" was spoken as "Please confirm" without the question, and "Not yet" dropped focus to the
 *   top of the page;
 * - "No charities match" was a heading given role="status" (not allowed on a heading, axe), added only once the list
 *   was empty, so it was seldom announced: one status line is now always on the page;
 * - "Checking again automatically" was swapped for the "hasn't come through yet" text as a new live area, which
 *   screen readers often miss: the same live area now holds both.
 */
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformConfig } from "@/config/platform";
import { formatRand } from "@/lib/money";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, "utf8");

/** Each press of Give waits for this before the server "answers". */
let hold: Promise<void> = Promise.resolve();
let sends = 0;
// Contributions are off for now (09/12/2026); these tests keep the form's contribution working for when it returns.
const contributions = vi.hoisted(() => ({ open: true }));
vi.mock("@/config/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/platform")>();
  return { ...actual, platformConfig: { ...actual.platformConfig, get contributionsOpen() { return contributions.open; } } };
});
vi.mock("@/app/c/[slug]/donate/actions", () => ({
  submitDonation: async () => {
    sends++;
    await hold;
    return { ok: false, message: "We couldn't start your payment. Nothing was charged." };
  },
}));
vi.mock("@/app/donate/s18a/actions", () => ({ addS18aDetails: async () => ({ ok: false, message: "Not sent in this test." }) }));
vi.mock("@/components/forms/use-form-draft", () => ({ useFormDraft: () => {}, ClearFormDraft: () => null }));
vi.mock("@/components/legal", () => ({ SupportContact: () => null, TermsAndPrivacyLinks: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: React.ReactNode }) => createElement("a", { href: p.href }, p.children) }));

const { DonateFlow } = await import("@/app/c/[slug]/donate/donate-flow");
const { S18aDetailsForm } = await import("@/components/s18a-details-form");
const { KeepChecking } = await import("@/app/donate/return/keep-checking");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  sends = 0;
  hold = Promise.resolve();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const $ = <T extends Element>(sel: string) => host.querySelector<T>(sel)!;
async function type(sel: string, value: string) {
  const input = $<HTMLInputElement>(sel);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function renderGive() {
  await act(async () => {
    root.render(createElement(DonateFlow, { slug: "meals", charityName: "Meals for All", receiptsAvailable: false, minimumLabel: "R30", contributionMinimumLabel: "R10", fromApp: false, initialAmountCents: 25_000 }));
  });
}
const giveButton = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Give"))!;

describe("the give form's total, as a screen reader hears it", () => {
  it("says what the figure is, and changes as the amount changes", async () => {
    await renderGive();
    const spoken = $<HTMLElement>("[data-total-spoken]");
    expect(spoken.getAttribute("role")).toBe("status");
    const def = platformConfig.contributionDefaultCents;
    expect(spoken.textContent).toBe(`Total ${formatRand(25_000 + def)}`);
    await type("#amount", "300");
    expect($<HTMLElement>("[data-total-spoken]")).toBe(spoken); // the same live area, so the change is read
    expect(spoken.textContent).toBe(`Total ${formatRand(30_000 + def)}`);
  });

  it("does not read the whole breakdown out on every key press", async () => {
    await renderGive();
    expect($("dl").closest("[aria-live]")).toBeNull();
  });
});

describe("pressing Give with the keyboard", () => {
  it("keeps focus on the button while the gift starts, and a second press sends nothing", async () => {
    await renderGive();
    for (const [name, value] of [["first_name", "Thandi"], ["last_name", "Mokoena"], ["email", "thandi@example.co.za"]]) await type(`input[name="${name}"]`, value);
    for (const name of ["age_confirmed", "popia_consent"]) await act(async () => $<HTMLInputElement>(`input[name="${name}"]`).click());
    let release!: () => void;
    hold = new Promise((r) => (release = r));
    const button = giveButton();
    button.focus();
    await act(async () => $<HTMLFormElement>("form").requestSubmit(button));
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button);
    await act(async () => $<HTMLFormElement>("form").requestSubmit(button));
    expect(sends).toBe(1);
    await act(async () => release());
    expect(document.activeElement).toBe(button);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Nothing was charged");
  });
});

describe("the contribution choices", () => {
  const flow = read("src/app/c/[slug]/donate/donate-flow.tsx");
  it("show keyboard focus with the site's focus ring (blue since 02/12/2026), not the pale lilac one", () => {
    expect(flow).not.toContain("has-focus-visible:ring-brand-soft");
    expect(flow.match(/has-focus-visible:outline-brand/g)?.length).toBe(2); // the amounts and Other, and No thanks (blue focus ring, 02/12/2026)
  });
  it("can shrink to a narrow screen at large text (a fieldset is as wide as its widest row unless told otherwise)", () => {
    expect(flow).toMatch(/<fieldset className=\{part\("min-w-0 space-y-3"\)\}/);
  });
  it("go to two rows at large text instead of breaking 'a month' mid-word", () => {
    expect(flow).toContain('<div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,4rem),1fr))] gap-2">');
  });
});

describe("the s18A details form's question before saving", () => {
  const GOOD_ID = "8001015009087";
  async function fillAndAsk() {
    await act(async () => root.render(createElement(S18aDetailsForm, { donationId: "d1", token: "t", donorType: "individual", missing: ["id_number", "address"] })));
    await type('input[name="id_number"]', GOOD_ID);
    await type('input[name="address_line1"]', "12 Main Road");
    await type('input[name="city"]', "Johannesburg");
    await type('input[name="postal_code"]', "2192");
    await act(async () => $<HTMLFormElement>("form").requestSubmit());
  }
  it("is read with the question itself, not only 'Please confirm'", async () => {
    await fillAndAsk();
    const dialog = $<HTMLElement>('[role="alertdialog"]');
    const describedBy = dialog.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toContain("can't be changed here afterwards");
  });
  it("'Not yet' puts focus back on the Save button", async () => {
    await fillAndAsk();
    const notYet = [...host.querySelectorAll("button")].find((b) => b.textContent === "Not yet")!;
    await act(async () => notYet.click());
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement?.textContent).toBe("Save my s18A details");
  });
});

describe("'We're confirming your payment'", () => {
  it("keeps one live area from 'Checking again' to 'hasn't come through yet', so the change is announced", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(createElement(KeepChecking, { retryHref: "/c/meals/donate", reference: "ref-1" })));
    const live = $<HTMLElement>("[aria-live]");
    expect(live.textContent).toContain("Checking again automatically");
    for (let i = 0; i < 12; i++) await act(async () => vi.advanceTimersByTime(5_000));
    expect($<HTMLElement>("[aria-live]")).toBe(live);
    expect(live.textContent).toContain("hasn't come through yet");
  });
});

describe("finding a charity: the results line", () => {
  const view = read("src/app/charities/view.tsx");
  it("never puts role=status on a heading", () => {
    expect(view).not.toMatch(/<h[1-6][^>]*role="status"/);
  });
  it("has one status line that is always on the page, for results and for no match", () => {
    expect(view.match(/role="status"/g)?.length).toBe(1);
    expect(view).toMatch(/<p role="status" className=\{empty \? "sr-only"/);
  });
});

describe("keyboard focus ring colour (02/12/2026, Yehuda: choose what looks nice)", () => {
  it("is blue on white pages and white on blue colour blocks; orange stays for the one call to action", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/:focus-visible \{\s*outline: 3px solid var\(--brand\);/);
    expect(css).toMatch(/\.bg-brand :focus-visible \{\s*outline-color: #fff(fff)?;/);
    expect(css).not.toMatch(/:focus-visible \{\s*outline: 3px solid var\(--coral\)/);
  });
});
