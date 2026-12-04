/**
 * Admin erasing one donor a charity recorded without an email, from that charity's donor page (review 04/12/2026):
 * Givezy's Admin with the second sign-in step only, the tick first, only a record with no email or account, the same
 * erasure by that record's id, then back to the page saying what happened.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
let adminCheck: () => Promise<{ userId: string }>;
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: () => adminCheck() }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
let state: string;
const erased: unknown[] = [];
vi.mock("@/lib/privacy/erase", async (orig) => ({
  ...(await orig<typeof import("@/lib/privacy/erase")>()),
  donorRecordErasure: async () => state,
  eraseDonor: async (a: unknown) => (erased.push(a), { donors: 1 }),
}));

const { eraseDonorRecordForm } = await import("@/app/admin/requests/actions");
const C = "c0000000-0000-0000-0000-000000000001";
const D = "d0000000-0000-0000-0000-000000000001";
const ticked = () => {
  const f = new FormData();
  f.set("checked", "on");
  return f;
};

beforeEach(() => {
  adminCheck = async () => ({ userId: "admin1" });
  state = "recorded";
  erased.length = 0;
});

describe("erasing a donor recorded without an email, from their page", () => {
  it("erases that record by its id and goes back to the page saying it is done", async () => {
    await expect(eraseDonorRecordForm(C, D, { ok: false }, ticked())).rejects.toMatchObject({ to: `/charity-admin/${C}/donors/${D}?erased=1` });
    expect(erased).toEqual([{ donorIds: [D], actorUserId: "admin1" }]);
  });

  it("only Givezy's Admin, with the second sign-in step", async () => {
    adminCheck = async () => {
      throw Object.assign(new Error("NEXT_REDIRECT"), { to: "/account?denied=admin" });
    };
    await expect(eraseDonorRecordForm(C, D, { ok: false }, ticked())).rejects.toMatchObject({ to: "/account?denied=admin" });
    expect(erased).toEqual([]);
  });

  it("asks for the tick first, and erases nothing without it", async () => {
    const r = await eraseDonorRecordForm(C, D, { ok: false }, new FormData());
    expect(r).toEqual({ ok: false, message: expect.stringMatching(/^Nothing was erased\. Tick the box/) });
    expect(erased).toEqual([]);
  });

  it.each([
    ["has_email", /email address: erase them by that address on Admin, Privacy requests/],
    ["has_account", /sign-in account: erase them from their delete request/],
    ["erased", /already been erased/],
    ["not_found", /wasn't found at this charity/],
  ])("a record that is %s is not erased from here, and says where to go", async (s, words) => {
    state = s;
    const r = await eraseDonorRecordForm(C, D, { ok: false }, ticked());
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Nothing was erased/);
    expect(r.message).toMatch(words);
    expect(r.message).not.toMatch(/!/);
    expect(erased).toEqual([]);
  });
});
