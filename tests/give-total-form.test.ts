// @vitest-environment jsdom
/**
 * The give form's total and the server's check at Give (04/11/2026): the form sends the figures on screen, the
 * server works the total out again (checkShownTotal, the same check startDonation runs) and refuses a total the
 * donor did not see. Driven through the real form, as a donor would: type an amount, choose a contribution (a
 * button, Other or No thanks), press Give.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkShownTotal } from "@/lib/donations/quote";
import { platformConfig } from "@/config/platform";
import { formatRand } from "@/lib/money";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom draws nothing, so it has no scrolling: the form's "take me to the first problem" scroll does nothing here.
Element.prototype.scrollIntoView ??= () => {};

type Sent = { giftCents: number; contributionCents: number; cover: boolean; shownTotalCents: number };
const sent: Sent[] = [];
/** What the server does with what it is sent: by default exactly what startDonation does. */
let server: (s: Sent) => { ok: boolean; message?: string; quote?: unknown };

// Contributions are off for now (09/12/2026); these tests keep the form's contribution working for when it returns.
const contributions = vi.hoisted(() => ({ open: true }));
vi.mock("@/config/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/platform")>();
  return { ...actual, platformConfig: { ...actual.platformConfig, get contributionsOpen() { return contributions.open; } } };
});
vi.mock("@/app/c/[slug]/donate/actions", () => ({
  submitDonation: async (_slug: string, giftCents: number, contributionCents: number, cover: boolean, shownTotalCents: number) => {
    const s = { giftCents, contributionCents, cover, shownTotalCents };
    sent.push(s);
    const r = server(s);
    // Accepted: the real action would go on to the payment page; here the form stays, saying so.
    return r.ok ? { ok: false, message: "Accepted by the server." } : r;
  },
}));
vi.mock("@/components/forms/use-form-draft", () => ({ useFormDraft: () => {}, ClearFormDraft: () => null }));
vi.mock("@/components/legal", () => ({ SupportContact: () => null, TermsAndPrivacyLinks: () => null }));

const { DonateFlow } = await import("@/app/c/[slug]/donate/donate-flow");

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  sent.length = 0;
  server = (s) => checkShownTotal(s.giftCents, s.contributionCents, s.cover, s.shownTotalCents, null);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      createElement(DonateFlow, { slug: "meals", charityName: "Meals for All", receiptsAvailable: false, minimumLabel: "R30", contributionMinimumLabel: "R10", fromApp: false, initialAmountCents: 25_000 }),
    );
  });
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
/** The donor's details and ticks, so the form's own check before sending (25/11/2026) lets Give through. */
async function fillDetails() {
  for (const [name, value] of [["first_name", "Thandi"], ["last_name", "Mokoena"], ["email", "thandi@example.co.za"]]) {
    if (!$<HTMLInputElement>(`input[name="${name}"]`).value) await type(`input[name="${name}"]`, value);
  }
  for (const name of ["age_confirmed", "popia_consent"]) {
    if (!$<HTMLInputElement>(`input[name="${name}"]`).checked) await tick(name);
  }
}
async function give() {
  await fillDetails();
  await act(async () => {
    $<HTMLFormElement>("form").requestSubmit();
  });
}
const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? "";

async function choose(value: string) {
  await act(async () => $<HTMLInputElement>(`input[name="contribution_choice"][value="${value}"]`).click());
}
const breakdown = () => host.querySelector("dl")?.textContent ?? "";

describe("the contribution to Givezy: buttons, Other and No thanks (decided 09/11/2026)", () => {
  it("starts on the configured default, shown as its own line in the total", () => {
    const def = platformConfig.contributionDefaultCents;
    const checked = $<HTMLInputElement>('input[name="contribution_choice"]:checked');
    expect(checked.value).toBe(String(def));
    expect(breakdown()).toContain(`Contribution to Givezy${formatRand(def)}`);
    expect(giveButton().textContent).toBe(`Give ${formatRand(25_000 + def)}`);
  });

  it("is one radio group: the presets from the config, Other and No thanks", () => {
    const values = [...host.querySelectorAll<HTMLInputElement>('input[name="contribution_choice"]')].map((i) => i.value);
    expect(values).toEqual([...platformConfig.contributionPresetsCents.map(String), "other", "none"]);
    expect(host.querySelector('input[name="give_extra"]')).toBeNull();
    // The group has its own name for screen readers, and its explainer is read with it.
    expect(host.querySelector("fieldset legend")?.textContent).toBe("Contribution to Givezy");
  });

  it("No thanks makes it R0, says so, and an amount can be chosen again", async () => {
    await choose("none");
    // No R0 line in the total (review 04/12/2026): the note under No thanks says it.
    expect(breakdown()).not.toContain("Contribution to Givezy");
    expect(host.textContent).toContain("No contribution this time. Choose an amount above to add one.");
    expect(giveButton().textContent).toBe("Give R250");
    await give();
    expect(sent.at(-1)).toEqual({ giftCents: 25_000, contributionCents: 0, cover: false, shownTotalCents: 25_000 });
    expect(alertText()).toContain("Accepted by the server.");

    await choose("2000");
    expect(giveButton().textContent).toBe("Give R270");
    expect(host.textContent).not.toContain("No contribution this time");
  });

  it("Other takes a typed amount from the minimum, refuses less, and keeps what was typed when switching", async () => {
    await choose("other");
    await type("#contribution", "5");
    await give();
    expect(sent).toHaveLength(0);
    expect(alertText()).toContain("The minimum contribution to Givezy is R10.");
    await type("#contribution", "45");
    expect(giveButton().textContent).toBe("Give R295");
    await choose("1000");
    await choose("other");
    expect($<HTMLInputElement>("#contribution").value).toBe("45");
  });

  it("says a month on the buttons, and once over the total when the gift is monthly (review 04/12/2026)", async () => {
    await tick("monthly");
    const labels = [...host.querySelectorAll('input[name="contribution_choice"]')].map((i) => i.closest("label")?.textContent);
    expect(labels).toContain("R10 a month");
    // One heading says "Each month" for every line, so no line says it on its own.
    expect(host.querySelector("dl")?.previousElementSibling?.textContent).toBe("Each month");
    expect(breakdown()).toContain("Contribution to GivezyR10");
    expect(breakdown()).not.toMatch(/a month|each month/);
    expect(breakdown()).toContain("TotalR");
  });

  it("asks for a contribution under Other in plain words, never 'once it is fixed' (review 04/12/2026)", async () => {
    await choose("other");
    expect(host.textContent).toContain("Type your contribution above to see your total.");
    await type("#contribution", "5");
    expect(host.textContent).toContain("Check your contribution above to see your total.");
    expect(host.textContent).not.toContain("fixed");
  });
});

describe("the form sends the total on screen, and the server's own re-quote agrees", () => {
  it("with the contribution changed and then typed under Other", async () => {
    await choose("1000");
    expect(giveButton().textContent).toBe("Give R260");
    await give();
    expect(sent.at(-1)).toEqual({ giftCents: 25_000, contributionCents: 1_000, cover: false, shownTotalCents: 26_000 });
    expect(alertText()).toContain("Accepted by the server.");

    // The donor types their own contribution: the button follows, and what is sent still matches the server's sum.
    await choose("other");
    await type("#contribution", "25.50");
    expect(giveButton().textContent).toBe("Give R275.50");
    await give();
    expect(sent.at(-1)).toEqual({ giftCents: 25_000, contributionCents: 2_550, cover: false, shownTotalCents: 27_550 });
    expect(alertText()).toContain("Accepted by the server.");
  });
});

describe("a donor on a phone sees what to fix, next to the box it is about (24/11/2026)", () => {
  it("monthly with only the contribution wrong says to fix the contribution, not to choose an amount", async () => {
    await tick("monthly");
    await choose("other");
    await type("#contribution", "5");
    expect(host.textContent).toContain("Check your contribution above to authorise the monthly payments.");
    expect(host.textContent).not.toContain("Choose an amount above to authorise");
    // With no amount, it still asks for one.
    await choose("1000");
    await type("#amount", "");
    expect(host.textContent).toContain("Choose an amount above to authorise the monthly payments.");
  });

  it("puts the minimum right under the amount box, before the charity's 'pays for' line", async () => {
    await act(async () => {
      root.render(
        createElement(DonateFlow, {
          slug: "meals", charityName: "Meals for All", receiptsAvailable: false, minimumLabel: "R30", contributionMinimumLabel: "R10", fromApp: false, initialAmountCents: 25_000,
          impactUnit: { cents: 2_500, one: "meal", many: "meals" },
        }),
      );
    });
    expect(host.textContent).toContain("pays for 10 meals");
    const box = $<HTMLInputElement>("#amount").parentElement!.parentElement!;
    expect(box.nextElementSibling?.id).toBe("amount-hint");
    expect($("#amount-hint").textContent).toBe("Minimum R30.");
  });
});

describe("a total the server refuses", () => {
  it("shows the server's figures and message, sends exactly those next time, and goes back to the live total once the donor edits", async () => {
    await choose("1000");
    // The server's re-quote sees a different contribution than the one the total was shown for.
    server = (s) => checkShownTotal(s.giftCents, s.contributionCents + 500, s.cover, s.shownTotalCents, null);
    await give();
    expect(sent.at(-1)?.shownTotalCents).toBe(26_000);
    expect(alertText()).toContain("The total is now R265, not the R260 you saw, so nothing was charged.");
    expect(alertText()).not.toMatch(/!/);
    // The server's figures take over the button and the breakdown: Give never sends a total that isn't on screen.
    expect(giveButton().textContent).toBe("Give R265");
    expect(host.textContent).toContain("R265");

    server = (s) => checkShownTotal(s.giftCents, s.contributionCents, s.cover, s.shownTotalCents, null);
    await give();
    expect(sent.at(-1)).toEqual({ giftCents: 25_000, contributionCents: 1_500, cover: false, shownTotalCents: 26_500 });
    expect(alertText()).toContain("Accepted by the server.");

    // Editing the amount drops the server's figures: the live total is back.
    await type("#amount", "300");
    expect(giveButton().textContent).toBe("Give R310");
  });
});

describe("offline on the give form (QA 26/11/2026)", () => {
  const setOnline = async (on: boolean) => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => on });
    await act(async () => {
      window.dispatchEvent(new Event(on ? "online" : "offline"));
    });
  };

  it("says so by the Give button as soon as the connection drops, and the note goes when it's back", async () => {
    await setOnline(false);
    expect(host.textContent).toContain("You're offline. Nothing can be paid until you're back online.");
    await setOnline(true);
    expect(host.textContent).not.toContain("You're offline.");
  });

  it("pressing Give while offline answers at once, sends nothing, and keeps what was typed", async () => {
    await type('input[name="amount"]', "100");
    await setOnline(false);
    const before = sent.length;
    await give();
    expect(sent.length).toBe(before);
    expect(host.textContent).toContain("Nothing was charged");
    expect($<HTMLInputElement>('input[name="amount"]').value).toBe("100");
    await setOnline(true);
  });
});

describe("Give on an empty form says everything to fix at once (review 04/12/2026)", () => {
  it("marks the amount and the details together, ends every message with a full stop, and goes to the amount first", async () => {
    await type("#amount", "");
    await act(async () => {
      $<HTMLFormElement>("form").requestSubmit();
    });
    expect(sent).toHaveLength(0);
    expect($("#amount-error").textContent).toBeTruthy();
    for (const name of ["first_name", "last_name", "email"]) {
      expect($<HTMLInputElement>(`input[name="${name}"]`).getAttribute("aria-invalid")).toBe("true");
    }
    expect(host.textContent).toContain("Enter your email address.");
    // The amount, the two names, the email and the two ticks.
    expect(host.textContent).toContain("Please fix the 6 fields marked in red above.");
    expect(document.activeElement).toBe($("#amount"));
    const messages = [...host.querySelectorAll('[id$="-error"]')].map((e) => e.textContent?.trim() ?? "").filter(Boolean);
    expect(messages.length).toBeGreaterThan(3);
    for (const m of messages) expect(m).toMatch(/[.?]$/);

    // Typing an amount takes it off the count; the details stay marked until the next Give.
    await type("#amount", "100");
    expect(host.textContent).toContain("Please fix the 5 fields marked in red above.");
  });
});
