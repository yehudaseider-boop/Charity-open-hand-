/**
 * Security check of 08/12/2026: second-step codes had only a 15-minute limit (10 tries), so steady guessing could reach
 * about 960 tries a day. Now: a daily cap per person, a limit per internet address, every wrong code in the audit log,
 * and one email to Givezy the first time an account reaches the daily cap that day.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { url }); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "1.2.3.4" }) }));
vi.mock("@/lib/auth", () => ({ signedInWithPassword: async () => false }));

const s = vi.hoisted(() => ({
  full: [] as string[],
  limitCalls: [] as { bucket: string; keys: string[]; limit: number; windowMinutes: number; forgetRefused?: boolean }[],
  readFails: false,
  forgotten: [] as string[],
  audit: [] as { action: string; details?: unknown }[],
  alerts: [] as string[],
  earlierDayLimit: false,
  codeOk: false,
}));
vi.mock("@/lib/rate-limit", () => ({
  hitRateLimit: async (bucket: string, keys: string[], limit: number, windowMinutes: number, opts?: { forgetRefused?: boolean; recorded?: string[] }) => {
    s.limitCalls.push({ bucket, keys, limit, windowMinutes, ...(opts?.forgetRefused ? { forgetRefused: true } : {}) });
    const refused = s.full.includes(bucket);
    if (!refused) opts?.recorded?.push(`${bucket}-row`);
    return refused;
  },
  forgetAttempts: async (ids: string[]) => { s.forgotten.push(...ids); },
  ipKeys: (ip: string) => [`ip:${ip}`],
}));
vi.mock("@/lib/audit", () => ({ logAudit: async (e: { action: string; details?: unknown }) => { s.audit.push(e); } }));
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async (subject: string) => { s.alerts.push(subject); return "sent"; } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const q = { select: () => q, eq: () => q, gte: () => q, limit: async () => (s.readFails ? { data: null, error: { message: "timeout" } } : { data: s.earlierDayLimit ? [{ id: 1 }] : [], error: null }) };
    return { from: () => q };
  },
}));
const FACTOR = "11111111-1111-1111-1111-111111111111";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1" } } }),
      mfa: {
        listFactors: async () => ({ data: { all: [{ id: FACTOR, factor_type: "totp", status: "verified" }] } }),
        challengeAndVerify: async () => ({ error: s.codeOk ? null : new Error("Invalid TOTP code entered") }),
      },
    },
  }),
}));

import { verifyCode } from "@/app/mfa/actions";
import { codeTryAllowed, MFA_CODE_LIMITS } from "@/lib/mfa-guard";

function form(code: string) {
  const f = new FormData();
  f.set("factorId", FACTOR);
  f.set("code", code);
  f.set("next", "/account");
  return f;
}
const redirectOf = (p: Promise<unknown>) => p.then(() => "", (e: { url?: string }) => e.url ?? String(e));

beforeEach(() => {
  s.full = [];
  s.limitCalls = [];
  s.audit = [];
  s.alerts = [];
  s.earlierDayLimit = false;
  s.readFails = false;
  s.forgotten = [];
  s.codeOk = false;
});

describe("second-step code limits", () => {
  it("checks the 15-minute limit, a daily cap per person, and a limit per internet address", async () => {
    expect(await codeTryAllowed("u1", "1.2.3.4")).toBe("ok");
    expect(s.limitCalls).toEqual([
      { bucket: "mfa-code", keys: ["user:u1"], limit: 10, windowMinutes: 15 },
      // Refused presses are forgotten, so the pause really ends and a shared address isn't kept closed.
      { bucket: "mfa-code-day", keys: ["user:u1"], limit: MFA_CODE_LIMITS.perDay, windowMinutes: 24 * 60, forgetRefused: true },
      { bucket: "mfa-code-ip", keys: ["ip:1.2.3.4"], limit: MFA_CODE_LIMITS.perAddressQuarterHour, windowMinutes: 15, forgetRefused: true },
    ]);
    expect(MFA_CODE_LIMITS.perDay).toBeLessThan(96 * 10);
  });

  it("a wrong code is written to the audit log, without the code", async () => {
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/mfa?error=code&next=%2Faccount");
    expect(s.audit).toEqual([expect.objectContaining({ action: "user.mfa_wrong_code", details: { during: "sign_in" } })]);
    expect(JSON.stringify(s.audit)).not.toContain("123456");
  });

  it("the right code is not logged as wrong", async () => {
    s.codeOk = true;
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/account");
    expect(s.audit).toEqual([]);
  });

  it("the daily cap pauses the sign-in, logs it and emails Givezy once", async () => {
    s.full = ["mfa-code-day"];
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/mfa?error=locked&next=%2Faccount");
    expect(s.audit.map((a) => a.action)).toEqual(["user.mfa_day_limit"]);
    // The refused press is given back to the 15-minute limit, so the person keeps seeing the 24-hour message.
    expect(s.forgotten).toEqual(["mfa-code-row"]);
    expect(s.alerts).toHaveLength(1);
  });

  it("no second email for the same account the same day", async () => {
    s.full = ["mfa-code-day"];
    s.earlierDayLimit = true;
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/mfa?error=locked&next=%2Faccount");
    expect(s.audit).toEqual([]);
    expect(s.alerts).toEqual([]);
  });

  it("presses while waiting 15 minutes don't count against the day", async () => {
    s.full = ["mfa-code"];
    expect(await codeTryAllowed("u1", "1.2.3.4")).toBe("wait");
    expect(s.limitCalls.map((c) => c.bucket)).toEqual(["mfa-code"]);
  });

  it("sends no email when the earlier alerts can't be read", async () => {
    s.full = ["mfa-code-day"];
    s.readFails = true;
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/mfa?error=locked&next=%2Faccount");
    expect(s.alerts).toEqual([]);
  });

  it("many accounts tried from one address are slowed down", async () => {
    s.full = ["mfa-code-ip"];
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/mfa?error=busy&next=%2Faccount");
    expect(s.audit).toEqual([]);
    // The press is taken off the day as well as the 15-minute limit.
    expect(s.forgotten).toEqual(["mfa-code-row", "mfa-code-day-row"]);
  });

  // Review 08/12/2026: the daily cap says "wrong codes", so it must count only wrong codes.
  it("a press the address limit refuses doesn't use up the day", async () => {
    s.full = ["mfa-code-ip"];
    expect(await codeTryAllowed("u1", "1.2.3.4")).toBe("wait");
    expect(s.forgotten).toContain("mfa-code-day-row");
  });

  it("a right code doesn't count towards the day", async () => {
    s.codeOk = true;
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/account");
    expect(s.forgotten).toEqual(["mfa-code-row", "mfa-code-day-row", "mfa-code-ip-row"]);
  });

  it("a wrong code still counts", async () => {
    expect(await redirectOf(verifyCode(form("123456")))).toBe("/mfa?error=code&next=%2Faccount");
    expect(s.forgotten).toEqual([]);
  });
});
