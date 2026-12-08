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
 * Both are off until their settings are there, and a failure never stops the other. Since 08/12/2026 they run
 * separately: the build in the nightly job (02:30), the clean-up in its own run (/api/jobs/nightly-cleanup, 02:45), because
 * the nightly job's sweeps left the clean-up too little of its minute to delete anything (101 copies waiting that night).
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
  /**
   * "asked": the hosting confirmed it. "unconfirmed": asked, but no answer came in time, so the build may or may not
   * have started (07/12/2026: that night's call timed out, yet the hosting had started the build). "failed": the hook
   * answered no.
   */
  nightlyBuild: "asked" | "unconfirmed" | "off" | "failed";
  cleanup:
    | { off: true }
    /** Done in its own run (/api/jobs/nightly-cleanup), not this one. */
    | { elsewhere: true }
    | { failed: true }
    /** The night's time ran out before the first list of copies was read: nothing was looked at or deleted. */
    | { notReached: true }
    /**
     * The hosting didn't say which copy this job runs in (VERCEL_DEPLOYMENT_ID), so nothing was deleted: after a
     * rollback the live copy can be older than the newest three, and only that id protects it (security check 08/12/2026).
     */
    | { noLiveId: true }
    /**
     * cutShort: the list was not read to the end (time or the page limit ran out), so older copies wait for the next
     * night. slowedDown: the hosting asked us to slow down (429), so the rest (counted in left) wait for the next night.
     */
    | { deleted: number; failedDeletes: number; left: number; cutShort?: true; slowedDown?: true };
};

type Env = Record<string, string | undefined>;

/** The clean-up always gets at least this long before the deadline: the hook never eats into it (review 07/12/2026). */
const CLEANUP_RESERVE_MS = 15_000;
/** A request is only started when at least this long is left before the deadline. */
const MIN_REQUEST_MS = 3_000;

/** Deletes sent at once: a backlog clears in a night or two, without a burst the hosting might refuse. */
const DELETE_AT_ONCE = 4;

const isTimeout = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

/**
 * The nightly build and the cleanup, each within the time given (ms since epoch). Every request's own time limit is cut
 * to what is left before the deadline, so the job never runs past it (the route leaves the rest of its minute for the alert).
 */
export async function runVercelHousekeeping(
  env: Env,
  deadline: number,
  fetcher: typeof fetch = fetch,
  parts: { build: boolean; cleanup: boolean } = { build: true, cleanup: true },
): Promise<HousekeepingResult> {
  let nightlyBuild: HousekeepingResult["nightlyBuild"] = "off";
  const hook = env.DEPLOY_HOOK_URL ?? "";
  if (parts.build && hook.startsWith("https://api.vercel.com/")) {
    // 07/12/2026: the first night's alert said "failed" although the hosting had started the build (02:30:58), most
    // likely a reply slower than the old 10 seconds. Up to 20 seconds, and never past the clean-up's share of the night.
    // Review 07/12/2026: a call that timed out may well have been received, so it is not tried again (a second build
    // costs money, and two 20-second tries could leave the clean-up no time at all); it is reported as "unconfirmed".
    // Only a call that could not connect at all is tried once more, when there is time.
    const hookBy = parts.cleanup ? deadline - CLEANUP_RESERVE_MS : deadline;
    const ask = () => fetcher(hook, { method: "POST", signal: AbortSignal.timeout(Math.max(MIN_REQUEST_MS, Math.min(20_000, hookBy - Date.now()))) });
    const answer = (r: Response) => {
      if (!r.ok) console.error("[nightly] deploy hook answered", r.status);
      return r.ok ? ("asked" as const) : ("failed" as const);
    };
    const noAnswer = (e: unknown) => {
      console.error("[nightly] deploy hook gave no answer", e instanceof Error ? e.name : e);
      return "unconfirmed" as const;
    };
    nightlyBuild = await ask()
      .then(answer)
      .catch((e: unknown) => (isTimeout(e) || hookBy - Date.now() < MIN_REQUEST_MS ? noAnswer(e) : ask().then(answer, noAnswer)));
  }

  if (!parts.cleanup) return { nightlyBuild, cleanup: { elsewhere: true } };
  const token = env.VERCEL_API_TOKEN ?? "";
  const team = env.VERCEL_TEAM_ID ?? "";
  const project = env.VERCEL_PROJECT_ID ?? "";
  if (!token || !team || !project) return { nightlyBuild, cleanup: { off: true } };
  const liveId = env.VERCEL_DEPLOYMENT_ID ?? "";
  if (!liveId) {
    console.error("[nightly-cleanup] no VERCEL_DEPLOYMENT_ID: nothing deleted, so a rolled-back live copy is never at risk");
    return { nightlyBuild, cleanup: { noLiveId: true } };
  }
  const headers = { Authorization: `Bearer ${token}` };
  const timeLeft = () => deadline - Date.now();
  try {
    const list: Deployment[] = [];
    let until: number | null = null;
    let pagesRead = 0;
    for (let page = 0; page < 20 && timeLeft() >= MIN_REQUEST_MS; page++) {
      const q = new URLSearchParams({ projectId: project, teamId: team, limit: "100" });
      if (until) q.set("until", String(until));
      const r = await fetcher(`${API}/v6/deployments?${q}`, { headers, signal: AbortSignal.timeout(Math.min(10_000, timeLeft())) });
      if (!r.ok) throw new Error(`list ${r.status}`);
      const body = (await r.json()) as { deployments?: Deployment[]; pagination?: { next?: number | null } };
      pagesRead++;
      list.push(...(body.deployments ?? []));
      until = body.pagination?.next ?? null;
      if (!until) break;
    }
    // Review 07/12/2026: when the donor check and the hook used up the night, this used to come back as "0 deleted", which
    // looked like a clean night. Now it is told to Givezy (housekeepingProblems).
    if (pagesRead === 0) {
      console.error("[nightly] cleanup not reached: time ran out before the first list");
      return { nightlyBuild, cleanup: { notReached: true } };
    }
    const cutShort = until !== null;
    // The list comes newest first, so a part list still holds the newest copies and the rule keeps the right ones.
    const doomed = deploymentsToDelete(list, { liveId, now: Date.now() });
    let deleted = 0;
    let failedDeletes = 0;
    let slowedDown = false;
    const byId = new Map(list.map((d) => [d.uid, d]));
    const remove = (id: string) => {
      // A record of what was deleted: the hosting keeps none once a copy is gone (review 08/12/2026).
      const d = byId.get(id);
      console.log("[nightly-cleanup] deleting", id, d?.target ?? "preview", stateOf(d ?? { uid: id, created: 0 }), d ? new Date(d.created).toISOString() : "");
      return fetcher(`${API}/v13/deployments/${encodeURIComponent(id)}?teamId=${encodeURIComponent(team)}`, {
        method: "DELETE",
        headers,
        signal: AbortSignal.timeout(Math.min(8_000, timeLeft())),
      }).catch(() => null);
    };
    for (let i = 0; i < doomed.length; i += DELETE_AT_ONCE) {
      if (timeLeft() < MIN_REQUEST_MS) break;
      const answers = await Promise.all(doomed.slice(i, i + DELETE_AT_ONCE).map(remove));
      for (const r of answers) {
        // 404: already gone (a manual delete, or the scheduler calling twice), so it counts as deleted.
        if (r?.ok || r?.status === 404) deleted++;
        // 429: not deleted, not failed either; it waits with the rest (counted in left).
        else if (r?.status !== 429) failedDeletes++;
      }
      // The hosting says slow down: the rest wait for the next night.
      if (answers.some((r) => r?.status === 429)) {
        slowedDown = true;
        break;
      }
    }
    const left = doomed.length - deleted - failedDeletes;
    return { nightlyBuild, cleanup: { deleted, failedDeletes, left, ...(cutShort ? { cutShort: true as const } : {}), ...(slowedDown ? { slowedDown: true as const } : {}) } };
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
    out.push("The test site's nightly build was not started: the deploy hook said no. The test site stays on its last build. Check DEPLOY_HOOK_URL in the hosting's settings.");
  } else if (r.nightlyBuild === "unconfirmed") {
    out.push("The test site's nightly build was asked for, but the hosting didn't answer in time, so it may or may not have started. Look in the hosting's Deployments list for a build from about 02:30. If there is none, the test site stays on its last build and the next night tries again. If this happens night after night, check DEPLOY_HOOK_URL in the hosting's settings.");
  }
  const c = r.cleanup;
  const was = (n: number) => (n === 0 ? "None were deleted tonight." : `${n} ${n === 1 ? "was" : "were"} deleted tonight.`);
  if ("failed" in c) {
    out.push("The old copies of the site on the hosting could not be listed, so none were deleted tonight. They stay (and are stored at a cost) until a night it works. Check VERCEL_API_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID.");
  } else if ("noLiveId" in c) {
    out.push("The 02:45 clean-up deleted nothing: the hosting didn't say which copy of the site is live (VERCEL_DEPLOYMENT_ID was missing), and without it an older live copy (after a rollback) could have been deleted. The old copies stay (stored at a cost) until a night it is there. Check that the hosting's system environment variables are switched on for the project.");
  } else if ("notReached" in c) {
    out.push("The 02:45 clean-up of old copies of the site ran out of time before it could list them. Nothing was deleted and nothing else is affected. The old copies stay (and are stored at a cost) until the next night's clean-up, which tries again. If this happens night after night, the clean-up needs more time.");
  } else if ("deleted" in c) {
    if (c.failedDeletes > 0) {
      const n = c.failedDeletes;
      out.push(`${n} old ${n === 1 ? "copy" : "copies"} of the site could not be deleted tonight. ${n === 1 ? "It is" : "They are"} tried again at the next night's clean-up.`);
    }
    if (c.slowedDown) {
      out.push(`The hosting asked the 02:45 clean-up to slow down. ${was(c.deleted)} The other ${c.left} old ${c.left === 1 ? "copy" : "copies"} of the site ${c.left === 1 ? "stays" : "stay"} (stored at a cost) until the next night's clean-up, which carries on.`);
    } else if (c.cutShort) {
      out.push(`The 02:45 clean-up didn't get to the end of the list of old copies of the site (it ran out of time, or the list was too long for one night). ${was(c.deleted)} The older ones stay until the next night's clean-up, which carries on.`);
    } else if (c.left > 0) {
      out.push(`The 02:45 clean-up ran out of time before it could delete ${c.left} old ${c.left === 1 ? "copy" : "copies"} of the site. ${was(c.deleted)} ${c.left === 1 ? "It stays" : "They stay"} (stored at a cost) until the next night's clean-up, which carries on.`);
    }
  }
  return out;
}
