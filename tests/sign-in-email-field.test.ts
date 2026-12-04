// @vitest-environment jsdom
/**
 * Sign in (review 04/12/2026): after "Please enter a valid email address", typing a good address and going offline
 * showed the old message next to the offline one. The server's message about the email now goes as soon as the
 * address is changed.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SignInEmailField } from "@/components/forms/sign-in-email-field";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the sign-in email box", () => {
  it("shows the server's message about what was typed, and clears it once the address changes", async () => {
    await act(async () => root.render(createElement(SignInEmailField, { id: "email", defaultValue: "bob@nodot", error: "Please enter a valid email address.", invalid: true })));
    const input = host.querySelector<HTMLInputElement>("#email")!;
    expect(host.textContent).toContain("Please enter a valid email address.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await type(input, "bob@example.co.za");
    expect(host.textContent).not.toContain("Please enter a valid email address.");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });

  it("the footer's Charity sign in opens Sign in worded for charities, not donors", async () => {
    const { readFileSync } = await import("node:fs");
    const { leadsToCharitySide } = await import("@/lib/charity-side");
    const href = /\["Charity sign in", "([^"]+)"\]/.exec(readFileSync("src/components/legal.tsx", "utf8"))?.[1] ?? "";
    const url = new URL(href, "https://givezy.co.za");
    expect(url.pathname).toBe("/login");
    expect(leadsToCharitySide(url.searchParams.get("next"))).toBe(true);
  });

  it("keeps a message that isn't about the address, whatever is typed (code review 04/12/2026)", async () => {
    const busy = "Too many sign-in emails for that address. Please try again in an hour.";
    await act(async () => root.render(createElement(SignInEmailField, { id: "email", defaultValue: "bob@example.co.za", error: busy, invalid: false })));
    const input = host.querySelector<HTMLInputElement>("#email")!;
    await type(input, "bob@example.com");
    expect(host.textContent).toContain(busy);
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it("brings it back if they type the same address again", async () => {
    await act(async () => root.render(createElement(SignInEmailField, { id: "email", defaultValue: "bob@nodot", error: "Please enter a valid email address.", invalid: true })));
    const input = host.querySelector<HTMLInputElement>("#email")!;
    await type(input, "bob@nodot.");
    await type(input, "bob@nodot");
    expect(host.textContent).toContain("Please enter a valid email address.");
  });
});
