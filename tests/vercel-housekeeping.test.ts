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
    expect(housekeepingProblems({ nightlyBuild: "failed", cleanup: { off: true } })).toEqual([expect.stringMatching(/nightly build could not be started.*DEPLOY_HOOK_URL/)]);
    expect(housekeepingProblems({ nightlyBuild: "asked", cleanup: { failed: true } })).toEqual([expect.stringMatching(/could not be listed, so none were deleted/)]);
    expect(housekeepingProblems({ nightlyBuild: "asked", cleanup: { deleted: 1, failedDeletes: 2, left: 0 } })).toEqual(["2 old copies of the site could not be deleted tonight. They are tried again on the next nightly run."]);
  });

  it("the job alerts Givezy and answers 500 when something failed, and 200 with no alert when all went well", async () => {
    const alerts: string[][] = [];
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => true, alertGivezy: async (_s: string, lines: string[]) => (alerts.push(lines), "sent") }));
    // The night's sweep of donor records left with nothing (04/12/2026): fine here, see the next test for a failure.
    vi.doMock("@/lib/charity/left-over-donors", () => ({ sweepLeftOverDonors: async () => ({ removed: 0, finished: true }) }));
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
  it("tries once more when the first call gets no answer", async () => {
    let calls = 0;
    const fetcher = (async (url: string) => {
      if (url.startsWith("https://api.vercel.com/v1/integrations/deploy/")) {
        calls++;
        if (calls === 1) throw new Error("timeout");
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
