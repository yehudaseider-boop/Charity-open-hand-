/**
 * Crash check of 08/12/2026: places where a bad value or a failed read used to take a whole screen down now fall back
 * to a plain message. Website and phone app.
 */
import { describe, expect, it, vi } from "vitest";
import { rand } from "../apps/mobile/src/lib/format";
import { answerCardCharge } from "../apps/mobile/src/lib/pay-api";

describe("the app's amount display", () => {
  it("shows Rand as before", () => {
    expect(rand(125_000)).toBe("R1 250");
    expect(rand(3457)).toBe("R34.57");
  });
  it("shows a dash, never a crash, for an amount that isn't whole cents", () => {
    for (const bad of [Number.NaN, 12.5, Number.POSITIVE_INFINITY, undefined as unknown as number, null as unknown as number]) {
      expect(rand(bad)).toBe("R –");
    }
  });
});

describe("the app's card-charge answer", () => {
  it("keeps a saved answer even when the total isn't whole cents: the change is real, and the screen shows R – for it", async () => {
    const post = vi.fn(async () => ({ status: 200, json: { ok: true, kind: "agreed", totalCents: 206.37, undoable: true } }));
    const r = await answerCardCharge("https://givezy.test", "rec-1", "agree", 20637, "token", post as never);
    expect(r).toEqual({ ok: true, kind: "agreed", totalCents: 206.37, undoable: true });
    if (r.ok) expect(rand(r.totalCents)).toBe("R –");
  });
});
