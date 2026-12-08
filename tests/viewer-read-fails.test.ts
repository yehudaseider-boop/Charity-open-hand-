/**
 * Crash check of 08/12/2026: when the signed-in person's own account couldn't be read, getViewer used to answer
 * "hasn't agreed, manages no charity", which sent a donor to the agree page and a charity's team to "not allowed".
 * Now a failed read throws, so the page shows the error screen with Try again. A missing profile row is not a failure.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { url }); } }));
vi.mock("@/lib/mfa", () => ({ requireSecondStep: async () => {} }));
vi.mock("@/lib/current-path", () => ({ currentNext: async (next: string) => next }));

type Read = { data: unknown; error: { message: string; code?: string } | null };
const s = vi.hoisted(() => ({ profile: null as unknown as Read, admins: null as unknown as Read, consent: null as unknown as Read }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getClaims: async () => ({ data: { claims: { sub: "u1", amr: [{ method: "otp" }] } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1", email: "me@x.test" } } }),
    },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const k of ["select", "eq", "limit"]) q[k] = () => q;
      q.single = async () => s.profile;
      q.maybeSingle = async () => s.consent;
      q.then = (ok: (v: Read) => unknown) => Promise.resolve(table === "charity_admins" ? s.admins : s.consent).then(ok);
      return q;
    },
  }),
}));

const { getViewer } = await import("@/lib/auth");

beforeEach(() => {
  s.profile = { data: { role: "user" }, error: null };
  s.admins = { data: [{ charity_id: "c1", charities: { id: "c1", name_en: "Meals", status: "approved" } }], error: null };
  s.consent = { data: { id: "k1" }, error: null };
});

describe("reading the signed-in person", () => {
  it("answers as before when every read works", async () => {
    expect(await getViewer()).toMatchObject({ userId: "u1", agreedToCurrentPolicy: true, managedCharityIds: ["c1"], isPlatformAdmin: false });
  });

  it("throws, rather than saying 'not agreed' or 'no charities', when a read fails", async () => {
    for (const fail of ["profile", "admins", "consent"] as const) {
      beforeEachReset();
      s[fail] = { data: null, error: { message: "timeout" } };
      await expect(getViewer()).rejects.toThrow(/Couldn't read the signed-in person's account/);
    }
  });

  it("treats a missing profile row as an ordinary donor, not a failure", async () => {
    s.profile = { data: null, error: { message: "no rows", code: "PGRST116" } };
    expect(await getViewer()).toMatchObject({ isPlatformAdmin: false, agreedToCurrentPolicy: true });
  });
});

function beforeEachReset() {
  s.profile = { data: { role: "user" }, error: null };
  s.admins = { data: [], error: null };
  s.consent = { data: { id: "k1" }, error: null };
}
