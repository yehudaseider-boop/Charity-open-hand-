/**
 * The "Erase this donor (Givezy only)" card on a charity's donor page (review 04/12/2026): shown to Givezy's Admin
 * only, never to the charity's own team, whose page never even asks; and a failed check hides the offer with a plain
 * line instead of taking the page down.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => { throw new Error("REDIRECT"); }, useRouter: () => ({}) }));
const C = "c0000000-0000-0000-0000-000000000001";
const D = "d0000000-0000-0000-0000-000000000001";
let platformAdmin = false;
vi.mock("@/lib/auth", () => ({ requireViewer: async () => ({ userId: "u1", isPlatformAdmin: platformAdmin, managedCharityIds: platformAdmin ? [] : [C] }) }));
vi.mock("@/lib/charity/queries", () => ({ loadCharityForManager: async () => ({ charity: { id: C } }) }));
vi.mock("@/lib/charity/team", () => ({ viewerCan: async () => true }));
vi.mock("@/lib/charity/dashboard-queries", () => ({
  loadDonors: async () => [{ donor_id: D, email: null, phone: null, display_name: "Thandi Mokoena", total_cents: 20000, donation_count: 1, first_paid_at: "2026-03-05T10:00:00Z", last_paid_at: "2026-03-05T10:00:00Z" }],
  loadDonorPaidGifts: async () => [],
  loadCampaignTitles: async () => new Map(),
}));
vi.mock("@/lib/charity/donor-care", () => ({ lapsedDaysFor: async () => 365, listNotes: async () => [], listReminders: async () => [], listTags: async () => [], tagsByDonor: async () => new Map() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const q = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: [], error: null }) };
    return { from: () => q };
  },
}));
vi.mock("@/app/charity-admin/[id]/donors/[donorId]/story", () => ({ DonorStory: () => null, DonorStoryLoading: () => null }));
const noop = async () => ({ ok: true });
vi.mock("@/app/charity-admin/[id]/donors/care-actions", () => ({
  addDonorNote: noop, addDonorReminder: noop, addDonorTag: noop, deleteDonorNote: noop, deleteDonorReminder: noop, editDonorNote: noop, markReminder: noop, removeDonorTag: noop,
}));
vi.mock("@/app/admin/requests/actions", () => ({ eraseDonorRecordForm: async () => ({ ok: false }) }));
const checked: string[] = [];
let check: () => Promise<string> = async () => "recorded";
vi.mock("@/lib/privacy/erase", () => ({ donorRecordErasure: async (donorId: string) => (checked.push(donorId), check()) }));

const { default: DonorPage } = await import("@/app/charity-admin/[id]/donors/[donorId]/page");
const page = async () => renderToStaticMarkup(await DonorPage({ params: Promise.resolve({ id: C, donorId: D }), searchParams: Promise.resolve({}) } as never));

beforeEach(() => {
  platformAdmin = false;
  checked.length = 0;
  check = async () => "recorded";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the erase card on a donor's page", () => {
  it("is never shown to the charity's own team, and isn't even checked for them", async () => {
    const html = await page();
    expect(html).toContain("Thandi Mokoena");
    expect(html).not.toContain("Erase this donor");
    expect(checked).toEqual([]);
  });

  it("is shown to Givezy's Admin for a donor recorded without an email", async () => {
    platformAdmin = true;
    const html = await page();
    expect(checked).toEqual([D]);
    expect(html).toContain("Erase this donor (Givezy only)");
    expect(html).toContain("I have checked this is really the person.");
  });

  it("a failed check doesn't take the page down: it says so plainly and offers nothing", async () => {
    platformAdmin = true;
    check = async () => {
      throw new Error("database down");
    };
    const html = await page();
    expect(html).toContain("Thandi Mokoena");
    expect(html).toContain("couldn&#x27;t check whether this donor can be erased");
    expect(html).not.toContain("I have checked this is really the person.");
  });
});
