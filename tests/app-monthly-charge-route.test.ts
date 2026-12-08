/**
 * The app's answer to the card charge question (/api/app/monthly-charge, 07/12/2026): only for a signed-in donor with a
 * money-safe sign-in, agree and stop need the amount the app showed, and a refusal comes back in plain words with
 * "nothing was changed". The server steps are stand-ins (tested in card-charge-choice.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
let signedIn: { userId: string } | null = { userId: "u1" };
const forMoneyAsked: unknown[] = [];
vi.mock("@/lib/app-auth", () => ({ appAccount: async (_r: unknown, o: unknown) => (forMoneyAsked.push(o), signedIn) }));
vi.mock("@/lib/rate-limit", () => ({ hitRateLimit: async () => false, ipKeys: () => [] }));
const got: unknown[][] = [];
let outcome: Record<string, unknown> = { ok: true, kind: "agreed", totalCents: 20_712 };
vi.mock("@/lib/donations/card-charge-choice", () => ({
  agreeToNewCardCharge: async (...a: unknown[]) => (got.push(["agree", ...a]), outcome),
  stopCoveringCardCharge: async (...a: unknown[]) => (got.push(["stop", ...a]), outcome),
  undoAgreedCardCharge: async (...a: unknown[]) => (got.push(["undo", ...a]), outcome),
}));

const { POST } = await import("@/app/api/app/monthly-charge/route");
const ID = "6f52c335-dd9e-4ee2-8843-7eee93fceb76";
const post = (body: unknown) => POST(new NextRequest("https://test.givezy.co.za/api/app/monthly-charge", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  signedIn = { userId: "u1" };
  got.length = 0;
  forMoneyAsked.length = 0;
  outcome = { ok: true, kind: "agreed", totalCents: 20_712 };
});

describe("the app's card charge answer", () => {
  it("agrees for the signed-in donor with the amount shown, as a money step", async () => {
    const r = await post({ id: ID, choice: "agree", seenCents: 20_712 });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, kind: "agreed", totalCents: 20_712 });
    expect(got).toEqual([["agree", "u1", ID, 20_712, "app"]]);
    expect(forMoneyAsked).toEqual([{ forMoney: true }]);
  });
  it("needs the amount shown for agree and stop, but not for undo", async () => {
    expect((await post({ id: ID, choice: "stop" })).status).toBe(400);
    expect((await post({ id: ID, choice: "agree", seenCents: 1.5 })).status).toBe(400);
    expect((await post({ id: ID, choice: "undo" })).status).toBe(200);
    expect(got).toEqual([["undo", "u1", ID, "app"]]);
  });
  it("refuses without a sign-in, and says plainly when nothing was changed", async () => {
    signedIn = null;
    expect((await post({ id: ID, choice: "undo" })).status).toBe(401);
    signedIn = { userId: "u1" };
    outcome = { ok: false, reason: "moved" };
    const r = await post({ id: ID, choice: "agree", seenCents: 20_712 });
    expect(r.status).toBe(409);
    const body = await r.json();
    expect(body.message).toContain("nothing was changed");
    // The app adds a way to reach a person for "too_late", so the reason travels with the words.
    expect(body.reason).toBe("moved");
  });
});
