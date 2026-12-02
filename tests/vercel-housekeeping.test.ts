/**
 * The nightly build and the cleanup of old copies on the hosting (02/12/2026, Yehuda: "only keep the previous 2 and
 * the new build"). The rule never deletes the newest 3 finished production copies, the one running, or anything still
 * building; previews go only once 2 days old.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { deploymentsToDelete, runVercelHousekeeping, type Deployment } from "@/lib/ops/vercel-housekeeping";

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
