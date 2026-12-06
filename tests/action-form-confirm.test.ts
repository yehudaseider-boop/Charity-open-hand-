// @vitest-environment jsdom
/**
 * A form that asks first with a question worded from what was filled in (a correction listing each change,
 * 06/12/2026) sends only what the question listed: edited while the question was open, it asks again. A question with
 * fixed words is unchanged: Yes sends the form as it is now.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ActionForm, afterYes, ASK_AGAIN_HOLD_MS } from "@/components/forms/action-form";
import type { FormState } from "@/lib/form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const worded = (f: FormData) => `Change the city to ${f.get("city")}?`;

describe("what Yes sends", () => {
  it("a fixed question sends the form as it is now, as before", () => {
    const now = fd({ city: "Durban" });
    expect(afterYes({ confirm: "Save?", asked: fd({ city: "Cape Town" }), now })).toEqual({ kind: "send", formData: now });
  });

  it("a worded question sends the form when the question still says the same", () => {
    const now = fd({ city: "Durban", note: "typed more" });
    expect(afterYes({ confirm: worded, asked: fd({ city: "Durban", note: "x" }), now })).toEqual({ kind: "send", formData: now });
  });

  it("a worded question is asked again when the form now says something else, and nothing is sent", () => {
    const now = fd({ city: "Polokwane" });
    expect(afterYes({ confirm: worded, asked: fd({ city: "Durban" }), now })).toEqual({ kind: "ask-again", formData: now });
  });

  it("and says what is still to do when the edit left the form incomplete", () => {
    const r = afterYes({ confirm: worded, checkFirst: (f) => (f.get("city") ? null : "Still to fill in: the city."), asked: fd({ city: "Durban" }), now: fd({ city: "" }) });
    expect(r).toEqual({ kind: "still-to-do", message: "Still to fill in: the city." });
  });
});

describe("on the page", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
  });

  const mount = (confirm: string | ((f: FormData) => string)) => {
    const sent: string[] = [];
    const action = vi.fn(async (_s: FormState, f: FormData): Promise<FormState> => {
      sent.push(String(f.get("city")));
      return { ok: true, message: "Saved." };
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() =>
      root!.render(createElement(ActionForm, { action, submitLabel: "Save", confirm }, createElement("input", { name: "city", defaultValue: "Durban", "aria-label": "City" }))),
    );
    const input = host.querySelector("input")!;
    const button = (text: string) => [...host!.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement;
    const dialog = () => host!.querySelector("[role=alertdialog]");
    return { sent, action, input, button, dialog };
  };

  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => vi.useRealTimers());

  it("asks again with the new words when the form was edited while a worded question was open; Yes then sends what it listed", async () => {
    const { sent, input, button, dialog } = mount(worded);
    await act(async () => button("Save").click());
    expect(dialog()?.textContent).toContain("Change the city to Durban?");
    input.value = "Polokwane";
    await act(async () => button("Yes, save").click());
    expect(sent).toEqual([]);
    expect(dialog()?.textContent).toContain("You changed the form while this was open, so here is the question again.");
    expect(dialog()?.textContent).toContain("Change the city to Polokwane?");
    // The new question is read out and focused, and Yes is off for a moment: a double click sends nothing unseen.
    const again = dialog()!.querySelector("[role=alert]")!;
    expect(again.textContent).toBe("You changed the form while this was open, so here is the question again.");
    expect(document.activeElement).toBe(again);
    expect(button("Yes, save").disabled).toBe(true);
    await act(async () => button("Yes, save").click());
    expect(sent).toEqual([]);
    await act(async () => vi.advanceTimersByTime(ASK_AGAIN_HOLD_MS));
    expect(button("Yes, save").disabled).toBe(false);
    await act(async () => button("Yes, save").click());
    expect(sent).toEqual(["Polokwane"]);
  });

  it("a fixed question still sends straight away, edits included (other forms unaffected)", async () => {
    const { sent, input, button, dialog } = mount("Save this?");
    await act(async () => button("Save").click());
    expect(dialog()?.textContent).toContain("Save this?");
    input.value = "Polokwane";
    await act(async () => button("Yes, save").click());
    expect(sent).toEqual(["Polokwane"]);
  });
});
