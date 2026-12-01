/** loadDonors reads the whole list in one trip, and falls back to 1 000 at a time where the database lacks it (01/12/2026). */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ allAnswer: null as unknown, calls: [] as string[] }));
const row = (id: string, total: number | string) => ({ donor_id: id, donor_type: "individual", display_name: "A B", email: null, phone: null, donation_count: "2", total_cents: total, first_paid_at: "2026-10-01T08:00:00+00:00", last_paid_at: "2026-11-01T08:00:00+00:00", wants_18a: false, is_anonymous: false });

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc(name: string) {
      state.calls.push(name);
      if (name === "charity_donor_list_all") return Promise.resolve(state.allAnswer);
      const done = Promise.resolve({ data: [row("old", 500)], error: null, count: 1 });
      const q = { order: () => q, range: () => done };
      return q;
    },
  }),
}));

import { loadDonors } from "@/lib/charity/dashboard-queries";

beforeEach(() => {
  state.calls = [];
});

describe("loadDonors", () => {
  it("reads the list in one trip when the database has charity_donor_list_all", async () => {
    state.allAnswer = { data: [row("a", "1500"), row("b", 900)], error: null };
    const rows = await loadDonors("c1");
    expect(state.calls).toEqual(["charity_donor_list_all"]);
    expect(rows.map((r) => [r.donor_id, r.total_cents, r.donation_count])).toEqual([["a", 1500, 2], ["b", 900, 2]]);
  });

  it("falls back to reading 1 000 at a time where the function isn't there yet", async () => {
    state.allAnswer = { data: null, error: { code: "PGRST202", message: "Could not find the function public.charity_donor_list_all" } };
    const rows = await loadDonors("c1");
    expect(state.calls).toEqual(["charity_donor_list_all", "charity_donor_list"]);
    expect(rows.map((r) => r.donor_id)).toEqual(["old"]);
  });

  it("shows any other fault instead of hiding it behind the fallback", async () => {
    state.allAnswer = { data: null, error: { code: "P0001", message: "Not allowed" } };
    await expect(loadDonors("c1")).rejects.toThrow("Not allowed");
    expect(state.calls).toEqual(["charity_donor_list_all"]);
  });
});
