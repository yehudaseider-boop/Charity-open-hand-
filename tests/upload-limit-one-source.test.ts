// @vitest-environment jsdom
/**
 * Real-person test of the new-charity journey (02/12/2026): the page and the server refused files over 4 MB, but the
 * file picker let anything up to 5 MB through, so a 4.5 MB letter was taken and then refused after Upload. The picker now
 * reads the one limit (MAX_UPLOAD_BYTES) and says the same size.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { FileField } from "@/components/forms/fields";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "@/lib/charity/validation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function choose(bytes: number) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(FileField, { name: "file", label: "File", accept: "application/pdf" })));
  const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
  const file = new File(["x"], "letter.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: bytes });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  const alert = host.querySelector('[role="alert"]')?.textContent ?? null;
  await act(async () => root.unmount());
  host.remove();
  return alert;
}

describe("the file picker's size limit", () => {
  it("is the server's 4 MB", () => {
    expect(MAX_UPLOAD_MB).toBe(4);
    expect(MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
  });

  it("refuses a 4.5 MB file at once, saying 4 MB", async () => {
    expect(await choose(4.5 * 1024 * 1024)).toBe("This file is 4.5 MB. Files must be 4 MB or smaller. Choose a smaller one.");
  });

  it("takes a file of exactly 4 MB", async () => {
    expect(await choose(MAX_UPLOAD_BYTES)).toBeNull();
  });
});
