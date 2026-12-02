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
  return { dir, commit };
}

/** True when Vercel would skip the build (exit 0). */
function skips(dir: string, prev: string | undefined) {
  const env = { ...process.env, VERCEL_GIT_PREVIOUS_SHA: prev ?? "" };
  return spawnSync("bash", [SCRIPT], { cwd: dir, env, encoding: "utf8" }).status === 0;
}

describe("Vercel's ignored build step", () => {
  it("skips when only docs or notes changed since the last build", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("docs/decisions.md", "x");
    commit("README.md", "y");
    expect(skips(dir, built)).toBe(true);
  });

  it("builds when code changed, even under a later notes-only commit", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("src/a.ts", "2");
    commit("docs/go-live-checklist.md", "x");
    expect(skips(dir, built)).toBe(false);
  });

  it("builds a Markdown file outside docs that isn't at the top, and anything in public", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    commit("apps/mobile/AGENTS.md", "x");
    expect(skips(dir, built)).toBe(false);
    const again = commit("docs/x.md", "y");
    commit("public/app-preview/index.html", "z");
    expect(skips(dir, again)).toBe(false);
  });

  it("builds when it can't tell: no earlier build, an unknown commit, or nothing changed", () => {
    const { dir, commit } = repo();
    const built = commit("src/a.ts", "1");
    expect(skips(dir, undefined)).toBe(false);
    expect(skips(dir, "0123456789abcdef0123456789abcdef01234567")).toBe(false);
    expect(skips(dir, built)).toBe(false);
  });
});
