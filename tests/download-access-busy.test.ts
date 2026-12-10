/**
 * Load test, 10/12/2026: with the database too busy to answer "may this person manage this charity?", a charity's
 * downloads (the dashboard's files and the SARS IT3(d) file) said "isn't available to you". Now that is "try again"
 * (503), while a database that answers "no" is still refused as before, and nothing is downloaded either way.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/same-site", () => ({ crossSiteRequest: () => false }));
const who = vi.hoisted(() => ({ viewer: async (): Promise<unknown> => ({ userId: "u1" }) }));
vi.mock("@/lib/auth", () => ({ getViewer: () => who.viewer() }));
vi.mock("@/lib/mfa", () => ({ hasSecondStep: async () => true }));
vi.mock("@/lib/rate-limit", () => ({ hitRateLimit: async () => false }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/charity/team", () => ({ memberRole: async () => "owner" }));
const s = vi.hoisted(() => ({ manage: { data: true, error: null } as { data: unknown; error: unknown }, admin: { data: false, error: null } as { data: unknown; error: unknown } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async (name: string) => (name === "is_charity_admin" ? s.manage : s.admin) }),
}));

const { authoriseExport } = await import("@/lib/charity/export");
const { authoriseIt3d } = await import("@/lib/receipts/it3d-request");
const ID = "11111111-2222-3333-4444-555555555555";
const busy = { data: null, error: { message: "Timed out acquiring connection from connection pool." } };

beforeEach(() => {
  who.viewer = async () => ({ userId: "u1" });
  s.manage = { data: true, error: null };
  s.admin = { data: false, error: null };
});

describe("charity downloads when the database is too busy to check access", () => {
  it("lets the charity's own team download when the database answers", async () => {
    expect(await authoriseExport(ID)).toEqual({ userId: "u1" });
    expect(await authoriseIt3d(ID)).toEqual({ userId: "u1" });
  });

  it("says try again (503), never 'not available to you', when either check fails", async () => {
    for (const fail of ["manage", "admin"] as const) {
      s.manage = { data: true, error: null };
      s.admin = { data: false, error: null };
      s[fail] = busy;
      const page = (await authoriseExport(ID)) as Response;
      expect(page.status).toBe(503);
      expect(await page.text()).toContain("try again in a moment");
      expect(await authoriseIt3d(ID)).toMatchObject({ status: 503, message: expect.stringContaining("Nothing was downloaded") });
    }
  });

  it("says try again (503) when the sign-in service is too busy to say who is asking (review 10/12/2026)", async () => {
    who.viewer = async () => { throw new Error("The sign-in couldn't be checked just now."); };
    const page = (await authoriseExport(ID)) as Response;
    expect(page.status).toBe(503);
    expect(await page.text()).toContain("Nothing was downloaded");
    expect(await authoriseIt3d(ID)).toMatchObject({ status: 503, message: expect.stringContaining("Nothing was downloaded") });
  });

  it("still refuses someone the database says may not (404)", async () => {
    s.manage = { data: false, error: null };
    expect(((await authoriseExport(ID)) as Response).status).toBe(404);
    expect(await authoriseIt3d(ID)).toMatchObject({ status: 404 });
  });
});
