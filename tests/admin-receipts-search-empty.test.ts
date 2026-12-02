/**
 * Admin, s18A receipts (real-person pass 02/12/2026): a search that matched nothing said "No receipts have been issued
 * yet.", which wasn't true. It now says nothing matches, with a way to clear the search. The reads are stand-ins.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
vi.mock("@/app/admin/receipts/actions", () => new Proxy({}, { get: (_t, name) => (name === "then" ? undefined : async () => ({ ok: true })) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit", "or"]) q[m] = () => q;
      return q;
    },
  }),
}));
vi.mock("@/lib/receipts/admin-reads", () => ({
  adminReceiptsReads: async () => ({ justRan: null, list: { data: [], error: null }, waiting: [], unfinished: [], years: [], unknownEmails: [], pending: [], plans: [] }),
}));

const { default: ReceiptsPage } = await import("@/app/admin/receipts/page");
const page = async (sp: Record<string, string>) => renderToStaticMarkup(await ReceiptsPage({ params: Promise.resolve({}), searchParams: Promise.resolve(sp) } as never));

describe("an s18A receipts search with no matches", () => {
  it("says no receipts match, with a way to clear the search, not that none were issued", async () => {
    const html = await page({ q: "Thandi" });
    expect(html).not.toContain("No receipts have been issued yet.");
    expect(html).toContain("No issued receipts match “Thandi”.");
    expect(html).toMatch(/<a[^>]*href="\/admin\/receipts\?status=issued"[^>]*>Clear the search<\/a>/);
  });

  it("on the Withdrawn tab too", async () => {
    const html = await page({ q: "GZ-1", status: "void" });
    expect(html).toContain("No withdrawn receipts match “GZ-1”.");
    expect(html).toMatch(/href="\/admin\/receipts\?status=void"[^>]*>Clear the search</);
  });

  it("without a search, says none have been issued yet, as before", async () => {
    expect(await page({})).toContain("No receipts have been issued yet.");
  });
});
