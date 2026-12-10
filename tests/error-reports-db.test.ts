/**
 * The error_reports table and record_error_report (migration 20261210000002, 10/12/2026): one row per kind, counted;
 * at most 10 "new" answers an hour; no new kinds past 2 000 rows; browsers can't read, write or run any of it.
 * Fixtures are built in a transaction that is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
beforeAll(() => client.connect());
afterAll(() => client.end());

const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
const one = async (sql: string, args: unknown[] = []) => (await run(sql, args)).rows[0];
async function tx(fn: () => Promise<void>) {
  await run("begin");
  try {
    await run("delete from public.error_reports");
    await fn();
  } finally {
    await run("rollback");
  }
}
const record = async (fp: string, source = "server") =>
  (await one("select public.record_error_report($1, $2, 'Error', 'boom', null, '/x', null) as r", [fp, source])).r as string;

describe("record_error_report", () => {
  it("adds a new kind once, then counts it", async () => {
    await tx(async () => {
      expect(await record("fingerprint-a")).toBe("new");
      expect(await record("fingerprint-a")).toBe("seen");
      expect(await record("fingerprint-a")).toBe("seen");
      const r = await one("select times, alerted_at from public.error_reports where fingerprint = 'fingerprint-a'");
      expect(r.times).toBe(3);
      expect(r.alerted_at).not.toBeNull();
    });
  });

  it("says 'new' at most 10 times an hour; the rest are kept quietly", async () => {
    await tx(async () => {
      const answers: string[] = [];
      for (let i = 0; i < 12; i++) answers.push(await record(`fingerprint-${i}`));
      expect(answers.filter((a) => a === "new")).toHaveLength(10);
      expect(answers.slice(10)).toEqual(["quiet", "quiet"]);
      expect(Number((await one("select count(*) as n from public.error_reports")).n)).toBe(12);
    });
  });

  it("stops adding new kinds at 2 000 from the server, and still counts known ones", async () => {
    await tx(async () => {
      await run(
        "insert into public.error_reports (fingerprint, source, name, message) select 'bulk-' || lpad(i::text, 6, '0'), 'server', 'Error', 'x' from generate_series(1, 2000) i",
      );
      expect(await record("fingerprint-late")).toBe("full");
      expect(await record("bulk-000001")).toBe("seen");
      // Browsers and the app have their own room.
      expect(await record("fingerprint-browser", "website")).toBe("new");
    });
  });

  it("junk sent from outside fills only its own 500 and its own emails, never the server's (review 10/12/2026)", async () => {
    await tx(async () => {
      await run(
        "insert into public.error_reports (fingerprint, source, name, message, alerted_at) select 'junk-' || lpad(i::text, 6, '0'), 'website', 'Error', 'x', now() from generate_series(1, 500) i",
      );
      expect(await record("fingerprint-more-junk", "app")).toBe("full");
      expect(await record("fingerprint-real", "server")).toBe("new");
    });
  });

  it("browsers can't read, write or run any of it", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const priv of ["select", "insert", "update", "delete"]) {
        expect((await one("select has_table_privilege($1, 'public.error_reports', $2) as x", [role, priv])).x).toBe(false);
      }
      expect((await one("select has_function_privilege($1, 'public.record_error_report(text, text, text, text, text, text, text)', 'execute') as x", [role])).x).toBe(false);
    }
    expect((await one("select relrowsecurity as on from pg_class where oid = 'public.error_reports'::regclass")).on).toBe(true);
  });
});
