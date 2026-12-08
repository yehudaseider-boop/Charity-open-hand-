// @vitest-environment jsdom
/**
 * A real-person pass (02/12/2026): Approve (Admin, Charities, an application) and Erase (Admin, Privacy requests) asked
 * "are you sure?" before checking what was ticked and typed, and with nothing ticked the browser's "Please fill out
 * this field" pointed at the text box. Now what is still to do shows on the page first, and the question is asked only
 * once everything is there.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SPOKE_TO_FIELD, vettingChecks, vettingField } from "@/lib/charity/vetting";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ApproveForm } = await import("@/app/admin/charities/[id]/forms");
const { EraseByEmailForm } = await import("@/app/admin/requests/erase-form");

let root: Root;
let host: HTMLDivElement;
let sent = 0;
const action = async () => (sent++, { ok: true, message: "Done." });
beforeEach(() => {
  sent = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const press = async (label: string) => {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
  await act(async () => host.querySelector("form")!.requestSubmit(button));
};
const tick = async (name: string) => act(async () => host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.click());
async function type(name: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const asked = () => host.querySelector('[role="alertdialog"]');
const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? "";

describe("Approve", () => {
  beforeEach(async () => {
    await act(async () => root.render(createElement(ApproveForm, { action, hasS18a: true, hasMandate: true, version: "v1" })));
  });

  it("with nothing ticked, says what is still to tick and fill in, on the page, before asking", async () => {
    // Our own check, not the browser's popup on the text box.
    expect(host.querySelector("form")!.noValidate).toBe(true);
    await press("Approve");
    expect(asked()).toBeNull();
    expect(alertText()).toContain("Still to tick: registration, documents, bank, a person, real and active, the s18A approval, the signed mandate.");
    expect(alertText()).toContain("Still to fill in: who you spoke to, and when.");
    expect(sent).toBe(0);
  });

  it("names only what is left, then asks once everything is there", async () => {
    for (const c of vettingChecks.slice(0, 4)) await tick(vettingField(c.key));
    await tick("confirm_s18a");
    await tick("confirm_mandate");
    await type(SPOKE_TO_FIELD, "Jo Smith, treasurer, by phone on 02/12/2026");
    await press("Approve");
    expect(asked()).toBeNull();
    expect(alertText()).toBe("Still to tick: real and active.");
    await tick(vettingField(vettingChecks[4].key));
    await press("Approve");
    expect(alertText()).toBe("");
    expect(asked()?.textContent).toContain("Approve this charity and make it public?");
    expect(sent).toBe(0);
  });

  it("asks for the reason when another charity has the same number", async () => {
    await act(async () => root.render(createElement(ApproveForm, { action, hasS18a: true, hasMandate: true, sameNumber: true, version: "v1" })));
    for (const c of vettingChecks) await tick(vettingField(c.key));
    await tick("confirm_s18a");
    await tick("confirm_mandate");
    await type(SPOKE_TO_FIELD, "Jo Smith, treasurer, by phone on 02/12/2026");
    await press("Approve");
    expect(alertText()).toBe("Still to fill in: why it's fine that another charity has the same number.");
    expect(asked()).toBeNull();
  });
});

describe("Approve, s18A only (Yehuda, 08/12/2026)", () => {
  it("without an s18A reference or a signed mandate, says so and never asks", async () => {
    await act(async () => root.render(createElement(ApproveForm, { action, hasS18a: false, hasMandate: false, version: "v1" })));
    expect(host.textContent).toContain("No s18A reference number yet. Send the application back for it.");
    expect(host.textContent).toContain("No signed receipting mandate uploaded yet.");
    expect(host.querySelector('input[name="confirm_s18a"]')).toBeNull();
    for (const c of vettingChecks) await tick(vettingField(c.key));
    await type(SPOKE_TO_FIELD, "Jo Smith, treasurer, by phone on 02/12/2026");
    await press("Approve");
    expect(alertText()).toBe("Still to tick: the s18A approval, the signed mandate.");
    expect(asked()).toBeNull();
    expect(sent).toBe(0);
  });
});

describe("Erase a donor with no account", () => {
  beforeEach(async () => {
    await act(async () => root.render(createElement(EraseByEmailForm, { action })));
  });

  it("with nothing filled in, says what is still to do before asking", async () => {
    expect(host.querySelector("form")!.noValidate).toBe(true);
    await press("Erase their information");
    expect(asked()).toBeNull();
    expect(alertText()).toBe("Still to fill in: email address, email address again. Still to tick: I have checked this is really the person.");
  });

  it("says when the two addresses differ, then asks once all is right", async () => {
    await type("email", "thandi@example.co.za");
    await type("again", "thandi@example.com");
    await tick("checked");
    await press("Erase their information");
    expect(alertText()).toBe("The two email addresses are not the same.");
    expect(asked()).toBeNull();
    await type("again", "Thandi@example.co.za");
    await press("Erase their information");
    expect(alertText()).toBe("");
    expect(asked()?.textContent).toContain("Erase this person's information?");
  });
});
