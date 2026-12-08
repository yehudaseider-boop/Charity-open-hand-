/**
 * Real-person test of the new-charity journey (02/12/2026): setting up an authenticator, a mistyped code threw the
 * scanned key away. The page went back to "Set up", and the next press removed the half-set-up authenticator and made
 * a new one, so the key already in the person's app stopped working. Now a wrong code keeps the same key (the page
 * keeps showing the same QR code), says what to do in plain words, and lets them try again. A fresh key is made only
 * when they ask for one, or when the half-set-up one is gone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { url }); } }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/auth", () => ({ signedInWithPassword: async () => false }));
const limited = vi.hoisted(() => ({ on: false }));
// Only the 15-minute limit per person here; the daily cap and the per-address limit are in mfa-guard.test.ts.
vi.mock("@/lib/rate-limit", () => ({ hitRateLimit: async (bucket: string) => limited.on && bucket === "mfa-code", ipKeys: () => ["ip:x"], forgetAttempts: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async () => "skipped" }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const FACTOR = "11111111-1111-1111-1111-111111111111";
const mfa = vi.hoisted(() => ({
  factors: [] as { id: string; factor_type: string; status: string }[],
  calls: [] as string[],
  codeOk: false,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1" } } }),
      mfa: {
        listFactors: async () => ({ data: { all: mfa.factors, totp: mfa.factors.filter((f) => f.status === "verified") } }),
        unenroll: async ({ factorId }: { factorId: string }) => {
          mfa.calls.push(`unenroll ${factorId}`);
          mfa.factors = mfa.factors.filter((f) => f.id !== factorId);
          return { error: null };
        },
        enroll: async () => {
          mfa.calls.push("enroll");
          return { data: { id: FACTOR, totp: { qr_code: "data:qr", secret: "SECRET" } }, error: null };
        },
        challengeAndVerify: async ({ factorId }: { factorId: string }) => {
          mfa.calls.push(`verify ${factorId}`);
          if (!mfa.codeOk) return { error: new Error("Invalid TOTP code entered") };
          mfa.factors = mfa.factors.map((f) => (f.id === factorId ? { ...f, status: "verified" } : f));
          return { error: null };
        },
      },
    },
  }),
}));

const { confirmEnrol } = await import("@/app/mfa/actions");
const { WRONG_SETUP_CODE } = await import("@/lib/mfa-messages");

const form = (code: string, factorId = FACTOR) => {
  const f = new FormData();
  f.set("factorId", factorId);
  f.set("code", code);
  f.set("next", "/charity-admin");
  return f;
};

beforeEach(() => {
  mfa.factors = [{ id: FACTOR, factor_type: "totp", status: "unverified" }];
  mfa.calls = [];
  mfa.codeOk = false;
  limited.on = false;
});

describe("authenticator set-up: a wrong code", () => {
  it("keeps the same half-set-up authenticator and says what to do, without a redirect", async () => {
    const r = await confirmEnrol(form("123456"));
    expect(r).toEqual({ error: WRONG_SETUP_CODE });
    expect(WRONG_SETUP_CODE).toMatch(/That code didn't work\. Check the time on your phone/);
    // Nothing removed, nothing new made: the key in the person's app still works.
    expect(mfa.calls).toEqual([`verify ${FACTOR}`]);
    expect(mfa.factors).toEqual([{ id: FACTOR, factor_type: "totp", status: "unverified" }]);
  });

  it("a code that isn't six digits gets the same plain words, and nothing is checked or removed", async () => {
    expect(await confirmEnrol(form("12a"))).toEqual({ error: WRONG_SETUP_CODE });
    expect(mfa.calls).toEqual([]);
  });

  it("then the right code finishes the same set-up", async () => {
    await confirmEnrol(form("111111"));
    mfa.codeOk = true;
    await expect(confirmEnrol(form("222 222"))).rejects.toMatchObject({ url: "/charity-admin" });
    expect(mfa.calls).toEqual([`verify ${FACTOR}`, `verify ${FACTOR}`]);
    expect(mfa.factors[0].status).toBe("verified");
  });

  it("too many tries says so and keeps the key", async () => {
    limited.on = true;
    const r = await confirmEnrol(form("123456"));
    expect(r.error).toMatch(/Too many tries/);
    expect(r.expired).toBeUndefined();
    expect(mfa.calls).toEqual([]);
  });

  it("a half-set-up authenticator that is gone asks for a fresh key, in plain words", async () => {
    mfa.factors = [];
    const r = await confirmEnrol(form("123456"));
    expect(r.expired).toBe(true);
    expect(r.error).toMatch(/new key/);
    expect(mfa.calls).toEqual([]);
  });
});
