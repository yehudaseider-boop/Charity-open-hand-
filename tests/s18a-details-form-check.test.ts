// @vitest-environment jsdom
/**
 * Real-person test (02/12/2026): the s18A details form on the thank-you page asked "Save these details? The ID
 * number can't be changed here afterwards." before checking anything, even with every box empty or only spaces.
 * It now checks the boxes first, with the server's own messages, and asks to confirm only when they are valid.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const sent: FormData[] = [];
vi.mock("@/app/donate/s18a/actions", () => ({
  addS18aDetails: async (_prev: unknown, fd: FormData) => (sent.push(fd), { ok: false, message: "Not sent in this test." }),
}));

const { S18aDetailsForm } = await import("@/components/s18a-details-form");
const { checkS18aCompletion } = await import("@/lib/donations/s18a-details");

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  sent.length = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(S18aDetailsForm, { donationId: "d1", token: "t", donorType: "individual", missing: ["id_number", "address"] })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const $ = <T extends Element>(sel: string) => host.querySelector<T>(sel)!;
async function type(name: string, value: string) {
  const input = $<HTMLInputElement>(`input[name="${name}"]`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function save() {
  await act(async () => $<HTMLFormElement>("form").requestSubmit());
}
const asked = () => host.querySelector('[role="alertdialog"]');

// A valid SA ID number (check digit correct).
const GOOD_ID = "8001015009087";

describe("saving the s18A details", () => {
  it("empty boxes: shows what to fix, never asks to confirm", async () => {
    await save();
    expect(asked()).toBeNull();
    const want = checkS18aCompletion({}, "individual", new Date(), ["id_number", "address"]);
    if (want.ok) throw new Error("empty form should not pass");
    const n = Object.keys(want.fieldErrors).length;
    expect(host.textContent).toContain(`Please fix the ${n} fields marked in red.`);
    for (const message of Object.values(want.fieldErrors)) expect(host.textContent).toContain(message);
    expect(sent).toHaveLength(0);
  });

  it("only spaces: the same, and what was typed stays", async () => {
    for (const name of ["id_number", "address_line1", "city", "postal_code"]) await type(name, "   ");
    await save();
    expect(asked()).toBeNull();
    expect(host.textContent).toContain("fields marked in red");
    expect($<HTMLInputElement>('input[name="id_number"]').value).toBe("   ");
  });

  it("one box wrong: names that one", async () => {
    await type("id_number", GOOD_ID);
    await type("address_line1", "12 Main Road");
    await type("city", "Johannesburg");
    await type("postal_code", "20");
    await save();
    expect(asked()).toBeNull();
    expect(host.textContent).toContain("Please fix the field marked in red.");
    expect($<HTMLInputElement>('input[name="city"]').value).toBe("Johannesburg");
  });

  it("valid details: asks to confirm, and sends only after Yes", async () => {
    await type("id_number", GOOD_ID);
    await type("address_line1", "12 Main Road");
    await type("city", "Johannesburg");
    await type("postal_code", "2001");
    await save();
    expect(asked()?.textContent).toContain("Save these details? The ID number can't be changed here afterwards.");
    expect(host.textContent).not.toContain("marked in red");
    expect(sent).toHaveLength(0);
  });
});
