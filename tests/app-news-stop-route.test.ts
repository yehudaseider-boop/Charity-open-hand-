/**
 * POST /api/app/news-stop (store-rules check, 04/12/2026): the phone app's "Stop news and messages from this charity",
 * Turn back on and Undo (by the id an earlier answer gave; code review 04/12/2026). It says whether anything changed. Only for a donor signed in with an emailed code (a password session is refused), rate
 * limited, a bad body or unknown charity is a 400, and a failure is a plain 503 saying nothing was changed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  limited: false as boolean | "error",
  fails: false as boolean | "partly",
  now: { stop: "stop_link", changed: true, undo: "5d1b0c3e-2f4a-4b6c-8d9e-0a1b2c3d4e5f" } as { stop: string | null; changed: boolean; undo: string | null; tooLate?: true } | "gone",
  calls: [] as unknown[][],
  limits: [] as string[][],
}));
vi.mock("@/lib/rate-limit", () => ({
  hitRateLimit: async (_bucket: string, keys: string[]) => {
    state.limits.push(keys);
    if (state.limited === "error") throw new Error("limiter down");
    return state.limited;
  },
}));
vi.mock("@/lib/charity/news-opt-outs", () => ({
  NewsChangePartlySaved: class NewsChangePartlySaved extends Error {},
  setNewsStopped: async (...args: unknown[]) => {
    state.calls.push(["set", ...args]);
    if (state.fails === "partly") throw new (await import("@/lib/charity/news-opt-outs")).NewsChangePartlySaved("half");
    if (state.fails) throw new Error("database down");
    return state.now;
  },
  undoNewsChange: async (...args: unknown[]) => {
    state.calls.push(["undo", ...args]);
    if (state.fails) throw new Error("database down");
    return state.now;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: {
      getClaims: async (token: string) =>
        token === "code"
          ? { data: { claims: { sub: "u1", email: "donor@x.co", role: "authenticated", amr: [{ method: "otp" }] } }, error: null }
          : token === "password"
            ? { data: { claims: { sub: "u2", email: "pw@x.co", role: "authenticated", amr: [{ method: "password" }] } }, error: null }
            : { data: null, error: { message: "bad token" } },
    },
  }),
}));

const { POST } = await import("@/app/api/app/news-stop/route");
const ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const UNDO = "5d1b0c3e-2f4a-4b6c-8d9e-0a1b2c3d4e5f";
const call = (token: string | undefined, body: unknown) =>
  POST(new NextRequest("https://g.test/api/app/news-stop", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  state.limited = false;
  state.fails = false;
  state.now = { stop: "stop_link", changed: true, undo: UNDO };
  state.calls = [];
  state.limits = [];
});

describe("POST /api/app/news-stop", () => {
  it("stops and turns back on for the signed-in donor only, never cached, and says whether anything changed", async () => {
    let res = await call("code", { charityId: ID, stop: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, stop: "stop_link", changed: true, undo: UNDO });
    expect(res.headers.get("cache-control")).toBe("no-store");
    state.now = { stop: "checkout", changed: true, undo: UNDO };
    res = await call("code", { charityId: ID, stop: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, stop: "checkout", changed: true, undo: UNDO });
    // The charity's own block: nothing of the donor's to turn back on, and the answer says nothing changed.
    state.now = { stop: "charity", changed: false, undo: null };
    expect(await (await call("code", { charityId: ID, stop: false })).json()).toEqual({ ok: true, stop: "charity", changed: false, undo: null });
    expect(state.calls).toEqual([
      ["set", "u1", ID, true],
      ["set", "u1", ID, false],
      ["set", "u1", ID, false],
    ]);
    expect(state.limits).toEqual([["user:u1"], ["user:u1"], ["user:u1"]]);
  });

  it("Undo puts back exactly the change it names", async () => {
    state.now = { stop: "checkout", changed: true, undo: null };
    const res = await call("code", { charityId: ID, undo: UNDO });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, stop: "checkout", changed: true, undo: null });
    expect(state.calls).toEqual([["undo", "u1", ID, UNDO]]);
  });

  it("refuses a password session, a bad token and no token with 401, and changes nothing", async () => {
    for (const t of ["password", "nonsense", undefined]) {
      const res = await call(t, { charityId: ID, stop: true });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ ok: false, message: "Please sign in again." });
    }
    expect(state.calls).toEqual([]);
  });

  it("a body that isn't a charity id and a yes or no is a 400; a charity no longer on Givezy is said plainly", async () => {
    for (const body of [
      { charityId: "c1", stop: true },
      { charityId: ID, stop: "yes" },
      { charityId: ID },
      { charityId: ID, undo: "not-an-id" },
      { charityId: ID, stop: true, undo: UNDO },
      { charityId: ID, stop: true, undo: "not-an-id" },
      {},
      "not json",
      null,
    ]) {
      const res = await call("code", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).message).toBe("We couldn't tell which charity this is. Nothing was changed.");
    }
    expect(state.calls).toEqual([]);
    state.now = "gone";
    let res = await call("code", { charityId: ID, undo: UNDO });
    expect(res.status).toBe(404);
    res = await call("code", { charityId: ID, stop: true });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, message: "This charity is no longer on Givezy, so it can't send you anything. Nothing was changed." });
  });

  it("is rate limited with 429, and a limiter that fails counts as limited", async () => {
    state.limited = true;
    expect((await call("code", { charityId: ID, stop: true })).status).toBe(429);
    state.limited = "error";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call("code", { charityId: ID, stop: true });
    err.mockRestore();
    expect(res.status).toBe(429);
    expect(state.calls).toEqual([]);
  });

  it("a failed save is a plain 503 saying nothing was changed", async () => {
    state.fails = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call("code", { charityId: ID, stop: true });
    err.mockRestore();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, message: "We couldn't save that just now. Nothing was changed. Please try again." });
  });

  it("an Undo that is too late says so; a change only partly saved never says nothing was changed", async () => {
    state.now = { stop: "stop_link", changed: false, undo: null, tooLate: true };
    expect(await (await call("code", { charityId: ID, undo: UNDO })).json()).toEqual({ ok: true, stop: "stop_link", changed: false, undo: null, tooLate: true });
    state.fails = "partly";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call("code", { charityId: ID, stop: false });
    err.mockRestore();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, partial: true, message: "We couldn't finish saving that. Some of it may have been saved. Please look again in a moment." });
  });
});
