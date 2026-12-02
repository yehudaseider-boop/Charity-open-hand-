// @vitest-environment jsdom
/**
 * Real-person test (02/12/2026): after "We're confirming your payment" stops checking, the donor was told
 * "nothing was charged" with no reference and no person to reach. It now names the gift's reference and how to
 * have it found, keeping the one next step (try again, or back to the app).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: React.ReactNode }) => createElement("a", { href: p.href }, p.children) }));

const { KeepChecking } = await import("@/app/donate/return/keep-checking");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

async function giveUp(props: Parameters<typeof KeepChecking>[0]) {
  await act(async () => root.render(createElement(KeepChecking, props)));
  for (let i = 0; i < 12; i++) await act(async () => vi.advanceTimersByTime(5_000));
}

describe("after it stops checking", () => {
  it("names the gift's reference for finding it", async () => {
    await giveUp({ retryHref: "/c/meals/donate", reference: "GZ-3F9A2C71" });
    expect(host.textContent).toContain("nothing was charged");
    expect(host.textContent).toContain("If money left your account and no confirmation email comes, send us your reference, GZ-3F9A2C71, and we'll find it.");
    expect(host.querySelector('a[href="/c/meals/donate"]')).not.toBeNull();
  });

  it("without a reference, asks for the date and the amount instead (as \"Donation not found\" does)", async () => {
    await giveUp({ retryHref: "/c/meals/donate" });
    expect(host.textContent).toContain("If money left your account and no confirmation email comes, send us the date and the amount and we'll find it.");
  });

  it("while still checking, says so", async () => {
    await act(async () => root.render(createElement(KeepChecking, { retryHref: "/x", reference: "GZ-3F9A2C71" })));
    expect(host.textContent).toContain("Checking again automatically");
  });
});
