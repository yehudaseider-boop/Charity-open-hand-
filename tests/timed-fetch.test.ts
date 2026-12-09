/**
 * Every Supabase call has a time limit (break-it pass 09/12/2026): a hanging database ends in an error the page
 * handles, never a page that waits for minutes.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { resetSupabaseHealth, SUPABASE_TIME_LIMIT_MS, timedFetch, withinTime } from "@/lib/supabase/timed-fetch";

beforeEach(() => resetSupabaseHealth());

/** A fetch that never answers, ending only when its signal does. */
const hangs: typeof fetch = (_input, init) =>
  new Promise((_ok, bad) => {
    init?.signal?.addEventListener("abort", () => bad(init.signal?.reason));
  });

describe("Supabase calls with a time limit", () => {
  it("gives up on a call that never answers, as a stopped call (so the database client doesn't retry it)", async () => {
    const t = Date.now();
    const e = await timedFetch(50, hangs)("http://db.invalid").catch((x: unknown) => x);
    expect((e as Error).name).toBe("AbortError");
    expect(Date.now() - t).toBeLessThan(2_000);
  });

  it("gives up even when the fetch underneath ignores the signal (as Next.js's cached fetch can)", async () => {
    const deaf: typeof fetch = () => new Promise(() => {});
    const t = Date.now();
    const e = await timedFetch(50, deaf)("http://db.invalid").catch((x: unknown) => x);
    expect((e as Error).name).toBe("AbortError");
    expect(Date.now() - t).toBeLessThan(2_000);
  });

  it("still ends early when the caller's own signal ends first", async () => {
    const own = new AbortController();
    const call = timedFetch(60_000, hangs)("http://db.invalid", { signal: own.signal });
    own.abort(new Error("caller stopped"));
    await expect(call).rejects.toThrow("caller stopped");
  });

  it("passes an answer straight through, with the rest of the request unchanged", async () => {
    let seen: RequestInit | undefined;
    const answers: typeof fetch = async (_i, init) => ((seen = init), new Response("ok"));
    const r = await timedFetch(1_000, answers)("http://db.invalid", { method: "POST", headers: { a: "b" } });
    expect(await r.text()).toBe("ok");
    expect(seen?.method).toBe("POST");
    expect(seen?.headers).toEqual({ a: "b" });
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
  });

  it("after one call runs out of time, the next ones get a short limit until one answers", async () => {
    let clock = 1_000_000;
    const now = () => clock;
    // Hangs until its limit, or answers at once.
    let answer = false;
    const probe: typeof fetch = (_i, init) =>
      new Promise((ok, bad) => {
        init?.signal?.addEventListener("abort", () => bad(init.signal?.reason));
        if (answer) ok(new Response("ok"));
      });
    await expect(timedFetch(200, probe, now)("http://db.invalid")).rejects.toBeDefined();
    // Unwell: a call that would get 60 seconds gets the short limit instead.
    const t = Date.now();
    await expect(timedFetch(60_000, probe, now)("http://db.invalid")).rejects.toBeDefined();
    expect(Date.now() - t).toBeLessThan(SUPABASE_TIME_LIMIT_MS.unwell + 1_000);
    // One answer and it is well again.
    answer = true;
    await timedFetch(60_000, probe, now)("http://db.invalid");
    answer = false;
    const own = new AbortController();
    const call = timedFetch(60_000, probe, now)("http://db.invalid", { signal: own.signal });
    setTimeout(() => own.abort(new Error("stop")), SUPABASE_TIME_LIMIT_MS.unwell + 300);
    await expect(call).rejects.toThrow("stop");
    // Unwell again, then forgotten after a while on its own.
    await expect(timedFetch(100, probe, now)("http://db.invalid")).rejects.toBeDefined();
    clock += SUPABASE_TIME_LIMIT_MS.unwellFor + 1;
    const later = new AbortController();
    const slow = timedFetch(60_000, probe, now)("http://db.invalid", { signal: later.signal });
    setTimeout(() => later.abort(new Error("full limit again")), SUPABASE_TIME_LIMIT_MS.unwell + 300);
    await expect(slow).rejects.toThrow("full limit again");
  }, 15_000);
});

describe("a sign-in call with a time limit (it retries on its own for up to 30 seconds)", () => {
  it("gives up as a stopped call, and a late failure is never unhandled", async () => {
    let fail: (e: Error) => void = () => {};
    const work = new Promise<string>((_ok, bad) => (fail = bad));
    const e = await withinTime(work, 50).catch((x: unknown) => x);
    expect((e as Error).name).toBe("AbortError");
    fail(new Error("late"));
    await new Promise((r) => setTimeout(r, 10));
  });

  it("passes an answer straight through", async () => {
    expect(await withinTime(Promise.resolve("ok"), 1_000)).toBe("ok");
  });
});
