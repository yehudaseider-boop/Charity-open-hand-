/**
 * Admin, Payments: a payment held because the provider didn't say it went to the charity's own account stays listed,
 * with its buttons, until a person handles it, also once it is marked failed and after 30 days (code review 27/11/2026).
 */
import { describe, expect, it } from "vitest";
import { heldForPerson, splitStillHeld, type HeldItem } from "@/lib/admin/held-splits";

const item = (id: string, action: string, created_at: string, entity_id: string | null = id): HeldItem => ({
  id, action, created_at, entity_type: entity_id ? "donation" : null, entity_id, details: null,
});

describe("splitStillHeld", () => {
  it("waits while pending or failed, until a person closes it", () => {
    expect(splitStillHeld("pending", false)).toBe(true);
    expect(splitStillHeld("failed", false)).toBe(true);
    expect(splitStillHeld("failed", true)).toBe(false);
    expect(splitStillHeld("pending", true)).toBe(false);
    expect(splitStillHeld("paid", false)).toBe(false);
    expect(splitStillHeld("refunded", false)).toBe(false);
    expect(splitStillHeld(undefined, false)).toBe(false);
  });
});

describe("heldForPerson", () => {
  const recent = [item("a1", "donation.refund_review", "2026-11-20T08:00:00Z"), item("s-new", "donation.split_mismatch", "2026-11-25T08:00:00Z")];
  const splits = [
    item("s-new", "donation.split_mismatch", "2026-11-25T08:00:00Z"),
    item("s-old-pending", "donation.split_mismatch", "2026-09-01T08:00:00Z"),
    item("s-old-failed", "donation.split_mismatch", "2026-08-01T08:00:00Z"),
    item("s-old-paid", "donation.split_mismatch", "2026-08-02T08:00:00Z"),
    item("s-old-closed", "donation.split_mismatch", "2026-08-03T08:00:00Z"),
    item("s-no-gift", "donation.split_mismatch", "2026-08-04T08:00:00Z", null),
  ];
  const status = new Map([
    ["s-new", "pending"],
    ["s-old-pending", "pending"],
    ["s-old-failed", "failed"],
    ["s-old-paid", "paid"],
    ["s-old-closed", "failed"],
  ]);

  it("keeps older split checks still waiting, drops handled ones, lists each once, newest first", () => {
    const ids = heldForPerson(recent, splits, status, new Set(["s-old-closed"])).map((a) => a.id);
    expect(ids).toEqual(["s-new", "a1", "s-old-pending", "s-old-failed"]);
  });

  it("with nothing older waiting, is the last 30 days as before", () => {
    expect(heldForPerson(recent, [], status, new Set()).map((a) => a.id)).toEqual(["s-new", "a1"]);
  });
});
