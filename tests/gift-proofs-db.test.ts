/**
 * Proof for gifts a charity records by hand (migration 20261202000002, Yehuda 02/12/2026): who can read the proof
 * records, that no browser writes them, that a document covers only its own charity's hand-recorded gifts, that such a
 * gift never goes on an s18A receipt without proof (or with proof Givezy marked "not accepted"), and that proof is kept
 * once its gift is on a receipt. Builds its own fixtures in a transaction that is rolled back; needs only the
 * migrations applied.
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
    await fn();
  } finally {
    await run("rollback");
  }
}
async function refused(sql: string, args: unknown[], pattern: RegExp) {
  await run("savepoint s");
  await expect(run(sql, args)).rejects.toThrow(pattern);
  await run("rollback to savepoint s");
}

let seq = 0;
const stamp = () => `${++seq}-${Date.now()}`;
type Role = "owner" | "admin" | "finance" | "fundraiser" | "viewer";

async function user(role: "user" | "platform_admin" = "user") {
  const { id } = await one("insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id", [`p${stamp()}@x.test`]);
  if (role !== "user") await run("update public.profiles set role = $2 where id = $1", [id, role]);
  return id as string;
}
/** An approved charity that can issue s18A receipts, from 2025. */
async function charity() {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, s18a_confirmed_at, mandate_signed_at)
     values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/1', '2025-01-01', '2025-01-01') returning id`,
    [`proof-${stamp()}`, `P${String(Date.now()).slice(-6)}${seq}`],
  );
  await run("delete from public.charity_s18a_periods where charity_id = $1", [id]);
  await run("insert into public.charity_s18a_periods (charity_id, started_at) values ($1, '2025-01-01')", [id]);
  return id as string;
}
const member = (c: string, u: string, role: Role) => run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, $3)", [c, u, role]);
async function donor() {
  return (await one("insert into public.donors (email, donor_type) values ($1, 'individual') returning id", [`d${stamp()}@x.test`])).id as string;
}
async function recorded(c: string, d: string, o: { gateway?: string } = {}) {
  const online = o.gateway && o.gateway !== "recorded";
  const { id } = await one(
    `insert into public.donations (donor_id, charity_id, amount_cents, platform_fee_cents, processing_charge_cents, total_charged_cents, gateway, gateway_ref, status, paid_at, tax_year, recorded_method, came_from, wants_18a)
     values ($1, $2, 50000, 0, 0, 50000, $3, $4, 'paid', '2026-03-05T12:00:00+02:00', 2027, $5, $6, true) returning id`,
    [d, c, o.gateway ?? "recorded", online ? `ref-${stamp()}` : null, online ? null : "eft", online ? "website" : "recorded"],
  );
  return id as string;
}
const path = (c: string, ext = "pdf") => `${c}/${crypto.randomUUID()}.${ext}`;
async function proof(c: string, gifts: string[], by: string | null = null) {
  return (await one("select public.add_gift_proof($1, $2, $3, 'statement.pdf', 'application/pdf', 1000, $4::uuid[]) as id", [c, by, path(c), gifts])).id as string;
}
const issue = (c: string, d: string, gifts: string[]) => run("select * from public.issue_s18a_receipt($1, $2, 2027, $3::uuid[], 'PRF', '{}'::jsonb)", [c, d, gifts]);
const as = async (id: string) => {
  await run("set local role authenticated");
  await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id, role: "authenticated", aal: "aal2", amr: [{ method: "otp" }] })]);
};
const reset = () => run("reset role");

describe("proof for hand-recorded gifts", () => {
  it("one document covers several gifts, saved in one go; never a document covering nothing", async () => {
    await tx(async () => {
      const c = await charity();
      const d = await donor();
      const a = await recorded(c, d);
      const b = await recorded(c, d);
      const p = await proof(c, [a, b, a]);
      expect(Number((await one("select count(*) from public.gift_proof_donations where proof_id = $1", [p])).count)).toBe(2);
      await refused("select public.add_gift_proof($1, null, $2, 'x.pdf', 'application/pdf', 10, '{}'::uuid[])", [c, path(c)], /at least one gift/);
    });
  });

  it("covers only its own charity's gifts recorded by hand", async () => {
    await tx(async () => {
      const c = await charity();
      const other = await charity();
      const d = await donor();
      const online = await recorded(c, d, { gateway: "test" });
      const theirs = await recorded(other, d);
      await refused("select public.add_gift_proof($1, null, $2, 'x.pdf', 'application/pdf', 10, $3::uuid[])", [c, path(c), [online]], /recorded by hand/);
      await refused("select public.add_gift_proof($1, null, $2, 'x.pdf', 'application/pdf', 10, $3::uuid[])", [c, path(c), [theirs]], /recorded by hand/);
      // The file must sit in the charity's own folder, and be a PDF, JPG or PNG of at most 4 MB.
      const mine = await recorded(c, d);
      await refused("select public.add_gift_proof($1, null, $2, 'x.pdf', 'application/pdf', 10, $3::uuid[])", [c, path(other), [mine]], /gift_proof_path/);
      await refused("select public.add_gift_proof($1, null, $2, 'x.gif', 'image/gif', 10, $3::uuid[])", [c, path(c), [mine]], /gift_proof_type/);
      await refused("select public.add_gift_proof($1, null, $2, 'x.pdf', 'application/pdf', 5000000, $3::uuid[])", [c, path(c), [mine]], /gift_proof_size/);
    });
  });

  it("a hand-recorded gift goes on an s18A receipt only with proof that wasn't marked not accepted", async () => {
    await tx(async () => {
      const c = await charity();
      const d = await donor();
      const a = await recorded(c, d);
      await run("savepoint s");
      await expect(issue(c, d, [a])).rejects.toThrow(/needs proof/);
      await run("rollback to savepoint s");
      const p = await proof(c, [a]);
      const admin = await user("platform_admin");
      await run("savepoint t");
      await run("update public.gift_proofs set status = 'not_accepted', reviewed_by = $2, reviewed_at = now(), review_note = 'The amount on the slip is R400' where id = $1", [p, admin]);
      await expect(issue(c, d, [a])).rejects.toThrow(/needs proof/);
      await run("rollback to savepoint t");
      await expect(issue(c, d, [a])).resolves.toMatchObject({ rowCount: 1 });
      // A gift paid online needs no proof.
      const online = await recorded(c, await donor(), { gateway: "test" });
      const od = (await one("select donor_id from public.donations where id = $1", [online])).donor_id;
      await expect(issue(c, od, [online])).resolves.toMatchObject({ rowCount: 1 });
    });
  });

  it("is kept once its gift is on a receipt; before that, it can be removed", async () => {
    await tx(async () => {
      const c = await charity();
      const d = await donor();
      const a = await recorded(c, d);
      const b = await recorded(c, d);
      const loose = await proof(c, [b]);
      await expect(run("delete from public.gift_proofs where id = $1", [loose])).resolves.toMatchObject({ rowCount: 1 });
      const p = await proof(c, [a, b]);
      await issue(c, d, [a]);
      await refused("delete from public.gift_proofs where id = $1", [p], /is kept/);
      await refused("delete from public.gift_proof_donations where proof_id = $1 and donation_id = $2", [p, a], /is kept/);
      // The gift not on a receipt can still be removed, and its link goes with it.
      await run("delete from public.donations where id = $1", [b]);
      expect(Number((await one("select count(*) from public.gift_proof_donations where proof_id = $1", [p])).count)).toBe(1);
    });
  });

  it("only Givezy's review changes a document, from submitted to not accepted, with a note", async () => {
    await tx(async () => {
      const c = await charity();
      const d = await donor();
      const p = await proof(c, [await recorded(c, d)]);
      await refused("update public.gift_proofs set file_name = 'other.pdf' where id = $1", [p], /cannot change/);
      await refused("update public.gift_proofs set status = 'not_accepted' where id = $1", [p], /gift_proof_review/);
      await run("update public.gift_proofs set status = 'not_accepted', reviewed_at = now(), review_note = 'Unreadable' where id = $1", [p]);
      await refused("update public.gift_proofs set status = 'submitted', reviewed_at = null, review_note = null where id = $1", [p], /cannot move/);
    });
  });

  it("is read only by the charity's team members who may record gifts, and Givezy's admins; no browser writes", async () => {
    await tx(async () => {
      const c = await charity();
      const other = await charity();
      const d = await donor();
      const a = await recorded(c, d);
      await proof(c, [a]);
      const people: Record<Role, string> = { owner: await user(), admin: await user(), finance: await user(), fundraiser: await user(), viewer: await user() };
      for (const r of Object.keys(people) as Role[]) await member(c, people[r], r);
      const stranger = await user();
      await member(other, stranger, "owner");
      const givezy = await user("platform_admin");
      const sees = async (who: string) => {
        await as(who);
        const n = Number((await one("select count(*) from public.gift_proofs where charity_id = $1", [c])).count);
        const links = Number((await one("select count(*) from public.gift_proof_donations where donation_id = $1", [a])).count);
        await reset();
        return [n, links];
      };
      expect(await sees(people.owner)).toEqual([1, 1]);
      expect(await sees(people.admin)).toEqual([1, 1]);
      expect(await sees(people.finance)).toEqual([1, 1]);
      expect(await sees(people.fundraiser)).toEqual([0, 0]);
      expect(await sees(people.viewer)).toEqual([0, 0]);
      expect(await sees(stranger)).toEqual([0, 0]);
      expect(await sees(givezy)).toEqual([1, 1]);

      await as(people.owner);
      await refused("insert into public.gift_proofs (charity_id, storage_path, file_name, content_type, size_bytes) values ($1, $2, 'x.pdf', 'application/pdf', 10)", [c, path(c)], /permission denied/);
      await refused("update public.gift_proofs set status = 'not_accepted', reviewed_at = now(), review_note = 'x' where charity_id = $1", [c], /permission denied/);
      await refused("delete from public.gift_proof_donations where donation_id = $1", [a], /permission denied/);
      await refused("select public.add_gift_proof($1, null, $2, 'x.pdf', 'application/pdf', 10, $3::uuid[])", [c, path(c), [a]], /permission denied/);
      await reset();
      await run("set local role anon");
      await refused("select * from public.gift_proofs", [], /permission denied/);
      await reset();
    });
  });

  it("the files sit in a private bucket that only the server reaches", async () => {
    const b = await one("select public, file_size_limit::int as file_size_limit, allowed_mime_types from storage.buckets where id = 'gift-proofs'");
    expect(b).toEqual({ public: false, file_size_limit: 4194304, allowed_mime_types: ["application/pdf", "image/jpeg", "image/png"] });
    const policies = await run("select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' and (qual ilike '%gift-proofs%' or with_check ilike '%gift-proofs%')");
    expect(policies.rows).toEqual([]);
  });
});
