/**
 * Review 02/12/2026: the donor and donation downloads (CSV, Excel, Salesforce) say which donors asked not to get this
 * charity's news and appeals, so a charity that mails its list from elsewhere leaves them out. Stand-ins replace the
 * database: the opt-out lookup (noNewsEmails) answers for one address.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const DONORS = [
  { donor_id: "d1", donor_type: "individual", display_name: "Thandi Mokoena", email: "Thandi@Example.com", phone: null, donation_count: 2, total_cents: 5000, first_paid_at: "2026-03-05T10:00:00+02:00", last_paid_at: "2026-09-12T10:00:00+02:00", wants_18a: false, is_anonymous: false },
  { donor_id: "d2", donor_type: "individual", display_name: "Sipho Dlamini", email: "sipho@example.com", phone: null, donation_count: 1, total_cents: 3000, first_paid_at: "2026-04-05T10:00:00+02:00", last_paid_at: "2026-04-05T10:00:00+02:00", wants_18a: false, is_anonymous: false },
];
const asked: string[][] = [];

vi.mock("@/lib/charity/export", () => {
  const res = (body: BodyInit, type: string) => new Response(body, { headers: { "Content-Type": type } });
  return {
    authoriseExport: async () => ({ userId: "u1" }),
    audit: async () => {},
    csvResponse: (text: string) => res(text, "text/csv"),
    xlsxResponse: (file: Buffer) => res(new Uint8Array(file), "application/xlsx"),
  };
});
vi.mock("@/lib/charity/appeals", () => ({
  noNewsEmails: async (_charityId: string, emails: string[]) => {
    asked.push(emails);
    return new Set(["thandi@example.com"]);
  },
}));
vi.mock("@/lib/charity/dashboard-queries", async (orig) => ({
  ...(await orig<typeof import("@/lib/charity/dashboard-queries")>()),
  loadDonors: async () => DONORS,
  loadCampaignTitles: async () => new Map(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const rows = DONORS.map((d, i) => ({
      id: `0000000${i}-0000-4000-8000-000000000000`, donor_id: d.donor_id, status: "paid", amount_cents: 3000, refunded_cents: 0, paid_at: "2026-09-12T10:00:00+02:00", created_at: "2026-09-12T10:00:00+02:00",
      tax_year: 2027, wants_18a: false, is_anonymous: false, message: null, dedication_kind: null, dedication_name: null, donor_type: "individual",
      first_name: d.display_name.split(" ")[0], last_name: d.display_name.split(" ")[1], organisation_name: null, registration_number: null, email: d.email, phone: null,
      recorded_method: null, external_ref: null, campaign_id: null, came_from: null,
    }));
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "order", "range", "gte", "lt", "is", "or"]) q[m] = () => q;
    q.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
    return { from: () => q };
  },
}));

const ctx = { params: Promise.resolve({ id: "6f1c2a52-3b7e-4d0a-9c41-2f6e8d5b7a10" }) } as never;
const csv = async (r: Response) => (await r.text()).replace(/^﻿/, "").split(/\r?\n/).filter(Boolean).map((l) => l.split(","));

describe("downloads say who asked for no news", () => {
  it("donors CSV has a column for it", async () => {
    const { GET } = await import("@/app/charity-admin/[id]/export/donors/route");
    const [head, thandi, sipho] = await csv(await GET(new Request("http://x/charity-admin/x/export/donors"), ctx));
    const col = head.indexOf("No news or appeals");
    expect(col).toBeGreaterThan(-1);
    expect(thandi[col]).toBe("Yes");
    expect(sipho[col]).toBe("No");
    expect(asked.at(-1)).toEqual(["Thandi@Example.com", "sipho@example.com"]);
  });

  it("Salesforce gets its own Email Opt Out field", async () => {
    const { GET } = await import("@/app/charity-admin/[id]/export/donors/route");
    const [head, thandi, sipho] = await csv(await GET(new Request("http://x/charity-admin/x/export/donors?format=salesforce"), ctx));
    // The last column (Description holds commas, so the lines are read from the end).
    expect(head.at(-1)).toBe("Email Opt Out");
    expect(thandi.at(-1)).toBe("TRUE");
    expect(sipho.at(-1)).toBe("FALSE");
  });

  it("donations CSV has the same column", async () => {
    const { GET } = await import("@/app/charity-admin/[id]/export/donations/route");
    const req = Object.assign(new Request("http://x/charity-admin/x/export/donations"), { nextUrl: new URL("http://x/charity-admin/x/export/donations") });
    const [head, first, second] = await csv(await GET(req as never, ctx));
    const col = head.indexOf("No news or appeals");
    expect(col).toBeGreaterThan(-1);
    expect([first[col], second[col]]).toEqual(["Yes", "No"]);
  });

  it("says Yes or No, and nothing when there is no address to check", async () => {
    const { noNewsText } = await import("@/lib/charity/appeals-rules");
    const stopped = new Set(["a@example.com"]);
    expect(noNewsText(" A@Example.com ", stopped)).toBe("Yes");
    expect(noNewsText("b@example.com", stopped)).toBe("No");
    expect(noNewsText(null, stopped)).toBe("");
    expect(noNewsText("erased-abc@erased.invalid", stopped)).toBe("");
  });
});
