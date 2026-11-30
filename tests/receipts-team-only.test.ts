/**
 * Decision 1a (Yehuda 30/11/2026): s18A receipts are approved by someone on the charity's own team. A Givezy platform
 * admin counts as an owner everywhere else, but not here, so the person who signs a list off as Givezy can't also have
 * approved it for the charity. Covers the check the receipt actions and pages use, and taking a decision back.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));

const state = vi.hoisted(() => ({
  viewer: null as null | { userId: string; isPlatformAdmin: boolean },
  team: new Map<string, string>(),
  platform: new Set<string>(),
}));

vi.mock("@/lib/auth", () => ({ getViewer: async () => state.viewer, claimedUserId: async () => null }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      const filters: Record<string, string> = {};
      const q = {
        select: () => q,
        eq(col: string, v: string) {
          filters[col] = v;
          return q;
        },
        async maybeSingle() {
          if (table === "charity_admins") {
            const role = state.team.get(`${filters.charity_id}:${filters.user_id}`);
            return { data: role ? { role } : null, error: null };
          }
          if (table === "profiles") return { data: { role: state.platform.has(filters.id) ? "platform_admin" : "donor" }, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
  }),
}));

import { GIVEZY_CANT_APPROVE, memberRole, receiptRefusal, viewerChecksReceipts } from "@/lib/charity/team";
import { refusedFor } from "@/lib/charity/permissions";

const CHARITY = "c1";
beforeEach(() => {
  state.viewer = null;
  state.team = new Map();
  state.platform = new Set();
});

describe("who approves a charity's s18A receipts", () => {
  it("someone on the team in a role that includes receipts may", async () => {
    for (const role of ["owner", "admin", "finance"]) {
      state.team.set(`${CHARITY}:u1`, role);
      state.viewer = { userId: "u1", isPlatformAdmin: false };
      expect(await receiptRefusal(CHARITY)).toBeNull();
    }
  });

  it("a Givezy admin who isn't on the team may not, and is told why", async () => {
    state.platform.add("g1");
    state.viewer = { userId: "g1", isPlatformAdmin: true };
    expect(await receiptRefusal(CHARITY)).toBe(GIVEZY_CANT_APPROVE);
    expect(await viewerChecksReceipts(CHARITY)).toEqual({ ok: false, givezy: true });
    // Everywhere else they still count as an owner.
    expect(await memberRole(CHARITY, "g1")).toBe("owner");
    expect(await memberRole(CHARITY, "g1", { teamOnly: true })).toBeNull();
  });

  it("a Givezy admin with a real place on the team is judged by that place", async () => {
    state.platform.add("g1");
    state.viewer = { userId: "g1", isPlatformAdmin: true };
    state.team.set(`${CHARITY}:g1`, "fundraiser");
    expect(await receiptRefusal(CHARITY)).toBe(refusedFor("receipts"));
    state.team.set(`${CHARITY}:g1`, "finance");
    expect(await receiptRefusal(CHARITY)).toBeNull();
  });

  it("a team role without receipts gets the usual refusal, and someone signed out is refused", async () => {
    state.team.set(`${CHARITY}:u2`, "fundraiser");
    state.viewer = { userId: "u2", isPlatformAdmin: false };
    expect(await receiptRefusal(CHARITY)).toBe(refusedFor("receipts"));
    expect(await viewerChecksReceipts(CHARITY)).toEqual({ ok: false, givezy: false });
    state.viewer = null;
    expect(await receiptRefusal(CHARITY)).toBe(refusedFor("receipts"));
  });

  it("the refusal says nothing was changed, and names no person", () => {
    expect(GIVEZY_CANT_APPROVE).toMatch(/Nothing was changed\.$/);
    expect(GIVEZY_CANT_APPROVE).not.toMatch(/!/);
  });
});
