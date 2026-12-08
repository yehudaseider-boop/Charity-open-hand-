/**
 * A team viewer no longer sees the charity's uploaded documents (migration 20261207000021, Yehuda 07/12/2026: "Yes,
 * hide them"): the records and the files are read by the owner, admins, finance and fundraisers (the bank letter by
 * the owner and finance only, as before) and by Givezy, not by a viewer, another charity's team, someone before the
 * second step or in a password session, or a visitor.
 * Builds its own fixtures in a transaction that is rolled back; needs the migrations applied.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const client = new pg.Client({
  connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
});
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

let seq = 0;
const stamp = () => `${++seq}-${Date.now()}`;

type Role = "owner" | "admin" | "finance" | "fundraiser" | "viewer";
const ROLES: Role[] = ["owner", "admin", "finance", "fundraiser", "viewer"];

async function user(role: "user" | "platform_admin" = "user") {
  const { id } = await one("insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id", [`u${stamp()}@x.test`]);
  if (role !== "user") await run("update public.profiles set role = $2 where id = $1", [id, role]);
  return id as string;
}
async function charity() {
  const { id } = await one(
    `insert into public.charities (slug, quickgive_code, name_en, legal_name_en, status, is_s18a, s18a_reference, mandate_signed_at) values ($1, $2, 'C', 'C NPC', 'approved', true, 's18A/TEST', now()) returning id`,
    [`c-${stamp()}`, `R${String(Date.now()).slice(-6)}${seq}`],
  );
  await run(
    `insert into public.charity_private (charity_id, contact_name, contact_email, contact_phone, tax_reference_number, legal_form, registration_number)
     values ($1, 'Lerato', 'office@c.test', '0821234567', '0001339050', 'OTHER_CO', '2010/123456/08')
     on conflict (charity_id) do update set contact_name = excluded.contact_name, contact_email = excluded.contact_email,
       contact_phone = excluded.contact_phone, tax_reference_number = excluded.tax_reference_number,
       legal_form = excluded.legal_form, registration_number = excluded.registration_number`,
    [id],
  );
  return id as string;
}
const member = (c: string, u: string, role: Role) => run("insert into public.charity_admins (charity_id, user_id, role) values ($1, $2, $3)", [c, u, role]);
const as = async (id: string, claims: Record<string, unknown> = {}) => {
  await run("set local role authenticated");
  await run("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id, role: "authenticated", aal: "aal2", amr: [{ method: "otp" }], ...claims })]);
};
const reset = () => run("reset role");
async function team() {
  const c = await charity();
  const people = {} as Record<Role, string>;
  for (const r of ROLES) {
    people[r] = await user();
    await member(c, people[r], r);
  }
  return { c, people };
}

const RECORDS = "select document_type from public.charity_documents where charity_id = $1 order by document_type";
const FILES = "select name from storage.objects where bucket_id = 'charity-documents' and name = any($1::text[]) order by name";

/** A charity with one of each role, an NPO certificate and a bank letter (records and files). */
async function withDocuments() {
  const t = await team();
  const cert = `${t.c}/npo_certificate-${stamp()}.pdf`;
  const pbo = `${t.c}/pbo_approval-${stamp()}.pdf`;
  const letter = `${t.c}/bank_confirmation-${stamp()}.pdf`;
  await run(
    "insert into public.charity_documents (charity_id, document_type, storage_path, file_name) values ($1, 'npo_certificate', $2, 'npo.pdf'), ($1, 'pbo_approval', $3, 'pbo.pdf'), ($1, 'bank_confirmation', $4, 'bank.pdf')",
    [t.c, cert, pbo, letter],
  );
  await run("insert into storage.objects (bucket_id, name) values ('charity-documents', $1), ('charity-documents', $2), ('charity-documents', $3)", [cert, pbo, letter]);
  return { ...t, paths: [cert, pbo, letter], cert, pbo, letter };
}

describe("the charity's uploaded documents (charity_documents and their files)", () => {
  it("every role: the owner and finance see all, admins and fundraisers all but the bank letter, a viewer nothing", async () => {
    await tx(async () => {
      const { c, people, paths, cert, pbo, letter } = await withDocuments();
      const expected: Record<Role, { types: string[]; files: string[] }> = {
        owner: { types: ["bank_confirmation", "npo_certificate", "pbo_approval"], files: [letter, cert, pbo].sort() },
        finance: { types: ["bank_confirmation", "npo_certificate", "pbo_approval"], files: [letter, cert, pbo].sort() },
        admin: { types: ["npo_certificate", "pbo_approval"], files: [cert, pbo].sort() },
        fundraiser: { types: ["npo_certificate", "pbo_approval"], files: [cert, pbo].sort() },
        viewer: { types: [], files: [] },
      };
      for (const r of ROLES) {
        await as(people[r]);
        const types = (await run(RECORDS, [c])).rows.map((x) => String(x.document_type)).sort();
        const files = (await run(FILES, [paths])).rows.map((x) => x.name);
        expect([r, types, files]).toEqual([r, expected[r].types, expected[r].files]);
        await reset();
      }
    });
  });

  it("Givezy sees them all; another charity's owner, someone before the second step or in a password session, and a visitor don't", async () => {
    await tx(async () => {
      const { c, people, paths } = await withDocuments();
      const givezy = await user("platform_admin");
      await as(givezy);
      expect((await run(RECORDS, [c])).rowCount).toBe(3);
      expect((await run(FILES, [paths])).rowCount).toBe(3);
      await reset();

      const other = await charity();
      const stranger = await user();
      await member(other, stranger, "owner");
      for (const [who, claims] of [[stranger, {}], [people.owner, { aal: "aal1" }], [people.owner, { amr: [{ method: "password" }] }]] as const) {
        await as(who, claims);
        expect((await run(RECORDS, [c])).rowCount).toBe(0);
        expect((await run(FILES, [paths])).rowCount).toBe(0);
        await reset();
      }

      await run("set local role anon");
      await run("savepoint s");
      await expect(run(RECORDS, [c])).rejects.toThrow(/permission denied/);
      await run("rollback to savepoint s");
      // The files: refused outright, or nothing comes back.
      await run("savepoint f");
      const files = await run(FILES, [paths]).then((r) => r.rowCount, () => 0);
      await run("rollback to savepoint f");
      expect(files).toBe(0);
      await reset();
    });
  });

  it("the read policy is the only one that grants reading the records", async () => {
    const readers = (await run("select policyname from pg_policies where schemaname = 'public' and tablename = 'charity_documents' and cmd in ('SELECT', 'ALL') and permissive = 'PERMISSIVE'")).rows.map((p) => p.policyname);
    expect(readers).toEqual(["charity_documents_read"]);
    const storage = (await run("select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd in ('SELECT', 'ALL') and permissive = 'PERMISSIVE' and qual like '%charity-documents%'")).rows.map((p) => p.policyname);
    expect(storage).toEqual(["charity_documents_read"]);
  });
});
