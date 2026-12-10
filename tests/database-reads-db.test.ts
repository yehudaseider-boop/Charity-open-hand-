/**
 * Every fixed database read in the website and the app, asked of the real local database (week 1 break-it,
 * 10/12/2026). "Download my information" had failed for every donor since 20/11/2026: its read joined two tables
 * the database links in two ways, and the database refuses to guess. The unit tests use a stand-in database, so
 * nothing caught it. This finds each literal `.from("table").select("...")` in src and apps/mobile/src and runs
 * it (no rows asked for), so a misspelt column, a missing table or an unclear join fails here first.
 *
 * Reads built from pieces (a template with `${...}`) are left out: they can't be read from the code alone.
 * Needs the local Supabase (its web API, not only the database); only a local address is ever used.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

function localSettings(): { url: string; key: string } | null {
  let text = "";
  try {
    text = readFileSync(join(ROOT, ".env.local"), "utf8");
  } catch {
    return null;
  }
  const get = (name: string) => text.match(new RegExp(`^${name}=["']?([^"'\\n]*)`, "m"))?.[1] ?? "";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || get("NEXT_PUBLIC_SUPABASE_URL");
  const key = process.env.SUPABASE_SECRET_KEY || get("SUPABASE_SECRET_KEY") || get("SUPABASE_SERVICE_ROLE_KEY");
  // Only this machine's own database, never TEST or live.
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(url) || !key) return null;
  return { url, key };
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!["node_modules", ".next", "dist", "dist-e2e"].includes(entry.name)) sourceFiles(path, out);
    } else if (/\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

type Read = { where: string; table: string; columns: string };

/** The literal reads in the code: `.from("table")` straight followed by `.select("...")` (or a template with no pieces). */
export function literalReads(files: string[]): Read[] {
  const pattern = /\.from\(\s*"(\w+)"\s*\)\s*\.select\(\s*(["`])((?:(?!\2)[\s\S])*?)\2/g;
  const reads: Read[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(pattern)) {
      if (m[2] === "`" && m[3].includes("${")) continue;
      const line = text.slice(0, m.index).split("\n").length;
      reads.push({ where: `${relative(ROOT, file)}:${line}`, table: m[1], columns: m[3] });
    }
  }
  return reads;
}

const settings = localSettings();
const allReads = () => literalReads([...sourceFiles(join(ROOT, "src")), ...sourceFiles(join(ROOT, "apps/mobile/src"))]);

// Skipped only on purpose (`npm run test:no-db`). Missing or non-local settings fail with a plain reason, so
// this check can never switch itself off without anyone noticing.
describe.skipIf(process.env.SKIP_DB_TESTS === "yes")("every fixed database read, against the local database", () => {
  it("the database accepts every one of them", async () => {
    if (!settings) {
      throw new Error(
        "No local database settings: .env.local needs NEXT_PUBLIC_SUPABASE_URL (http://127.0.0.1:54321) and SUPABASE_SECRET_KEY. Nothing was checked.",
      );
    }
    const db = createClient(settings.url, settings.key, { auth: { persistSession: false, autoRefreshToken: false } });
    const reads = allReads();
    const distinct = [...new Map(reads.map((r) => [`${r.table}|${r.columns}`, r])).values()];
    const refused: string[] = [];
    for (let i = 0; i < distinct.length; i += 20) {
      await Promise.all(
        distinct.slice(i, i + 20).map(async (r) => {
          const { error } = await db.from(r.table).select(r.columns).limit(0);
          if (error) {
            for (const same of reads.filter((x) => x.table === r.table && x.columns === r.columns)) refused.push(`${same.where} (${same.table}): ${error.message}`);
          }
        }),
      );
    }
    expect(refused).toEqual([]);
  }, 120_000);
});

describe("finding the reads", () => {
  it("finds the reads in the code (so a change to how they're written can't make the database check empty)", () => {
    expect(allReads().length).toBeGreaterThan(300);
  });

  it("reads .from().select() with a plain string or a template without pieces, and skips one with pieces", () => {
    // The finder itself, on its own repository: the export read is there and found with its file and line.
    const reads = literalReads([join(ROOT, "src/app/account/data/export/route.ts")]);
    expect(reads.some((r) => r.table === "charity_donor_tags" && r.where.startsWith("src/app/account/data/export/route.ts:"))).toBe(true);
    expect(reads.every((r) => !r.columns.includes("${"))).toBe(true);
  });
});
