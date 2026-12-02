/**
 * Emails telling a donor that an s18A receipt was withdrawn (migration 20261202000001): server-only (no browser reads
 * or writes the list, signed in or not), row-level security on, one row per receipt, only the known reasons and
 * states. Needs the local Supabase, seeded.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
const run = (sql: string, args: unknown[] = []) => client.query(sql, args);
let someone: string;
beforeAll(async () => {
  await client.connect();
  someone = (await run("select id from auth.users where email = $1", ["meals.admin@nedivlev.test"])).rows[0].id;
});
afterAll(() => client.end());

const tx = async (fn: () => Promise<void>) => {
  await run("begin");
  try {
    await fn();
  } finally {
    await run("rollback");
  }
};
const as = async (user: string | null) => {
  await run(user ? "set local role authenticated" : "set local role anon");
  await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user ? { sub: user, role: "authenticated", aal: "aal2", amr: [{ method: "otp" }] } : { role: "anon" })]);
};

describe("the withdrawal emails list", () => {
  it("has row-level security on, one row per receipt, tied to a real receipt", async () => {
    const t = await run("select relrowsecurity from pg_class where oid = 'public.s18a_receipt_withdrawal_notices'::regclass");
    expect(t.rows[0].relrowsecurity).toBe(true);
    const defs = (await run("select pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'public.s18a_receipt_withdrawal_notices'::regclass")).rows.map((r) => r.d as string);
    expect(defs).toContain("PRIMARY KEY (receipt_id)");
    expect(defs.some((d) => d.includes("REFERENCES s18a_receipts(id)"))).toBe(true);
    expect(defs.some((d) => d.includes("'sending'") && d.includes("'unknown'"))).toBe(true);
    expect(defs.some((d) => d.includes("'charged_back'") && d.includes("'by_hand'"))).toBe(true);
    await tx(async () => {
      await expect(run("insert into public.s18a_receipt_withdrawal_notices (receipt_id, why) values (gen_random_uuid(), 'refunded')")).rejects.toThrow(/foreign key/);
    });
  });

  it("no browser can read or write it, signed in or not", async () => {
    for (const who of [null, someone]) {
      await tx(async () => {
        await as(who);
        await expect(run("select * from public.s18a_receipt_withdrawal_notices")).rejects.toThrow(/permission denied/);
      });
      await tx(async () => {
        await as(who);
        await expect(run("insert into public.s18a_receipt_withdrawal_notices (receipt_id, why) values (gen_random_uuid(), 'refunded')")).rejects.toThrow(/permission denied/);
      });
    }
  });
});
