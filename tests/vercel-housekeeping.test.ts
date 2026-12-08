/**
 * The nightly build and the cleanup of old copies on the hosting (02/12/2026, Yehuda: "only keep the previous 2 and
 * the new build"). The rule never deletes the newest 3 finished production copies, the one running, or anything still
 * building; previews go only once 2 days old.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { deploymentsToDelete, housekeepingProblems, runVercelHousekeeping, type Deployment } from "@/lib/ops/vercel-housekeeping";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
const prod = (uid: string, daysAgo: number, state = "READY"): Deployment => ({ uid, created: NOW - daysAgo * DAY, readyState: state, target: "production" });

describe("which old copies are deleted", () => {
  it("keeps the newest 3 finished production copies and deletes the older ones", () => {
    const list = [prod("a", 1), prod("b", 2), prod("c", 3), prod("d", 4), prod("e", 5)];
    expect(deploymentsToDelete(list, { now: NOW })).toEqual(["d", "e"]);
  });

  it("never deletes the running copy, one still building, or anything when fewer than 3 are finished", () => {
    const list = [prod("new", 0, "BUILDING"), prod("a", 1), prod("b", 2), prod("c", 3), prod("live", 9), prod("old", 10, "ERROR")];
    expect(deploymentsToDelete(list, { now: NOW, liveId: "live" })).toEqual(["old"]);
    expect(deploymentsToDelete([prod("a", 1), prod("b", 2), prod("x", 3, "ERROR")], { now: NOW })).toEqual([]);
  });

  it("deletes skipped and failed builds, and previews once 2 days old", () => {
    const list: Deployment[] = [
      prod("a", 1), prod("b", 2), prod("c", 3), prod("skipped", 0.5, "CANCELED"),
      { uid: "pv-new", created: NOW - DAY, readyState: "READY", target: null },
      { uid: "pv-old", created: NOW - 3 * DAY, readyState: "READY", target: null },
    ];
    expect(deploymentsToDelete(list, { now: NOW }).sort()).toEqual(["pv-old", "skipped"]);
  });
});

describe("the nightly job", () => {
  const env = { DEPLOY_HOOK_URL: "https://api.vercel.com/v1/integrations/deploy/prj/abc", VERCEL_API_TOKEN: "t", VERCEL_TEAM_ID: "team_1", VERCEL_PROJECT_ID: "prj_1", VERCEL_DEPLOYMENT_ID: "a" };

  it("asks for the nightly build, then deletes all but the newest 3", async () => {
    const now = Date.now();
    const deployments = ["a", "b", "c", "d"].map((uid, i) => ({ uid, created: now - (i + 1) * DAY, readyState: "READY", target: "production" }));
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(url).split("?")[0]}`);
      if (String(url).includes("/v6/deployments")) return Response.json({ deployments, pagination: { next: null } });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const result = await runVercelHousekeeping(env, Date.now() + 30_000, fetcher);
    expect(result).toEqual({ nightlyBuild: "asked", cleanup: { deleted: 1, failedDeletes: 0, left: 0 } });
    expect(calls).toEqual([
      "POST https://api.vercel.com/v1/integrations/deploy/prj/abc",
      "GET https://api.vercel.com/v6/deployments",
      "DELETE https://api.vercel.com/v13/deployments/d",
    ]);
  });

  it("is off without its settings, and a failed list deletes nothing", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 500 })) as unknown as typeof fetch;
    expect(await runVercelHousekeeping({}, Date.now() + 30_000, fetcher)).toEqual({ nightlyBuild: "off", cleanup: { off: true } });
    expect(fetcher).not.toHaveBeenCalled();
    const r = await runVercelHousekeeping({ ...env, DEPLOY_HOOK_URL: "" }, Date.now() + 30_000, fetcher);
    expect(r).toEqual({ nightlyBuild: "off", cleanup: { failed: true } });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("deletes nothing when the hosting doesn't say which copy is live, and says so (security check 08/12/2026)", async () => {
    // After a rollback the live copy can be older than the newest three; without its id it could be deleted.
    const fetcher = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof fetch;
    const r = await runVercelHousekeeping({ ...env, DEPLOY_HOOK_URL: "", VERCEL_DEPLOYMENT_ID: "" }, Date.now() + 30_000, fetcher);
    expect(r).toEqual({ nightlyBuild: "off", cleanup: { noLiveId: true } });
    expect(fetcher).not.toHaveBeenCalled();
    expect(housekeepingProblems(r).join(" ")).toMatch(/deleted nothing.*VERCEL_DEPLOYMENT_ID/);
  });

  it("only calls a hook on the hosting's own address", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof fetch;
    const r = await runVercelHousekeeping({ DEPLOY_HOOK_URL: "https://evil.example/hook" }, Date.now() + 30_000, fetcher);
    expect(r.nightlyBuild).toBe("off");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("telling Givezy when the night went wrong (review 03/12/2026)", () => {
  it("names a build that couldn't be started, a clean-up that couldn't list, and copies that couldn't be deleted", () => {
    expect(housekeepingProblems({ nightlyBuild: "asked", cleanup: { deleted: 2, failedDeletes: 0, left: 0 } })).toEqual([]);
    expect(housekeepingProblems({ nightlyBuild: "off", cleanup: { off: true } })).toEqual([]);
    expect(housekeepingProblems({ nightlyBuild: "failed", cleanup: { off: true } })).toEqual([expect.stringMatching(/nightly build was not started: the deploy hook said no.*DEPLOY_HOOK_URL/)]);
    expect(housekeepingProblems({ nightlyBuild: "asked", cleanup: { failed: true } })).toEqual([expect.stringMatching(/could not be listed, so none were deleted/)]);
    expect(housekeepingProblems({ nightlyBuild: "asked", cleanup: { deleted: 1, failedDeletes: 2, left: 0 } })).toEqual(["2 old copies of the site could not be deleted tonight. They are tried again at the next night's clean-up."]);
  });

  it("the job alerts Givezy and answers 500 when something failed, and 200 with no alert when all went well", async () => {
    const alerts: string[][] = [];
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => true, alertGivezy: async (_s: string, lines: string[]) => (alerts.push(lines), "sent") }));
    // The night's sweep of donor records left with nothing (04/12/2026): fine here, see the next test for a failure.
    vi.doMock("@/lib/charity/left-over-donors", () => ({ sweepLeftOverDonors: async () => ({ removed: 0, finished: true }) }));
    vi.doMock("@/lib/charity/empty-proof-sweep", () => ({ sweepEmptyProofs: async () => ({ charities: 0, proofsRemoved: 0, failed: 0, finished: true }), proofSweepProblem: () => null }));
    vi.doMock("@/lib/charity/journey-picture-sweep", () => ({ sweepJourneyPictures: async () => ({ charities: 0, picturesRemoved: 0, keptMaybeSent: 0, failed: 0, finished: true }), pictureSweepProblem: () => null }));
    vi.doMock("@/lib/charity/invite-sweep", () => ({ sweepExpiredInvites: async () => ({ removed: 0, finished: true }), inviteSweepProblem: () => null }));
    vi.stubEnv("DEPLOY_HOOK_URL", "https://api.vercel.com/v1/integrations/deploy/prj/abc");
    vi.stubEnv("VERCEL_API_TOKEN", "");
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response("no", { status: 500 })) as typeof fetch;
    try {
      const { GET } = await import("@/app/api/jobs/nightly/route");
      const bad = await GET(new Request("https://x.test/api/jobs/nightly") as never);
      expect(bad.status).toBe(500);
      expect(alerts).toHaveLength(1);
      globalThis.fetch = (async () => new Response("ok", { status: 201 })) as typeof fetch;
      const good = await GET(new Request("https://x.test/api/jobs/nightly") as never);
      expect(good.status).toBe(200);
      expect(alerts).toHaveLength(1);
    } finally {
      globalThis.fetch = real;
      vi.unstubAllEnvs();
    }
  });

  it("the night's sweep of left-over donor records runs first; if it fails, Givezy hears and the build and clean-up still run", async () => {
    vi.resetModules();
    const alerts: string[][] = [];
    let sweptBy = 0;
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => true, alertGivezy: async (_s: string, lines: string[]) => (alerts.push(lines), "sent") }));
    vi.doMock("@/lib/charity/left-over-donors", () => ({
      sweepLeftOverDonors: async (deadline: number) => {
        sweptBy = deadline - Date.now();
        throw new Error("database down");
      },
    }));
    vi.doMock("@/lib/charity/empty-proof-sweep", () => ({ sweepEmptyProofs: async () => ({ charities: 0, proofsRemoved: 0, failed: 0, finished: true }), proofSweepProblem: () => null }));
    vi.doMock("@/lib/charity/journey-picture-sweep", () => ({ sweepJourneyPictures: async () => ({ charities: 0, picturesRemoved: 0, keptMaybeSent: 0, failed: 0, finished: true }), pictureSweepProblem: () => null }));
    vi.doMock("@/lib/charity/invite-sweep", () => ({ sweepExpiredInvites: async () => ({ removed: 0, finished: true }), inviteSweepProblem: () => null }));
    vi.stubEnv("DEPLOY_HOOK_URL", "https://api.vercel.com/v1/integrations/deploy/prj/abc");
    vi.stubEnv("VERCEL_API_TOKEN", "");
    const real = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (u: string) => (asked.push(String(u)), new Response("ok", { status: 201 }))) as typeof fetch;
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { GET } = await import("@/app/api/jobs/nightly/route");
      const res = await GET(new Request("https://x.test/api/jobs/nightly") as never);
      expect(res.status).toBe(500);
      expect(asked).toEqual(["https://api.vercel.com/v1/integrations/deploy/prj/abc"]);
      expect(alerts).toEqual([[expect.stringMatching(/^Donor records left with nothing .* could not be checked tonight/)]]);
      expect((await res.json()).leftOverDonors).toEqual({ failed: true });
      // At most 15 seconds of the night's minute.
      expect(sweptBy).toBeGreaterThan(14_000);
      expect(sweptBy).toBeLessThanOrEqual(15_000);
    } finally {
      globalThis.fetch = real;
      vi.unstubAllEnvs();
    }
  });
});

describe("the nightly build's deploy hook (07/12/2026)", () => {
  it("tries once more when the first call could not connect at all", async () => {
    let calls = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = (async (url: string) => {
      if (url.startsWith("https://api.vercel.com/v1/integrations/deploy/")) {
        calls++;
        if (calls === 1) throw new TypeError("fetch failed");
        return new Response("{}", { status: 201 });
      }
      return new Response("{}", { status: 500 });
    }) as unknown as typeof fetch;
    const r = await runVercelHousekeeping({ DEPLOY_HOOK_URL: "https://api.vercel.com/v1/integrations/deploy/prj_x/abc" }, Date.now() + 30_000, fetcher);
    expect(calls).toBe(2);
    expect(r.nightlyBuild).toBe("asked");
  });
  it("does not try again when the hook said no", async () => {
    let calls = 0;
    const fetcher = (async () => (calls++, new Response("no", { status: 404 }))) as unknown as typeof fetch;
    const r = await runVercelHousekeeping({ DEPLOY_HOOK_URL: "https://api.vercel.com/v1/integrations/deploy/prj_x/abc" }, Date.now() + 30_000, fetcher);
    expect(calls).toBe(1);
    expect(r.nightlyBuild).toBe("failed");
  });
});

describe("a night that runs out of time is not mistaken for a clean one (review 07/12/2026)", () => {
  const env = { DEPLOY_HOOK_URL: "https://api.vercel.com/v1/integrations/deploy/prj/abc", VERCEL_API_TOKEN: "t", VERCEL_TEAM_ID: "team_1", VERCEL_PROJECT_ID: "prj_1", VERCEL_DEPLOYMENT_ID: "live" };
  const timeout = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

  it("a hook call that timed out is not tried again, and is reported as asked but not confirmed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let hookCalls = 0;
    const fetcher = (async (url: string) => {
      if (url.includes("/integrations/deploy/")) {
        hookCalls++;
        throw timeout();
      }
      return new Response("{}", { status: 500 });
    }) as unknown as typeof fetch;
    const r = await runVercelHousekeeping({ DEPLOY_HOOK_URL: env.DEPLOY_HOOK_URL }, Date.now() + 30_000, fetcher);
    expect(hookCalls).toBe(1);
    expect(r.nightlyBuild).toBe("unconfirmed");
    const [line] = housekeepingProblems(r);
    expect(line).toMatch(/asked for, but the hosting didn't answer in time, so it may or may not have started/);
    expect(line).not.toMatch(/could not be started|was not started/);
  });

  it("when the deadline has passed before the first list, the clean-up says it was not reached and Givezy is told", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn(async () => new Response("{}", { status: 201 })) as unknown as typeof fetch;
    const r = await runVercelHousekeeping(env, Date.now() - 1, fetcher);
    expect(r.cleanup).toEqual({ notReached: true });
    // Only the hook was called: no list, no deletes.
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(housekeepingProblems(r)).toEqual([expect.stringMatching(/^The 02:45 clean-up of old copies of the site ran out of time before it could list them/)]);
  });

  it("the hook never uses up the clean-up's share: its time limit stops 15 seconds before the deadline", async () => {
    const limits: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => (limits.push(ms), real(ms)));
    try {
      const fetcher = (async (url: string) =>
        url.includes("/v6/deployments") ? Response.json({ deployments: [], pagination: { next: null } }) : new Response("{}", { status: 201 })) as unknown as typeof fetch;
      const r = await runVercelHousekeeping(env, Date.now() + 25_000, fetcher);
      expect(r).toEqual({ nightlyBuild: "asked", cleanup: { deleted: 0, failedDeletes: 0, left: 0 } });
      // The hook gets about 10 seconds (25 less the clean-up's 15), not 20; the list never more than what is left.
      expect(limits[0]).toBeGreaterThan(9_000);
      expect(limits[0]).toBeLessThanOrEqual(10_000);
      expect(limits[1]).toBeLessThanOrEqual(25_000);
    } finally {
      spy.mockRestore();
    }
  });

  it("a list cut short by the deadline deletes what it can and is reported, not passed as a clean night", async () => {
    const now = Date.now();
    const deployments = ["a", "b", "c", "d"].map((uid, i) => ({ uid, created: now - (i + 1) * DAY, readyState: "READY", target: "production" }));
    let clock = now;
    const dateSpy = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      const fetcher = (async (url: string) => {
        if (url.includes("/v6/deployments")) {
          // The first page takes the rest of the night: there are more pages, but no time to read them.
          clock = now + 9_000;
          return Response.json({ deployments, pagination: { next: now - 5 * DAY } });
        }
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch;
      const r = await runVercelHousekeeping({ ...env, DEPLOY_HOOK_URL: "" }, now + 10_000, fetcher);
      expect(r.cleanup).toEqual({ deleted: 0, failedDeletes: 0, left: 1, cutShort: true });
      expect(housekeepingProblems(r)).toEqual([expect.stringMatching(/didn't get to the end of the list of old copies.*None were deleted tonight/)]);
    } finally {
      dateSpy.mockRestore();
    }
  });

  it("copies left because time ran out during the deletes are reported too", () => {
    expect(housekeepingProblems({ nightlyBuild: "asked", cleanup: { deleted: 2, failedDeletes: 0, left: 3 } })).toEqual([
      "The 02:45 clean-up ran out of time before it could delete 3 old copies of the site. 2 were deleted tonight. They stay (stored at a cost) until the next night's clean-up, which carries on.",
    ]);
    expect(housekeepingProblems({ nightlyBuild: "asked", cleanup: { deleted: 0, failedDeletes: 0, left: 101 } })[0]).toContain("None were deleted tonight.");
  });
});

describe("the clean-up in its own run (08/12/2026: 101 copies waiting, none deleted inside the nightly job)", () => {
  const env = { DEPLOY_HOOK_URL: "https://api.vercel.com/v1/integrations/deploy/prj/abc", VERCEL_API_TOKEN: "t", VERCEL_TEAM_ID: "team_1", VERCEL_PROJECT_ID: "prj_1", VERCEL_DEPLOYMENT_ID: "a" };
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ uid: `d${i}`, created: Date.now() - (i + 1) * DAY, readyState: "READY", target: "production" }));

  it("the nightly job asks only for the build, and says the clean-up is done elsewhere", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => (calls.push(`${init?.method ?? "GET"} ${String(url).split("?")[0]}`), new Response(null, { status: 200 }))) as unknown as typeof fetch;
    const r = await runVercelHousekeeping(env, Date.now() + 30_000, fetcher, { build: true, cleanup: false });
    expect(r).toEqual({ nightlyBuild: "asked", cleanup: { elsewhere: true } });
    expect(calls).toEqual(["POST https://api.vercel.com/v1/integrations/deploy/prj/abc"]);
    expect(housekeepingProblems(r)).toEqual([]);
  });

  it("the clean-up run never calls the build hook, and deletes a few at a time until the list is done", async () => {
    let inFlight = 0;
    let most = 0;
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(url).split("?")[0]}`);
      if (String(url).includes("/v6/deployments")) return Response.json({ deployments: many(15), pagination: { next: null } });
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const r = await runVercelHousekeeping(env, Date.now() + 30_000, fetcher, { build: false, cleanup: true });
    expect(r).toEqual({ nightlyBuild: "off", cleanup: { deleted: 12, failedDeletes: 0, left: 0 } });
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
  });

  it("stops for the night when the hosting says slow down; the rest wait", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v6/deployments")) return Response.json({ deployments: many(15), pagination: { next: null } });
      return new Response(null, { status: 429 });
    }) as unknown as typeof fetch;
    const r = await runVercelHousekeeping(env, Date.now() + 30_000, fetcher, { build: false, cleanup: true });
    // Not "failed": the hosting only asked us to wait, so all 12 wait for the next night, and the alert says why.
    expect(r.cleanup).toEqual({ deleted: 0, failedDeletes: 0, left: 12, slowedDown: true });
    expect(housekeepingProblems(r)).toEqual(["The hosting asked the 02:45 clean-up to slow down. None were deleted tonight. The other 12 old copies of the site stay (stored at a cost) until the next night's clean-up, which carries on."]);
  });

  it("a copy already gone (404) counts as deleted, and each delete is written to the log first", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v6/deployments")) return Response.json({ deployments: many(5), pagination: { next: null } });
      return new Response(null, { status: String(url).includes("/d3?") ? 404 : 200 });
    }) as unknown as typeof fetch;
    const r = await runVercelHousekeeping(env, Date.now() + 30_000, fetcher, { build: false, cleanup: true });
    expect(r.cleanup).toEqual({ deleted: 2, failedDeletes: 0, left: 0 });
    expect(log.mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([["[nightly-cleanup] deleting", "d3", "production"], ["[nightly-cleanup] deleting", "d4", "production"]]);
    log.mockRestore();
  });
});

describe("the two scheduled runs (08/12/2026)", () => {
  const sweepsFine = () => {
    vi.doMock("@/lib/charity/left-over-donors", () => ({ sweepLeftOverDonors: async () => ({ removed: 0, finished: true }) }));
    vi.doMock("@/lib/charity/empty-proof-sweep", () => ({ sweepEmptyProofs: async () => ({ charities: 0, proofsRemoved: 0, failed: 0, finished: true }), proofSweepProblem: () => null }));
    vi.doMock("@/lib/charity/journey-picture-sweep", () => ({ sweepJourneyPictures: async () => ({ charities: 0, picturesRemoved: 0, keptMaybeSent: 0, failed: 0, finished: true }), pictureSweepProblem: () => null }));
    vi.doMock("@/lib/charity/invite-sweep", () => ({ sweepExpiredInvites: async () => ({ removed: 0, finished: true }), inviteSweepProblem: () => null }));
  };
  const withEverything = () => {
    vi.stubEnv("DEPLOY_HOOK_URL", "https://api.vercel.com/v1/integrations/deploy/prj/abc");
    vi.stubEnv("VERCEL_API_TOKEN", "t");
    vi.stubEnv("VERCEL_TEAM_ID", "team_1");
    vi.stubEnv("VERCEL_PROJECT_ID", "prj_1");
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_live");
  };
  const recording = (asked: string[]) =>
    (async (u: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${String(u).split("?")[0]}`);
      return String(u).includes("/v6/deployments") ? Response.json({ deployments: [], pagination: { next: null } }) : new Response("ok", { status: 201 });
    }) as typeof fetch;

  it("02:30 asks only for the build, even with the clean-up's settings there; 02:45 only cleans up", async () => {
    vi.resetModules();
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => true, alertGivezy: async () => "sent" }));
    sweepsFine();
    withEverything();
    const real = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = recording(asked);
    try {
      const nightly = await (await import("@/app/api/jobs/nightly/route")).GET(new Request("https://x.test/api/jobs/nightly") as never);
      expect(nightly.status).toBe(200);
      expect((await nightly.json()).cleanup).toEqual({ elsewhere: true });
      expect(asked).toEqual(["POST https://api.vercel.com/v1/integrations/deploy/prj/abc"]);
      asked.length = 0;
      const cleanup = await (await import("@/app/api/jobs/nightly-cleanup/route")).GET(new Request("https://x.test/api/jobs/nightly-cleanup") as never);
      expect(cleanup.status).toBe(200);
      expect(asked).toEqual(["GET https://api.vercel.com/v6/deployments"]);
    } finally {
      globalThis.fetch = real;
      vi.unstubAllEnvs();
    }
  });

  it("the 02:45 clean-up is off without its key, and refuses a wrong one", async () => {
    vi.resetModules();
    let allowed: boolean | null = null;
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => allowed, alertGivezy: async () => "sent" }));
    const { GET } = await import("@/app/api/jobs/nightly-cleanup/route");
    expect((await GET(new Request("https://x.test/api/jobs/nightly-cleanup") as never)).status).toBe(503);
    allowed = false;
    expect((await GET(new Request("https://x.test/api/jobs/nightly-cleanup") as never)).status).toBe(401);
  });
});
