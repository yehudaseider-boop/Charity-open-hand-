/**
 * Security check of 08/12/2026, finding 9: adding a person to a charity's team gives the same answer for an address
 * with a Givezy sign-in that was never confirmed as for a new address, so the owner can't learn that someone once
 * started a sign-in with it. Also: an invitation's contact email goes when the link is used (finding 8).
 * The database, auth and audit log are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(f: T) => f }));
vi.mock("@/lib/auth", () => ({ claimedUserId: async () => null, getViewer: async () => null }));
const audits: unknown[] = [];
vi.mock("@/lib/audit", () => ({ logAudit: async (e: unknown) => void audits.push(e) }));

const state = vi.hoisted(() => ({
  profile: null as { id: string } | null,
  user: null as { email_confirmed_at: string | null } | null,
  userError: null as { message: string } | null,
  created: [] as string[],
  inserted: [] as Record<string, unknown>[],
  inviteUpdate: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        is: () => q,
        gt: () => q,
        maybeSingle: async () => {
          if (table === "charities") return { data: { status: "approved" }, error: null };
          if (table === "profiles") return { data: state.profile, error: null };
          return { data: null, error: null };
        },
        insert: async (row: Record<string, unknown>) => (state.inserted.push(row), { error: null }),
        update: (patch: Record<string, unknown>) => ((state.inviteUpdate = patch), q),
        then: (resolve: (v: unknown) => void) => resolve({ data: [{ id: "inv1" }], error: null }),
      };
      return q;
    },
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: state.user }, error: state.userError }),
        createUser: async ({ email }: { email: string }) => (state.created.push(email), { data: { user: { id: "new-user" } }, error: null }),
      },
    },
  }),
}));

const { addMember } = await import("@/lib/charity/team");
const { claimInvite, INVITE_EMAIL_REMOVED } = await import("@/lib/charity/invites");

beforeEach(() => {
  state.profile = null;
  state.user = null;
  state.userError = null;
  state.created = [];
  state.inserted = [];
  state.inviteUpdate = null;
  audits.length = 0;
});

describe("adding a person whose Givezy sign-in was never confirmed", () => {
  it("gets the same answer as a new address: added, and nothing says a sign-in existed", async () => {
    const fresh = await addMember("c1", "owner1", "New@Example.co.za");
    state.inserted = [];
    state.profile = { id: "old-user" };
    state.user = { email_confirmed_at: null };
    const unconfirmed = await addMember("c1", "owner1", "Old@Example.co.za");
    expect(fresh).toEqual({ ok: true, userId: "new-user", email: "new@example.co.za", already: false });
    expect(unconfirmed).toEqual({ ok: true, userId: "old-user", email: "old@example.co.za", already: false });
    // Added to the team; the sign-in itself is not confirmed here (they still sign in with the emailed code).
    expect(state.inserted).toEqual([{ charity_id: "c1", user_id: "old-user", role: "admin" }]);
    expect(state.created).toEqual(["new@example.co.za"]);
  });

  it("a confirmed sign-in is added as before", async () => {
    state.profile = { id: "u2" };
    state.user = { email_confirmed_at: "2026-12-01T10:00:00Z" };
    expect(await addMember("c1", "owner1", "u2@example.co.za")).toMatchObject({ ok: true, userId: "u2", already: false });
  });

  it("a failed read of the sign-in changes nothing and says so plainly", async () => {
    state.profile = { id: "u3" };
    state.userError = { message: "down" };
    const r = await addMember("c1", "owner1", "u3@example.co.za");
    expect(r).toEqual({ ok: false, message: "We couldn't add that person just now. Please try again in a minute. Nothing was changed." });
    expect(state.inserted).toEqual([]);
  });
});

describe("using an invitation link", () => {
  it("removes the invited contact's email at the same moment", async () => {
    const token = "a".repeat(43);
    expect(await claimInvite(token, "u1", "c1")).toBe(true);
    expect(state.inviteUpdate).toMatchObject({ used_by: "u1", charity_id: "c1", contact_email: INVITE_EMAIL_REMOVED });
    expect(INVITE_EMAIL_REMOVED).toMatch(/@erased\.invalid$/);
  });
});
