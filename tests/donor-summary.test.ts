/**
 * The Overview's donor figures (10/12/2026): summariseDonors gives what the page worked out from the whole list before,
 * the database's answer is checked, and the loader reads the whole list only when the function is not on the database
 * yet. A refusal or any other error is never taken for "not there yet". The SQL is checked in donor-summary-db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countDonorGroups, topDonors } from "@/lib/charity/insights";
import { donorSummaryArgs, donorSummaryFromDatabase, summariseDonors } from "@/lib/charity/donor-summary";
import type { DonorRow } from "@/lib/charity/dashboard-queries";

vi.mock("server-only", () => ({}));

type Answer = { data: unknown; error: { code?: string; message: string } | null };
let answers: Record<string, Answer> = {};
const calls: string[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: (name: string) => {
      calls.push(name);
      return Promise.resolve(answers[name] ?? { data: null, error: { message: "unexpected" } });
    },
  }),
}));
const { loadDonorSummary } = await import("@/lib/charity/dashboard-queries");

const NOW = new Date("2026-07-15T10:00:00+02:00");
const SINCE = new Date("2026-07-08T10:00:00+02:00");
const iso = (s: string) => new Date(s).toISOString();
const d = (id: string, count: number, total: number, first: string, last: string, email: string | null = `${id}@x.test`): DonorRow => ({
  donor_id: id, donor_type: "individual", display_name: id, email, phone: null, donation_count: count, total_cents: total,
  first_paid_at: iso(first), last_paid_at: iso(last), wants_18a: false, is_anonymous: false,
});
const LIST = [
  d("a", 1, 10_000, "2026-07-13T10:00:00+02:00", "2026-07-13T10:00:00+02:00"),
  d("b", 3, 90_000, "2025-01-01T10:00:00+02:00", "2026-06-01T10:00:00+02:00"),
  d("c", 1, 5_000, "2025-01-01T10:00:00+02:00", "2025-01-01T10:00:00+02:00", null),
  d("e", 1, 20_000, "2026-07-08T10:00:00+02:00", "2026-07-08T10:00:00+02:00"),
];

beforeEach(() => {
  calls.length = 0;
  answers = {};
});

describe("summariseDonors", () => {
  it("gives what the Overview worked out from the whole list", () => {
    const s = summariseDonors(LIST, NOW, 180, SINCE);
    expect(s.donorCount).toBe(LIST.length);
    expect(s.giftCount).toBe(6);
    expect(s.groups).toEqual(countDonorGroups(LIST, NOW, 180));
    expect(s.top).toEqual(topDonors(LIST, 5));
    expect(s.recent.map((r) => r.donor_id)).toEqual(["a", "e"]); // newest first; the edge of the window is in
  });
  it("is all zeros for no donors", () => {
    expect(summariseDonors([], NOW, 180, SINCE)).toEqual({ donorCount: 0, giftCount: 0, groups: { new: 0, repeat: 0, once: 0, lapsed: 0 }, top: [], recent: [] });
  });
});

describe("donorSummaryArgs", () => {
  it("passes the moments, the charity's lapsed period, the new-donor days and five top donors", () => {
    expect(donorSummaryArgs("c1", NOW, 90, SINCE)).toEqual({
      p_charity_id: "c1", p_now: NOW.toISOString(), p_lapsed_days: 90, p_new_days: 30, p_recent_since: SINCE.toISOString(), p_top: 5,
    });
  });
});

const good = { donor_count: 2, gift_count: "4", groups: { new: 1, repeat: 1, once: 0, lapsed: 0 }, top: [{ ...LIST[1], donation_count: "3", total_cents: "90000" }], recent: [LIST[0]] };

describe("donorSummaryFromDatabase", () => {
  it("takes a good answer, with counts sent as text", () => {
    const s = donorSummaryFromDatabase(good);
    expect(s).toMatchObject({ donorCount: 2, giftCount: 4, groups: { new: 1, repeat: 1, once: 0, lapsed: 0 } });
    expect(s.top[0]).toEqual(LIST[1]);
    expect(s.recent).toEqual([LIST[0]]);
  });
  it.each([
    ["nothing", null],
    ["a list", []],
    ["no groups", { ...good, groups: null }],
    ["a missing group", { ...good, groups: { new: 1, repeat: 1, once: 0 } }],
    ["a negative count", { ...good, donor_count: -1 }],
    ["a fraction", { ...good, gift_count: 1.5 }],
    ["a missing count", { ...good, donor_count: undefined }],
    ["top not a list", { ...good, top: {} }],
    ["a top donor without dates", { ...good, top: [{ donor_id: "x" }] }],
    ["a recent donor without an id", { ...good, recent: [{ ...LIST[0], donor_id: 4 }] }],
  ])("refuses %s", (_what, bad) => {
    expect(() => donorSummaryFromDatabase(bad)).toThrow(/donor figures came back/);
  });
});

describe("loadDonorSummary", () => {
  it("uses the database's figures and reads no list", async () => {
    answers.charity_donor_summary = { data: good, error: null };
    const s = await loadDonorSummary("c1", NOW, 180, SINCE);
    expect(calls).toEqual(["charity_donor_summary"]);
    expect(s.donorCount).toBe(2);
  });

  it.each([
    { code: "PGRST202", message: "Could not find the function public.charity_donor_summary" },
    { code: "42883", message: "function public.charity_donor_summary(uuid, timestamptz, integer, integer, timestamptz, integer) does not exist" },
  ])("works the figures out from the whole list when the function is not there yet ($code)", async (error) => {
    answers.charity_donor_summary = { data: null, error };
    answers.charity_donor_list_all = { data: LIST, error: null };
    const s = await loadDonorSummary("c1", NOW, 180, SINCE);
    expect(calls).toEqual(["charity_donor_summary", "charity_donor_list_all"]);
    expect(s).toEqual(summariseDonors(LIST, NOW, 180, SINCE));
  });

  it.each([
    { code: "P0001", message: "Not allowed" },
    { code: "42501", message: "permission denied for function charity_donor_summary" },
    { code: "42883", message: "function public.charity_donor_list(uuid) does not exist" },
    { code: "57014", message: "canceling statement due to statement timeout" },
  ])("never falls back on any other error ($code)", async (error) => {
    answers.charity_donor_summary = { data: null, error };
    await expect(loadDonorSummary("c1", NOW, 180, SINCE)).rejects.toThrow(error.message);
    expect(calls).toEqual(["charity_donor_summary"]);
  });
});
