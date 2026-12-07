import "server-only";

/**
 * The test site's nightly housekeeping on the hosting (02/12/2026, Yehuda: "only keep the previous 2 and the new build"
 * and "deploy plus once a night"; builds and stored copies were most of the hosting bill).
 *
 * 1. The nightly build: calls the project's deploy hook (DEPLOY_HOOK_URL, made in the hosting's Settings, Git, Deploy
 *    Hooks). The build rule (scripts/vercel-ignore-build.sh) builds at this hour only when code changed.
 * 2. Old copies: deletes every deployment of this project except the newest 3 finished production ones and the one
 *    running this job, never one still building, and a preview only once it is 2 days old. Needs VERCEL_API_TOKEN
 *    (a token for the givezy team) and VERCEL_TEAM_ID. The code itself is kept in GitHub; a deleted copy can be built
 *    again from it.
 *
 * Both are off until their settings are there, and a failure never stops the other.
 */

export const KEEP_PRODUCTION = 3;
const PREVIEW_MIN_AGE_MS = 2 * 24 * 60 * 60 * 1000;
const API = "https://api.vercel.com";

export type Deployment = { uid: string; created: number; state?: string; readyState?: string; target?: string | null };

const stateOf = (d: Deployment) => (d.readyState ?? d.state ?? "").toUpperCase();
/** Only finished deployments are ever deleted: never one queued, building or starting. */
const FINISHED = new Set(["READY", "ERROR", "CANCELED"]);

/** Which deployments to delete. Pure, so the rule is tested without the hosting. */
export function deploymentsToDelete(list: Deployment[], opts: { liveId?: string | null; now: number; keep?: number }): string[] {
  const keep = opts.keep ?? KEEP_PRODUCTION;
  const kept = new Set(
    list
      .filter((d) => d.target === "production" && stateOf(d) === "READY")
      .sort((a, b) => b.created - a.created)
      .slice(0, keep)
      .map((d) => d.uid),
  );
  // Nothing is deleted until there are enough finished production copies to keep (a new project, or the first nights).
  if (kept.size < keep) return [];
  if (opts.liveId) kept.add(opts.liveId);
  return list
    .filter((d) => !kept.has(d.uid) && FINISHED.has(stateOf(d)))
    .filter((d) => d.target === "production" || opts.now - d.created >= PREVIEW_MIN_AGE_MS)
    .map((d) => d.uid);
}

export type HousekeepingResult = {
  nightlyBuild: "asked" | "off" | "failed";
  cleanup: { off: true } | { failed: true } | { deleted: number; failedDeletes: number; left: number };
};

type Env = Record<string, string | undefined>;

/** The nightly build and the cleanup, each within the time given (ms since epoch). */
export async function runVercelHousekeeping(env: Env, deadline: number, fetcher: typeof fetch = fetch): Promise<HousekeepingResult> {
  let nightlyBuild: HousekeepingResult["nightlyBuild"] = "off";
  const hook = env.DEPLOY_HOOK_URL ?? "";
  if (hook.startsWith("https://api.vercel.com/")) {
    // 07/12/2026: the first night's alert said "failed" although the hosting had started the build (02:30:58), most
    // likely a reply slower than the old 10 seconds. Now: 20 seconds (two tries fit the job's 60), one more try only when no answer came at all,
    // and the answer is logged so a real failure can be told from a slow one.
    const ask = () => fetcher(hook, { method: "POST", signal: AbortSignal.timeout(20_000) });
    nightlyBuild = await ask()
      .catch(() => ask())
      .then((r) => {
        if (!r.ok) console.error("[nightly] deploy hook answered", r.status);
        return r.ok ? ("asked" as const) : ("failed" as const);
      })
      .catch((e: unknown) => {
        console.error("[nightly] deploy hook gave no answer", e instanceof Error ? e.name : e);
        return "failed" as const;
      });
  }

  const token = env.VERCEL_API_TOKEN ?? "";
  const team = env.VERCEL_TEAM_ID ?? "";
  const project = env.VERCEL_PROJECT_ID ?? "";
  if (!token || !team || !project) return { nightlyBuild, cleanup: { off: true } };
  const headers = { Authorization: `Bearer ${token}` };
  try {
    const list: Deployment[] = [];
    let until: number | null = null;
    for (let page = 0; page < 20 && Date.now() < deadline; page++) {
      const q = new URLSearchParams({ projectId: project, teamId: team, limit: "100" });
      if (until) q.set("until", String(until));
      const r = await fetcher(`${API}/v6/deployments?${q}`, { headers, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`list ${r.status}`);
      const body = (await r.json()) as { deployments?: Deployment[]; pagination?: { next?: number | null } };
      list.push(...(body.deployments ?? []));
      until = body.pagination?.next ?? null;
      if (!until) break;
    }
    const doomed = deploymentsToDelete(list, { liveId: env.VERCEL_DEPLOYMENT_ID, now: Date.now() });
    let deleted = 0;
    let failedDeletes = 0;
    for (const id of doomed) {
      if (Date.now() >= deadline) break;
      const r = await fetcher(`${API}/v13/deployments/${encodeURIComponent(id)}?teamId=${encodeURIComponent(team)}`, {
        method: "DELETE",
        headers,
        signal: AbortSignal.timeout(8_000),
      }).catch(() => null);
      if (r?.ok) deleted++;
      else failedDeletes++;
    }
    return { nightlyBuild, cleanup: { deleted, failedDeletes, left: doomed.length - deleted - failedDeletes } };
  } catch (e) {
    console.error("[nightly] cleanup failed", e instanceof Error ? e.message : e);
    return { nightlyBuild, cleanup: { failed: true } };
  }
}

/**
 * What went wrong tonight, in plain words for Givezy's alert (review 03/12/2026: a failed nightly build or clean-up
 * was only in the job's answer, which nobody reads). Empty when all went well, or the part was off. Pure.
 */
export function housekeepingProblems(r: HousekeepingResult): string[] {
  const out: string[] = [];
  if (r.nightlyBuild === "failed") {
    out.push("The test site's nightly build could not be started: the deploy hook didn't answer or said no. The test site stays on its last build. Check DEPLOY_HOOK_URL in the hosting's settings.");
  }
  if ("failed" in r.cleanup) {
    out.push("The old copies of the site on the hosting could not be listed, so none were deleted tonight. They stay (and are stored at a cost) until a night it works. Check VERCEL_API_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID.");
  } else if ("failedDeletes" in r.cleanup && r.cleanup.failedDeletes > 0) {
    const n = r.cleanup.failedDeletes;
    out.push(`${n} old ${n === 1 ? "copy" : "copies"} of the site could not be deleted tonight. ${n === 1 ? "It is" : "They are"} tried again on the next nightly run.`);
  }
  return out;
}
