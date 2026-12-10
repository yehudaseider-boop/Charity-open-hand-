/**
 * Review 10/12/2026: with the sign-in service too busy to answer, getViewer says "try again" instead of "signed out"
 * (load test, 10/12/2026). The give action and "Add my details after paying" then say so plainly, with nothing
 * charged or changed and what was typed kept, instead of an error page; nothing is started.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const started: unknown[] = [];
const completed: unknown[] = [];
vi.mock("@/lib/donations/checkout", () => ({
  startDonation: async (args: unknown) => (started.push(args), { ok: true, redirectUrl: "https://pay.test/x", reference: "r", token: "t" }),
}));
vi.mock("@/lib/donations/s18a-complete", () => ({ completeS18aDetails: async (args: unknown) => (completed.push(args), { ok: true }) }));
vi.mock("@/lib/donations/charity", () => ({ loadDonatableCharity: async () => ({ id: "c1", receiptsAvailable: true, acceptingPayments: true }) }));
vi.mock("@/lib/auth", () => ({
  getViewer: async () => {
    throw new Error("The sign-in couldn't be checked just now.");
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { url }); } }));

const { submitDonation } = await import("@/app/c/[slug]/donate/actions");
const { addS18aDetails } = await import("@/app/donate/s18a/actions");

function form(extra: Record<string, string> = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ donor_type: "individual", first_name: "Dana", last_name: "Dube", email: "dana@example.com", agreement: "on", age_confirmed: "on", popia_consent: "on", ...extra })) fd.set(k, v);
  return fd;
}
afterEach(() => {
  started.length = 0;
  completed.length = 0;
});

describe("the sign-in service too busy to answer", () => {
  it("Give: nothing charged, what was typed kept, nothing started", async () => {
    const r = await submitDonation("meals", 25_000, 0, false, 25_000, false, undefined, { ok: false }, form());
    expect(r).toMatchObject({ ok: false, failedToStart: true, message: expect.stringMatching(/couldn't check your sign-in just now, so nothing was charged. What you typed is still here/) });
    expect(started).toHaveLength(0);
  });

  it("Add my details after paying (signed in): nothing changed, try again", async () => {
    const r = await addS18aDetails({ ok: false } as never, form({ donation_id: "11111111-2222-3333-4444-555555555555" }));
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/couldn't check your sign-in just now. Nothing was changed/) });
    expect(completed).toHaveLength(0);
  });

  it("Add my details from the payment link needs no sign-in, so it still goes ahead", async () => {
    await addS18aDetails({ ok: false } as never, form({ donation_id: "11111111-2222-3333-4444-555555555555", t: "token" }));
    expect(completed).toHaveLength(1);
  });
});
