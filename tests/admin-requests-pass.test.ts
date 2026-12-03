/**
 * A real-person pass over Admin, Privacy requests (02/12/2026):
 * - erasing a guest address nobody gave with said "Done. 0 donor records were erased.";
 * - erasing an address with a sign-in account said to "erase it from the person's own delete request above", even
 *   with no request open. The database and the erasing are stand-ins.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` });
  },
}));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
let hasAccount = false;
vi.mock("@/lib/privacy/erase", () => ({ ERASE_KEPT_TEXT: "", eraseDonor: async () => ({ donors: 0 }), hasAccountFor: async () => hasAccount }));

/** Open delete requests by person, and each address's person. */
let openDeletes: string[] = [];
const people = [{ id: "u1", email: "thandi@example.co.za" }];
const client = () => ({
  from: (table: string) => {
    const filters: ((r: Record<string, unknown>) => boolean)[] = [];
    const rows = (): Record<string, unknown>[] =>
      table === "profiles" ? people : table === "data_requests" ? openDeletes.map((u, i) => ({ id: `r${i}`, user_id: u, kind: "delete", status: "open", created_at: "2026-12-01" })) : [];
    const q: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit"]) q[m] = () => q;
    q.eq = (col: string, val: unknown) => (filters.push((r) => r[col] === val), q);
    q.in = (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), q);
    q.then = (ok: (v: unknown) => unknown) => {
      const data = rows().filter((r) => filters.every((f) => f(r)));
      return Promise.resolve({ data, count: data.length, error: null }).then(ok);
    };
    return q;
  },
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));

const { eraseByEmailForm } = await import("@/app/admin/requests/actions");
const { default: RequestsPage } = await import("@/app/admin/requests/page");
const page = async (sp: Record<string, string>) => renderToStaticMarkup(await RequestsPage({ params: Promise.resolve({}), searchParams: Promise.resolve(sp) } as never));
const form = (email: string) => {
  const f = new FormData();
  f.set("email", email);
  f.set("again", email);
  f.set("checked", "on");
  return f;
};

beforeEach(() => {
  hasAccount = false;
  openDeletes = [];
});

describe("erasing a guest address nobody gave with (02/12/2026)", () => {
  it("says no donor with that address was found and nothing was erased, not 'Done. 0 records'", async () => {
    const html = await page({ erased: "guest", donors: "0" });
    expect(html).toContain("No donor with that address was found, so nothing was erased.");
    expect(html).not.toContain("Done.");
    expect(html).not.toContain("0 donor records");
  });

  it("says so when no donor was found but other records with the address were erased (review 03/12/2026)", async () => {
    const html = await page({ erased: "guest", donors: "0", other: "2" });
    expect(html).toContain("No donor with that address was found, but 2 other records with it were erased");
    expect(html).not.toContain("nothing was erased");
    expect(await page({ erased: "guest", donors: "0", other: "1" })).toContain("but 1 other record with it was erased");
  });

  it("still says what was erased when there was something", async () => {
    expect(await page({ erased: "guest", donors: "2" })).toContain("Done. 2 donor records were erased.");
  });
});

describe("erasing an address that has a sign-in account (02/12/2026)", () => {
  it("with no request open, gives a real next step instead of pointing at a request that isn't there", async () => {
    hasAccount = true;
    const r = await eraseByEmailForm({ ok: false }, form("thandi@example.co.za"));
    expect(r.ok).toBe(false);
    expect(r.message).not.toContain("request above");
    expect(r.message).toBe(
      "Nothing was erased. That address has a sign-in account, and it has no delete request open. Ask the person to sign in and delete it themselves: in the Givezy app under Account, Delete my account, or on the website under Account, Your information, Delete my account. A request from the website then shows on this page for you to erase.",
    );
  });

  it("with a delete request open, points at it", async () => {
    hasAccount = true;
    openDeletes = ["u1"];
    const r = await eraseByEmailForm({ ok: false }, form("Thandi@Example.co.za"));
    expect(r.message).toBe("Nothing was erased. That address has a sign-in account and a delete request open: erase it from that request above.");
  });
});
