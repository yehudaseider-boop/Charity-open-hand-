/** loadDonor asks the database for one donor (10/12/2026): what it sends, and how it answers odd replies. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ answer: null as unknown, calls: [] as unknown[][] }));
const D = "6f1c2b9a-1d2e-4c3b-9a8f-7e6d5c4b3a21";
const row = (id: string) => ({ donor_id: id, donor_type: "individual", display_name: "A B", email: null, phone: null, donation_count: "2", total_cents: "1500", first_paid_at: "2026-10-01T08:00:00+00:00", last_paid_at: "2026-11-01T08:00:00+00:00", wants_18a: false, is_anonymous: false });

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc(name: string, args: unknown) {
      state.calls.push(["rpc", name, args]);
      const q = {
        eq(col: string, v: string) { state.calls.push(["eq", col, v]); return q; },
        limit(k: number) { state.calls.push(["limit", k]); return Promise.resolve(state.answer); },
      };
      return q;
    },
  }),
}));

import { loadDonor } from "@/lib/charity/dashboard-queries";

beforeEach(() => {
  state.calls = [];
  state.answer = { data: [row(D)], error: null };
});

describe("loadDonor", () => {
  it("asks for that one donor and gives numbers back as numbers", async () => {
    const d = await loadDonor("c1", D);
    expect(state.calls).toEqual([["rpc", "charity_donor_list", { p_charity_id: "c1" }], ["eq", "donor_id", D], ["limit", 2]]);
    expect([d?.donor_id, d?.total_cents, d?.donation_count]).toEqual([D, 1500, 2]);
  });

  it("gives null for an id that isn't a uuid, without asking", async () => {
    expect(await loadDonor("c1", "not-an-id")).toBeNull();
    expect(state.calls).toEqual([]);
  });

  it("gives null when nobody comes back, or the id matches only ignoring capitals", async () => {
    state.answer = { data: [], error: null };
    expect(await loadDonor("c1", D)).toBeNull();
    state.answer = { data: [row(D)], error: null };
    expect(await loadDonor("c1", D.toUpperCase())).toBeNull();
  });

  it("throws on a database error or on two donors for one id", async () => {
    state.answer = { data: null, error: { message: "Not allowed" } };
    await expect(loadDonor("c1", D)).rejects.toThrow(/Not allowed/);
    state.answer = { data: [row(D), row(D)], error: null };
    await expect(loadDonor("c1", D)).rejects.toThrow(/More than one/);
  });
});
