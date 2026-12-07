/**
 * Tick and act on the Donors list (07/12/2026): who may act, the 20-an-hour thank-you limit, tagging with Undo, and
 * that only this charity's own donors are ever acted on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type Role = "owner" | "admin" | "fundraiser" | "finance" | "viewer";
let role: Role = "owner";
let status = "approved";
let used = 0;
const sent: string[] = [];
const recorded: { kind: string; details: Record<string, unknown>; undo: unknown }[] = [];
const tagged: string[][] = [];
let hadTag = new Set<string>();

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const OTHER = "99999999-9999-4999-8999-999999999999";
const row = (id: string, name: string) => ({ donor_id: id, display_name: name, email: `${name.toLowerCase()}@example.org`, wants_18a: false, first_paid_at: "2026-01-01T08:00:00Z", last_paid_at: "2026-12-01T08:00:00Z", donation_count: 2, total_cents: 200_000, phone: null, donor_type: "individual", is_anonymous: false });
let rows = [row(A, "Naledi Mokoena"), row(B, "Priya Moodley"), row(C, "David Naidoo")];
let thisWeek = new Set<string>();
/** Thank-yous another press sends between this press reading the limit and its first send. */
let racing = 0;

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("@/lib/auth", () => ({ requireViewer: async () => ({ userId: "u1", email: "me@x.co" }) }));
vi.mock("@/lib/charity/queries", () => ({ loadCharityForManager: async () => ({ charity: { id: "c1", name_en: "Meals Fund", status }, priv: { contact_email: "hello@meals.example" } }) }));
vi.mock("@/lib/charity/team", async () => {
  const p = await import("@/lib/charity/permissions");
  return {
    isOwner: async () => role === "owner",
    viewerCan: async (_c: string, perm: Parameters<typeof p.can>[1]) => p.can(role, perm),
    refusal: async (_c: string, perm: Parameters<typeof p.can>[1]) => (p.can(role, perm) ? null : p.refusedFor(perm)),
  };
});
vi.mock("@/lib/charity/charity-actions", () => ({ recordAction: async (_c: string, _u: string, kind: string, details: Record<string, unknown>, undo: unknown) => (recorded.push({ kind, details, undo }), "a1") }));
let refuseSend: string | null = null;
let maybeSend: string | null = null;
vi.mock("@/lib/charity/thank-you-send", () => ({
  optedOut: async () => new Set<string>(),
  sendDonorThankYou: async (a: { donorId: string }) =>
    a.donorId === refuseSend
      ? { ok: false, message: "Priya Moodley asked not to get thank-you emails." }
      : a.donorId === maybeSend
        ? { ok: false, message: "The connection dropped while sending.", mayHaveSent: true }
        : (sent.push(a.donorId), { ok: true, name: a.donorId }),
}));
vi.mock("@/lib/charity/appeals", () => ({ donorsWhoGaveOnGivezy: async () => new Set(rows.map((r) => r.donor_id)), noNewsEmails: async () => new Set<string>() }));
vi.mock("@/lib/charity/weekly-limit", () => ({ messagedThisWeek: async () => thisWeek }));
vi.mock("@/lib/charity/dashboard-queries", () => ({ loadDonors: async () => rows }));
vi.mock("@/lib/charity/donor-view-store", () => ({
  donorIdsInView: async (_c: string, query: string) => {
    const { parseView } = await import("@/lib/charity/donor-view");
    const view = parseView(Object.fromEntries(new URLSearchParams(query)), { taxYear: true }).view;
    // The view's own filter: here a search, worked out from the rows (never from ids the browser sent).
    const ids = rows.filter((r) => !view.q || r.display_name.toLowerCase().includes(view.q.toLowerCase())).map((r) => r.donor_id);
    return { ids, charityIds: new Set(rows.map((r) => r.donor_id)), data: { rows }, view };
  },
}));
vi.mock("@/lib/charity/donor-care", () => ({
  TooManyTags: class extends Error {},
  tagNamed: async (_c: string, name: string) => ({ id: "t1", name }),
  tagDonors: async (_c: string, ids: string[]) => (tagged.push(ids), ids.filter((id) => !hadTag.has(id))),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimitUsed: async () => used,
  hitRateLimit: async () => (used >= 20 ? true : (used++, false)),
  // Counted first, then taken back when asked (as the real ones: each attempt is a row until forgotten).
  takeAttempt: async () => ((used += racing + 1), (racing = 0), { limited: used > 20, ids: [`r${used}`] }),
  forgetAttempts: async (ids: string[]) => {
    used -= ids.length;
  },
}));
vi.mock("@/lib/request-origin", () => ({ ownSiteHosts: () => ["givezy.co.za"] }));

const { checkChosen, tagChosen, thankChosen } = await import("@/app/charity-admin/[id]/donors/bulk-actions");

const form = (o: { ids?: string[]; all?: boolean; view?: string; body?: string; name?: string }) => {
  const f = new FormData();
  for (const id of o.ids ?? []) f.append("donor", id);
  if (o.all) f.set("all", "1");
  f.set("view", o.view ?? "");
  if (o.body !== undefined) f.set("body", o.body);
  if (o.name !== undefined) f.set("name", o.name);
  return f;
};
const idle = { state: "idle" as const };
const back = "/charity-admin/c1/donors?monthly=1";

beforeEach(() => {
  role = "owner";
  status = "approved";
  used = 0;
  racing = 0;
  sent.length = 0;
  recorded.length = 0;
  tagged.length = 0;
  hadTag = new Set();
  thisWeek = new Set();
  refuseSend = null;
  maybeSend = null;
  rows = [row(A, "Naledi Mokoena"), row(B, "Priya Moodley"), row(C, "David Naidoo")];
});

describe("roles", () => {
  it("owner, admin and fundraiser may thank, tag and email", async () => {
    for (const r of ["owner", "admin", "fundraiser"] as Role[]) {
      role = r;
      const c = await checkChosen("c1", "thank", idle, form({ ids: [A] }));
      expect(c.state).toBe("checked");
    }
  });
  it("finance and viewers can't, and nothing is sent or tagged", async () => {
    for (const r of ["finance", "viewer"] as Role[]) {
      role = r;
      expect((await checkChosen("c1", "email", idle, form({ ids: [A] }))).state).toBe("refused");
      expect((await thankChosen("c1", back, { ok: false }, form({ ids: [A], body: "Thank you" }))).ok).toBe(false);
      expect((await tagChosen("c1", back, { ok: false }, form({ ids: [A], name: "Volunteer" }))).ok).toBe(false);
    }
    expect(sent).toEqual([]);
    expect(tagged).toEqual([]);
  });
  it("only while the page is live", async () => {
    status = "submitted";
    const r = await tagChosen("c1", back, { ok: false }, form({ ids: [A], name: "Volunteer" }));
    expect(r).toEqual({ ok: false, message: "You can thank, tag or email donors once your page is live. Nothing was changed." });
  });
});

describe("only this charity's donors", () => {
  it("a ticked id that isn't one of this charity's donors is dropped", async () => {
    const c = await checkChosen("c1", "thank", idle, form({ ids: [A, OTHER] }));
    expect(c.state === "checked" && c.chosen).toBe(1);
    await expect(tagChosen("c1", back, { ok: false }, form({ ids: [OTHER, B], name: "Volunteer" }))).rejects.toThrow(/redirect/);
    expect(tagged).toEqual([[B]]);
  });
  it("nobody of theirs: nothing happens, said plainly", async () => {
    const r = await tagChosen("c1", back, { ok: false }, form({ ids: [OTHER], name: "Volunteer" }));
    expect(r.message).toMatch(/Nothing was tagged/);
    expect(tagged).toEqual([]);
  });
  it("choose all is worked out again from the view, whatever ids come with it", async () => {
    const c = await checkChosen("c1", "thank", idle, form({ all: true, ids: [OTHER], view: "q=priya" }));
    expect(c.state === "checked" && c.chosen).toBe(1);
    const e = await checkChosen("c1", "email", idle, form({ all: true, ids: [OTHER], view: "group=repeat" }));
    expect(e.state === "checked" && e.emailTo).toBe("view:group=repeat");
  });
  it("choose all with a search on can't be emailed: the search isn't carried, and nothing is sent", async () => {
    const c = await checkChosen("c1", "email", idle, form({ all: true, view: "q=priya" }));
    expect(c.state).toBe("refused");
    expect(c.state === "refused" && c.message).toMatch(/Take the search off/);
    // Thank isn't a link, so the search can be used.
    expect((await checkChosen("c1", "thank", idle, form({ all: true, view: "q=priya" }))).state).toBe("checked");
  });
  it("email carries up to 25 ticked ids in the address; more must go by the view", async () => {
    const c = await checkChosen("c1", "email", idle, form({ ids: [A, B] }));
    expect(c.state === "checked" && c.emailTo).toBe(`chosen:${A},${B}`);
    rows = Array.from({ length: 26 }, (_, i) => row(`${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`, `Donor ${i}`));
    const many = await checkChosen("c1", "email", idle, form({ ids: rows.map((r) => r.donor_id) }));
    expect(many.state).toBe("refused");
    expect(many.state === "refused" && many.message).toMatch(/up to 25/);
  });
});

describe("thank: 20 an hour", () => {
  it("says how many can go now", async () => {
    used = 19;
    const c = await checkChosen("c1", "thank", idle, form({ ids: [A, B, C] }));
    expect(c.state === "checked" && c.now).toBe(1);
  });
  it("sends only up to the limit, and the done panel says how many of how many and points to Email donors", async () => {
    used = 18;
    await expect(thankChosen("c1", back, { ok: false }, form({ ids: [A, B, C], body: "Thank you for giving." }))).rejects.toThrow(/redirect:\/charity-admin\/c1\/donors\?monthly=1&done=a1/);
    expect(sent).toEqual([A, B]);
    expect(recorded[0].kind).toBe("donors_thanked");
    expect(recorded[0].details).toMatchObject({ sent: 2, chosen: 3, overHour: 1 });
    expect(recorded[0].undo).toBeNull();
  });
  it("none left this hour: nothing sent, words kept", async () => {
    used = 20;
    const r = await thankChosen("c1", back, { ok: false }, form({ ids: [A], body: "Thank you." }));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Nothing was sent, and your words are kept/);
    expect(sent).toEqual([]);
  });
  it("someone messaged this week is left out, with when they can be thanked", async () => {
    thisWeek = new Set([C]);
    await expect(thankChosen("c1", back, { ok: false }, form({ ids: [A, B, C], body: "Thank you." }))).rejects.toThrow(/redirect/);
    expect(sent).toEqual([A, B]);
    expect(String(recorded[0].details.leftOut)).toMatch(/David N\..* already had a message from you this week.*from Monday \d\d\/\d\d\/\d{4}/);
    expect(recorded[0].details.laterId).toBe(C);
  });
  it("a refusal at sending names the donor by first name and initial only, in the record and the panel", async () => {
    refuseSend = B;
    await expect(thankChosen("c1", back, { ok: false }, form({ ids: [A, B], body: "Thank you." }))).rejects.toThrow(/redirect/);
    const left = String(recorded[0].details.leftOut).replace(/[\u2066-\u2069]/g, "");
    expect(left).toMatch(/^Priya M\. wasn't sent one/);
    expect(left).not.toMatch(/Moodley/);
  });
  it("only thank-yous that went count towards the hour: one refused at sending gives its place back", async () => {
    refuseSend = B;
    used = 5;
    await expect(thankChosen("c1", back, { ok: false }, form({ ids: [A, B, C], body: "Thank you." }))).rejects.toThrow(/redirect/);
    expect(sent).toEqual([A, C]);
    expect(used).toBe(7);
    expect(recorded[0].details).toMatchObject({ sent: 2, chosen: 3, overHour: 0 });
  });
  it("one that may have gone (the connection dropped) keeps its place, and the panel says we can't tell", async () => {
    maybeSend = B;
    used = 5;
    await expect(thankChosen("c1", back, { ok: false }, form({ ids: [A, B, C], body: "Thank you." }))).rejects.toThrow(/redirect/);
    maybeSend = null;
    expect(sent).toEqual([A, C]);
    expect(used).toBe(8);
    expect(String(recorded[0].details.leftOut)).toMatch(/can't tell whether it went/);
    expect(String(recorded[0].details.leftOut)).not.toMatch(/a check just before sending stopped it/);
  });
  it("one refused by the hour's limit (another press got there first) doesn't count either", async () => {
    used = 18;
    // 2 places were left when this press read the limit; another press takes one before this one's first send.
    racing = 1;
    await expect(thankChosen("c1", back, { ok: false }, form({ ids: [A, B, C], body: "Thank you." }))).rejects.toThrow(/redirect/);
    expect(sent).toEqual([A]);
    expect(used).toBe(20);
    expect(recorded[0].details).toMatchObject({ sent: 1, chosen: 3, overHour: 2 });
  });
  it("an empty thank-you is refused before anything else", async () => {
    const r = await thankChosen("c1", back, { ok: false }, form({ ids: [A], body: "  " }));
    expect(r.fieldErrors?.body).toBeTruthy();
    expect(sent).toEqual([]);
  });
});

describe("tag with Undo", () => {
  it("records only the donors it tagged, for Undo", async () => {
    hadTag = new Set([B]);
    await expect(tagChosen("c1", back, { ok: false }, form({ ids: [A, B], name: "Volunteer" }))).rejects.toThrow(/done=a1/);
    expect(recorded[0]).toEqual({
      kind: "donors_tagged",
      details: expect.objectContaining({ tag: "Volunteer", tagId: "t1", added: 1, had: 1 }),
      undo: { type: "untag", tagId: "t1", donorIds: [A] },
    });
  });
  it("nobody new: no Undo to offer", async () => {
    hadTag = new Set([A]);
    await expect(tagChosen("c1", back, { ok: false }, form({ ids: [A], name: "Volunteer" }))).rejects.toThrow(/redirect/);
    expect(recorded[0].undo).toBeNull();
  });
  it("a bad tag name is refused, nothing tagged", async () => {
    const r = await tagChosen("c1", back, { ok: false }, form({ ids: [A], name: "" }));
    expect(r.fieldErrors?.name).toBeTruthy();
    expect(tagged).toEqual([]);
  });
  it("never redirects off the Donors page", async () => {
    await expect(tagChosen("c1", "https://evil.example/x", { ok: false }, form({ ids: [A], name: "Volunteer" }))).rejects.toThrow(/redirect:\/charity-admin\/c1\/donors\?done=a1/);
  });
});
