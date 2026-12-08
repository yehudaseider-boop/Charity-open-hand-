/**
 * A team viewer no longer reads the charity's own contact details, tax reference and registration number (migration
 * 20261207000020, Yehuda 07/12/2026, decision 10b): charity_private is readable by the owner, admins, finance and
 * fundraisers (and Givezy), not by a viewer, another charity's team, someone before the second step or a visitor.
 * charity_can(…, 'details') answers the same as the website's table. Writes are unchanged: a fundraiser still switches
 * the donation emails, a viewer still changes nothing.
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
/** "details" in src/lib/charity/permissions.ts. */
const SEES: Role[] = ["owner", "admin", "finance", "fundraiser"];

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
const DETAILS = "select contact_name, contact_email, contact_phone, tax_reference_number, legal_form, registration_number from public.charity_private where charity_id = $1";

async function team() {
  const c = await charity();
  const people = {} as Record<Role, string>;
  for (const r of ROLES) {
    people[r] = await user();
    await member(c, people[r], r);
  }
  return { c, people };
}

describe("the charity's own contact and tax details (charity_private)", () => {
  it("the owner, admins, finance and fundraisers read them; a viewer reads nothing", async () => {
    await tx(async () => {
      const { c, people } = await team();
      for (const r of ROLES) {
        await as(people[r]);
        const rows = (await run(DETAILS, [c])).rows;
        // The database's copy of the permission table says the same as the website's.
        expect([r, (await one("select public.charity_can($1, 'details') as ok", [c])).ok]).toEqual([r, SEES.includes(r)]);
        if (SEES.includes(r)) {
          expect([r, rows]).toEqual([r, [{ contact_name: "Lerato", contact_email: "office@c.test", contact_phone: "0821234567", tax_reference_number: "0001339050", legal_form: "OTHER_CO", registration_number: "2010/123456/08" }]]);
        } else {
          expect([r, rows]).toEqual([r, []]);
        }
        await reset();
      }
    });
  });

  it("Givezy reads them; another charity's owner, someone before the second step or in a password session, and a visitor don't", async () => {
    await tx(async () => {
      const { c, people } = await team();
      const givezy = await user("platform_admin");
      await as(givezy);
      expect((await run(DETAILS, [c])).rowCount).toBe(1);
      await reset();

      const other = await charity();
      const stranger = await user();
      await member(other, stranger, "owner");
      await as(stranger);
      expect((await run(DETAILS, [c])).rowCount).toBe(0);
      await reset();

      await as(people.owner, { aal: "aal1" });
      expect((await run(DETAILS, [c])).rowCount).toBe(0);
      await reset();

      await as(people.owner, { amr: [{ method: "password" }] });
      expect((await run(DETAILS, [c])).rowCount).toBe(0);
      await reset();

      await run("set local role anon");
      await run("savepoint s");
      await expect(run(DETAILS, [c])).rejects.toThrow(/permission denied/);
      await run("rollback to savepoint s");
      await reset();
    });
  });

  it("writes are as before: a fundraiser still switches the donation emails, a viewer changes nothing", async () => {
    await tx(async () => {
      const { c, people } = await team();
      await as(people.fundraiser);
      expect((await run("update public.charity_private set notify_donations = false where charity_id = $1 returning charity_id", [c])).rowCount).toBe(1);
      await reset();
      await as(people.viewer);
      expect((await run("update public.charity_private set notify_donations = true where charity_id = $1 returning charity_id", [c])).rowCount).toBe(0);
      await reset();
      expect((await one("select notify_donations from public.charity_private where charity_id = $1", [c])).notify_donations).toBe(false);
    });
  });
});
