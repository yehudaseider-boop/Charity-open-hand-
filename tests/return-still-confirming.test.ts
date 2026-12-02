/**
 * Real-person test (02/12/2026): the donate return page's waiting states.
 * - "We're confirming your payment" offered no way to reach a person and no gift reference: it now carries the same
 *   "Need help" line as the declined and not-found states, and the gift's GZ- reference for the donor only.
 * - A new monthly donation's thank-you said only "every month": it now gives the next collection date (the one saved
 *   when the monthly donation started, as "Update my card" shows it) and where to pause or cancel it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));

const ID = "3f9a2c71-0b1d-4e5f-9a8b-123456789abc";
const REC = "9b8a7c6d-0b1d-4e5f-9a8b-123456789abc";
const baseRow = {
  id: ID,
  recurring_id: null as string | null,
  amount_cents: 18_000,
  contribution_cents: 0,
  processing_charge_cents: 0,
  total_charged_cents: 18_000,
  paid_at: "2026-11-11T10:00:00Z",
  wants_18a: false,
  donation_giving_kinds: null,
  charities: { name_en: "Northcliff Meals Fund", slug: "northcliff-meals-fund", impact_en: null, thank_you_en: null },
};
let row = baseRow;
let monthly: { status: string; next_charge_at: string | null } | null = null;
let outcome = "pending";

vi.mock("@/lib/donations/new-card", () => ({
  cardUpdateFor: async () => null,
  newCardPath: () => "",
  monthlyScheduleFor: async () => (monthly ? { nextChargeAt: monthly.next_charge_at ? new Date(monthly.next_charge_at) : null, active: monthly.status === "active" } : null),
}));
vi.mock("@/lib/donations/confirm", () => ({ confirmPayment: async () => outcome, savedOutcome: async () => outcome }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/auth", () => ({ getViewer: async () => null }));
vi.mock("@/lib/rate-limit", () => ({ hitRateLimit: async () => false, ipKeys: (ip: string) => [`ip:${ip}`] }));
vi.mock("@/lib/donations/confirmation-access", () => ({ confirmationAccess: async (_id: string, t?: string) => (t === "good-credential" ? "valid" : "none") }));
const builder = (get: () => unknown) => {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: get(), error: null }) };
  return { from: () => q };
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => builder(() => row) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => builder(() => null) }));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (p: { href: string; children: React.ReactNode }) => createElement("a", { href: p.href }, p.children) };
});
vi.mock("@/app/donate/return/keep-checking", async () => {
  const { createElement } = await import("react");
  return { KeepChecking: (p: { reference?: string }) => createElement("i", { "data-keep-checking": p.reference ?? "" }) };
});

async function page(search: Record<string, string>) {
  const { default: Page } = await import("@/app/donate/return/page");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ reference: ID, ...search }) } as any));
}

beforeEach(() => {
  row = baseRow;
  monthly = null;
  outcome = "pending";
});

describe("still confirming the payment", () => {
  it("gives the donor their reference and a person to reach", async () => {
    const html = await page({ t: "good-credential" });
    expect(html).toContain("We&#x27;re confirming your payment");
    expect(html).toContain('Your reference: <span class="font-mono">GZ-3F9A2C71</span>');
    expect(html).toContain('data-keep-checking="GZ-3F9A2C71"');
    expect(html).toContain("Need help: ");
  });

  it("without the donor's credential: a person to reach, but no reference", async () => {
    const html = await page({});
    expect(html).toContain("Need help: ");
    expect(html).not.toContain("GZ-3F9A2C71");
  });
});

describe("a new monthly donation's thank-you", () => {
  it("says when it is next collected and where to pause or cancel it", async () => {
    outcome = "paid";
    row = { ...baseRow, recurring_id: REC };
    monthly = { status: "active", next_charge_at: "2026-12-11T06:00:00Z" };
    const html = await page({ t: "good-credential" });
    expect(html).toContain(", every month");
    expect(html).toContain("Next collection on 11/12/2026.");
    expect(html).toContain("You can pause or cancel it at any time in your account, under Your monthly donations.");
  });

  it("never invents a date when none is saved", async () => {
    outcome = "paid";
    row = { ...baseRow, recurring_id: REC };
    monthly = { status: "active", next_charge_at: null };
    const html = await page({ t: "good-credential" });
    expect(html).not.toContain("Next collection on");
    expect(html).toContain("You can pause or cancel it at any time in your account, under Your monthly donations.");
  });

  it("a once-off gift says nothing about monthly collections", async () => {
    outcome = "paid";
    const html = await page({ t: "good-credential" });
    expect(html).not.toContain("Next collection on");
    expect(html).not.toContain("pause or cancel");
  });
});
