/**
 * Vercel skips a build when only notes changed since its last build (02/12/2026, Yehuda: "do 1"; builds were most of
 * the Vercel bill). The script must build whenever code changed since that build, also when a later notes-only commit
 * sits on top, and whenever it can't tell.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = resolve("scripts/vercel-ignore-build.sh");

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "ignore-build-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  const commit = (file: string, text: string) => {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
    git("add", "-A");
    git("commit", "-qm", file);
    return git("rev-parse", "HEAD");
  };
  return { dir, commit, git };
}

/** True when Vercel would skip the build (exit 0). Daytime and no message unless given. */
function skips(dir: string, prev: string | undefined, opts: { hour?: string; message?: string } = {}) {
  const env = { ...process.env, VERCEL_GIT_PREVIOUS_SHA: prev ?? "", IGNORE_BUILD_HOUR_UTC: opts.hour ?? "10", VERCEL_GIT_COMMIT_MESSAGE: opts.message ?? "" };
  return spawnSync("bash", [SCRIPT], { cwd: dir, env, encoding: "utf8" }).status === 0;
}

describe("Vercel's ignored build step: deploy plus once a night (02/12/2026)", () => {
  it("skips when only docs or notes changed, even when asked or at night", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("docs/decisions.md", "x [deploy]");
    commit("README.md", "y");
    expect(skips(dir, built)).toBe(true);
    expect(skips(dir, built, { hour: "00", message: "[deploy]" })).toBe(true);
  });

  it("holds a code change for the nightly build", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("src/a.ts", "2");
    expect(skips(dir, built)).toBe(true);
    expect(skips(dir, built, { hour: "00" })).toBe(false);
  });

  it("builds at once when a commit since the last build says [deploy], also under later commits", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("src/a.ts", "2");
    expect(skips(dir, built, { message: "Search fix [deploy]" })).toBe(false);
  });

  it("counts a Markdown file outside the top level, and anything in public, as a change to build at night", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("apps/mobile/AGENTS.md", "x");
    expect(skips(dir, built)).toBe(true);
    expect(skips(dir, built, { hour: "00" })).toBe(false);
    const again = commit("docs/x.md", "y");
    commit("public/app-preview/index.html", "z");
    expect(skips(dir, again, { hour: "00" })).toBe(false);
  });

  it("finds [deploy] in an earlier commit's message", () => {
    const { dir, commit, git } = repo();
    const built = commit("src/a.ts", "1");
    writeFileSync(join(dir, "src/a.ts"), "2");
    git("add", "-A");
    git("commit", "-qm", "Fix the give form [deploy]");
    commit("docs/x.md", "notes");
    expect(skips(dir, built)).toBe(false);
  });

  it("builds a branch's first build and a redeploy of the same code", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    expect(skips(dir, undefined)).toBe(false);
    expect(skips(dir, built)).toBe(false);
  });

  it("skips the nightly build when nothing changed since the last build, also when that commit said [deploy] (code review 02/12/2026)", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    expect(skips(dir, built, { hour: "00" })).toBe(true);
    expect(skips(dir, built, { hour: "00", message: "Fix [deploy]" })).toBe(true);
    // Outside the nightly hour, the same code is a person pressing Redeploy: it builds.
    expect(skips(dir, built, { hour: "14" })).toBe(false);
  });

  it("waits for the night when the last build can't be found, unless asked", () => {
    const { dir, commit } = repo();
    commit("src/a.ts", "1");
    const unknown = "0123456789abcdef0123456789abcdef01234567";
    expect(skips(dir, unknown)).toBe(true);
    expect(skips(dir, unknown, { hour: "00" })).toBe(false);
    expect(skips(dir, unknown, { message: "x [deploy]" })).toBe(false);
  });

  it("counts 01:xx UTC as the night too: a queued nightly build can start after 01:00 (review 03/12/2026)", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("src/a.ts", "2");
    expect(skips(dir, built, { hour: "01" })).toBe(false);
    expect(skips(dir, built, { hour: "02" })).toBe(true);
  });

  it("says so in the build log when more history can't be fetched, with git's own reason (review 03/12/2026)", () => {
    const { dir, commit } = repo();
    commit("src/a.ts", "1");
    const env = { ...process.env, VERCEL_GIT_PREVIOUS_SHA: "0123456789abcdef0123456789abcdef01234567", IGNORE_BUILD_HOUR_UTC: "10", VERCEL_GIT_COMMIT_MESSAGE: "" };
    const r = spawnSync("bash", [SCRIPT], { cwd: dir, env, encoding: "utf8" });
    expect(r.stdout).toMatch(/Could not fetch more history from origin/);
    expect(r.stderr).toMatch(/origin/);
  });
});
