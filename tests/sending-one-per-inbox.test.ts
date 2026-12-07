/**
 * Review fixes (12/11/2026), against a small in-memory stand-in for the database that, like the real one, never
 * answers more than 1 000 rows at a time:
 * - one inbox gets an appeal or a journey email once, even when the person is two donors (themselves and their company);
 * - an appeal send that may have gone (a dropped connection) stays "sending", never marked failed or sent again;
 * - the journey's "already gave before it was switched on" check reads every page, so a long-standing donor is never
 *   enrolled as new because another donor's many gifts filled the read.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let nextId = 1;
const MAX_ROWS = 1000;
const UNIQUE: Record<string, string[]> = {
  charity_donor_thanks: ["charity_id", "donor_id", "week_start"],
  charity_journey_sends: ["enrolment_id", "position"],
};
/** Columns a table doesn't have yet (a migration that hasn't run): writing one is refused, as PostgREST does. */
let missingColumns: Record<string, string[]> = {};
const refusedWrites: string[] = [];

function from(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  const sorts: { col: string; asc: boolean }[] = [];
  let slice: [number, number] | null = null;
  let lim = Infinity;
  let op: { kind: "select" } | { kind: "update"; set: Row } | { kind: "delete" } | { kind: "insert"; rows: Row[] } | { kind: "upsert"; rows: Row[]; conflict: string[] } = { kind: "select" };
  const list = () => (tables[table] ??= []);
  const matching = () => list().filter((r) => filters.every((f) => f(r)));
  const run = (): { data: Row[] | null; error: { code: string; message: string } | null } => {
    if (op.kind === "update") {
      const hit = matching();
      for (const r of hit) Object.assign(r, (op as { set: Row }).set);
      return { data: hit, error: null };
    }
    if (op.kind === "delete") {
      const gone = new Set(matching());
      tables[table] = list().filter((r) => !gone.has(r));
      return { data: [...gone], error: null };
    }
    if (op.kind === "insert") {
      const missing = (missingColumns[table] ?? []).find((c) => (op as { rows: Row[] }).rows.some((n) => c in n));
      if (missing) {
        refusedWrites.push(`${table}.${missing}`);
        return { data: null, error: { code: "PGRST204", message: `Could not find the '${missing}' column of '${table}' in the schema cache` } };
      }
      const added: Row[] = [];
      for (const n of op.rows) {
        const keys = UNIQUE[table];
        if (keys && list().some((r) => keys.every((k) => r[k] === n[k]))) return { data: null, error: { code: "23505", message: "duplicate" } };
        const row = { id: `${table}-${nextId++}`, ...n };
        list().push(row);
        added.push(row);
      }
      return { data: added, error: null };
    }
    if (op.kind === "upsert") {
      const added: Row[] = [];
      for (const n of op.rows) {
        const conflict = (op as { conflict: string[] }).conflict;
        if (list().some((r) => conflict.every((c) => r[c] === n[c]))) continue;
        const row = { id: `${table}-${nextId++}`, status: "active", ...n };
        list().push(row);
        added.push(row);
      }
      return { data: added, error: null };
    }
    let out = matching();
    if (sorts.length) {
      out = [...out].sort((a, b) => {
        for (const { col, asc } of sorts) {
          const c = String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0;
          if (c) return c * (asc ? 1 : -1);
        }
        return 0;
      });
    }
    if (table === "charity_journeys") out = out.map((r) => ({ ...r, charities: { status: "approved", name_en: "Meals Fund", slug: "meals" } }));
    out = slice ? out.slice(slice[0], slice[1] + 1) : out;
    return { data: out.slice(0, Math.min(lim, MAX_ROWS)), error: null };
  };
  const q: Record<string, unknown> = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    not: (c: string) => (filters.push((r) => r[c] != null), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), q),
    gt: (c: string, v: string) => (filters.push((r) => String(r[c]) > v), q),
    lte: (c: string, v: string) => (filters.push((r) => String(r[c]) <= v), q),
    lt: (c: string, v: string) => (filters.push((r) => String(r[c]) < v), q),
    order: (col: string, o?: { ascending?: boolean }) => (sorts.push({ col, asc: o?.ascending !== false }), q),
    limit: (n: number) => ((lim = n), q),
    range: (a: number, b: number) => ((slice = [a, b]), q),
    update: (set: Row) => ((op = { kind: "update", set }), q),
    delete: () => ((op = { kind: "delete" }), q),
    insert: (rows: Row | Row[]) => ((op = { kind: "insert", rows: Array.isArray(rows) ? rows : [rows] }), q),
    upsert: (rows: Row | Row[], o: { onConflict: string }) => ((op = { kind: "upsert", rows: Array.isArray(rows) ? rows : [rows], conflict: o.onConflict.split(",") }), q),
    single: async () => {
      const r = run();
      return r.error ? { data: null, error: r.error } : { data: r.data?.[0] ?? null, error: null };
    },
    maybeSingle: async () => {
      const r = run();
      return { data: r.data?.[0] ?? null, error: r.error };
    },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
  };
  return q;
}

/** Hands out waiting appeal recipients, marking them "sending", as the database function does. */
async function rpc(name: string, args: { p_appeal_id: string; p_limit: number }) {
  if (name !== "claim_appeal_recipients") return { data: null, error: { code: "42883", message: `no ${name}` } };
  const rows = (tables.charity_appeal_recipients ?? []).filter((r) => r.appeal_id === args.p_appeal_id && r.status === "waiting").slice(0, args.p_limit);
  for (const r of rows) Object.assign(r, { status: "sending", claimed_at: new Date().toISOString() });
  return { data: rows.map((r) => ({ donor_id: r.donor_id })), error: null };
}

const sent: { to: string; subject: string; picture?: { url: string; alt: string } }[] = [];
/** Addresses whose send throws as a dropped connection would (fetch's "fetch failed"). */
let dropFor = new Set<string>();
/** Addresses for which the email service answers "too many, slow down" (429): nothing goes. */
let busyFor = new Set<string>();
let donorList: Row[] = [];

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from, rpc }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from, rpc }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/charity/charity-actions", () => ({ recordAction: async () => "act1" }));
vi.mock("@/lib/charity/weekly-limit", () => ({ WEEKLY_LIMIT: "One a week.", messagedThisWeek: async () => new Set<string>() }));
/** Monthly donations, for the "Give every month" audience (24/11/2026). */
let monthlyGifts: Row[] = [];
let monthlyRows: Row[] = [];
vi.mock("@/lib/charity/dashboard-queries", () => ({ loadDonors: async () => donorList, loadMonthlyGifts: async () => monthlyGifts, loadMonthlyDonations: async () => monthlyRows }));
/** The Keeping donors rows the database would answer (23/11/2026: emailing a "not since" list). */
let keepingRows: Row[] = [];
const keepingAsked: { taxYear: number }[] = [];
vi.mock("@/lib/charity/keeping-donors-queries", () => ({
  loadKeepingDonors: async (_c: string, w: { taxYear: number }) => (keepingAsked.push({ taxYear: w.taxYear }), keepingRows),
}));
vi.mock("@/lib/charity/donor-care", () => ({ lapsedDaysFor: async () => 365, listSegments: async () => [], listTags: async () => [], tagsByDonor: async () => new Map() }));
vi.mock("@/lib/email", () => {
  class EmailError extends Error {
    constructor(message: string, readonly status?: number) {
      super(message);
    }
  }
  class EmailMaybeSent extends Error {}
  return {
    EmailError,
    EmailMaybeSent,
    isTemporaryRefusal: (e: unknown) => e instanceof EmailError && (e.status === 429 || (e.status ?? 0) >= 500),
    getEmailTransport: () => ({
      name: "resend",
      send: async (m: { to: string; subject: string; picture?: { url: string; alt: string } }) => {
        if (dropFor.has(m.to.toLowerCase())) throw new EmailMaybeSent("fetch failed");
        if (busyFor.has(m.to.toLowerCase())) throw new EmailError("Resend refused the email (429).", 429);
        sent.push({ to: m.to, subject: m.subject, ...(m.picture ? { picture: m.picture } : {}) });
        return "sent";
      },
    }),
  };
});

const { pickAudience, createAppeal, sendAppeal } = await import("@/lib/charity/appeals");
const { runJourneys } = await import("@/lib/charity/journey-store");
const { forgetJourneysV2 } = await import("@/lib/charity/journey-write");

const C = "11111111-1111-4111-8111-111111111111";
const J = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = new Date("2026-11-12T08:00:00+02:00");

const details = (email: string, over: Row = {}) => ({ email, first_name: "Sarah", donor_type: "individual", contact_person: null, erased_at: null, ...over });
const gift = (id: string, donor_id: string, paid_at: string, email: string, over: Row = {}) => ({
  id, charity_id: C, donor_id, status: "paid", gateway: "card", campaign_id: null, paid_at, donation_checkout_details: details(email), ...over,
});
const donor = (donor_id: string, email: string, donor_type = "individual") => ({ donor_id, donor_type, display_name: donor_id, email, phone: null, donation_count: 1, total_cents: 10_000, first_paid_at: "2026-10-01T10:00:00+02:00", last_paid_at: "2026-10-01T10:00:00+02:00", wants_18a: false, is_anonymous: false });

beforeEach(() => {
  sent.length = 0;
  dropFor = new Set();
  busyFor = new Set();
  nextId = 1;
  missingColumns = {};
  refusedWrites.length = 0;
  forgetJourneysV2();
  process.env.SITE_URL = "https://g.test";
  tables = { donations: [], charity_email_opt_outs: [], thank_you_opt_outs: [] };
  donorList = [];
});

describe("emailing a Keeping donors list (23/11/2026)", () => {
  const keeping = (donor_id: string, cents: { this?: number; last?: number; earlier?: number; after?: number }) => ({
    donor_id, this_cents: cents.this ?? 0, last_cents: cents.last ?? 0, earlier_cents: cents.earlier ?? 0, after_cents: cents.after ?? 0,
    last_paid_at: "2025-06-01T10:00:00+02:00", recorded_only: false, display_name: donor_id, email: `${donor_id}@x.co`, phone: null, erased: false,
  });
  beforeEach(() => {
    keepingAsked.length = 0;
    donorList = [donor("ann", "ann@x.co"), donor("ben", "ben@x.co"), donor("cat", "cat@x.co")];
    tables.donations.push(
      gift("g1", "ann", "2025-06-01T10:00:00+02:00", "ann@x.co"),
      gift("g2", "ben", "2026-10-01T10:00:00+02:00", "ben@x.co"),
      gift("g3", "cat", "2023-06-01T10:00:00+02:00", "cat@x.co"),
    );
    // Ann gave last tax year and not since; Ben gave again this year; Cat gave only in an earlier year.
    keepingRows = [keeping("ann", { last: 5_000 }), keeping("ben", { last: 5_000, this: 2_000 }), keeping("cat", { earlier: 3_000 })];
  });

  it("reaches only the donors on that list, and names it the way the page does", async () => {
    const lybunt = await pickAudience(C, { kind: "keeping", list: "lybunt", year: "this" }, NOW);
    expect(lybunt?.donors.map((d) => d.donor_id)).toEqual(["ann"]);
    expect(lybunt?.label).toBe("Gave last tax year, not since");
    const sybunt = await pickAudience(C, { kind: "keeping", list: "sybunt", year: "this" }, NOW);
    expect(sybunt?.donors.map((d) => d.donor_id)).toEqual(["cat"]);
    // The tax year that ends in February 2027 (this one, on 12/11/2026), as on the page.
    expect(keepingAsked[0]).toEqual({ taxYear: 2027 });
  });

  it("looks back from last tax year when the page did", async () => {
    const pick = await pickAudience(C, { kind: "keeping", list: "lybunt", year: "last" }, NOW);
    expect(keepingAsked.at(-1)).toEqual({ taxYear: 2026 });
    expect(pick?.label).toBe("Gave the tax year before last, not since");
  });

  it("leaves out someone who gave again after the list was opened", async () => {
    keepingRows = [keeping("ann", { last: 5_000, this: 1_000 })];
    expect((await pickAudience(C, { kind: "keeping", list: "lybunt", year: "this" }, NOW))?.donors).toEqual([]);
  });
});

describe("an appeal reaches each inbox once", () => {
  it("someone who is two donors (themselves and their company) is on the list once", async () => {
    donorList = [donor("sarah", "sarah@x.co"), donor("sarah-co", " SARAH@x.co ", "company"), donor("ben", "ben@x.co")];
    tables.donations.push(gift("g1", "sarah", "2026-10-01T10:00:00+02:00", "sarah@x.co"), gift("g2", "sarah-co", "2026-10-02T10:00:00+02:00", "SARAH@x.co"), gift("g3", "ben", "2026-10-03T10:00:00+02:00", "ben@x.co"));
    const pick = await pickAudience(C, { kind: "all" }, NOW);
    expect(pick?.donors.map((d) => d.donor_id)).toEqual(["sarah", "ben"]);
  });

  it("an older list with both of them still sends once; a dropped connection leaves that donor 'sending', never failed or resent", async () => {
    donorList = [donor("sarah", "sarah@x.co"), donor("sarah-co", "Sarah@X.co", "company"), donor("ben", "ben@x.co")];
    tables.charity_appeals = [];
    tables.charity_appeal_recipients = [];
    const id = await createAppeal({ charityId: C, userId: "u1", subject: "Winter parcels", body: "Thank you for helping.", audience: { kind: "all" }, pick: { donors: donorList as never, stopped: 0, thisWeek: 0, recordedOnly: 0, label: "All your donors" } });
    for (const r of tables.charity_appeal_recipients) r.status = "waiting";
    dropFor = new Set(["ben@x.co"]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const p = await sendAppeal({ charityId: C, appealId: id, charityName: "Meals Fund", replyTo: null, userId: "u1" });
    err.mockRestore();
    expect(sent.map((m) => m.to)).toEqual(["sarah@x.co"]);
    const status = Object.fromEntries(tables.charity_appeal_recipients.map((r) => [r.donor_id, r.status]));
    expect(status).toEqual({ sarah: "sent", "sarah-co": "skipped", ben: "sending" });
    // "sending" counts as not sent on the page, and is never claimed again by "Send the rest".
    expect(p).toMatchObject({ sent: 1, skipped: 1, failed: 1, waiting: 0 });
  });
});

describe("a thank-you Givy prepared (24/11/2026)", () => {
  const at = (donor_id: string, email: string, last: string, over: Row = {}) => ({ ...donor(donor_id, email), last_paid_at: last, ...over });

  it("its audiences are worked out on the server, from the charity's own donors", async () => {
    donorList = [
      at("ann", "ann@x.co", "2026-11-03T10:00:00+02:00", { wants_18a: true }),
      at("ben", "ben@x.co", "2026-10-30T10:00:00+02:00"),
      at("cat", "cat@x.co", "2026-02-27T10:00:00+02:00", { wants_18a: true }),
    ];
    tables.donations.push(gift("g1", "ann", "2026-11-03T10:00:00+02:00", "ann@x.co"), gift("g2", "ben", "2026-10-30T10:00:00+02:00", "ben@x.co"), gift("g3", "cat", "2026-02-27T10:00:00+02:00", "cat@x.co"));
    monthlyGifts = [{ donor_id: "ben", recurring_id: "r1" }, { donor_id: "cat", recurring_id: "r2" }];
    monthlyRows = [{ recurring_id: "r1", status: "active" }, { recurring_id: "r2", status: "paused" }];
    const ids = async (a: Parameters<typeof pickAudience>[1]) => (await pickAudience(C, a, NOW))?.donors.map((d) => d.donor_id);
    // November so far; this tax year from 1 March (Cat's gift on 27/02/2026 was last tax year).
    expect(await ids({ kind: "gave", period: "this_month" })).toEqual(["ann"]);
    expect(await ids({ kind: "gave", period: "this_tax_year" })).toEqual(["ann", "ben"]);
    expect(await ids({ kind: "monthly" })).toEqual(["ben"]);
    expect(await ids({ kind: "s18a" })).toEqual(["ann", "cat"]);
    expect((await pickAudience(C, { kind: "s18a" }, NOW))?.label).toBe("Asked for an s18A receipt");
  });

  it("also shows in the app, only for donors whose email went and who have a linked app account, once each", async () => {
    donorList = [donor("sarah", "sarah@x.co"), donor("sarah-co", "Sarah@X.co", "company"), donor("ben", "ben@x.co"), donor("cat", "cat@x.co")];
    // Sarah (both records) uses the app; Ben too, but his email may not have gone; Cat has no app account.
    tables.donors = [{ id: "sarah", user_id: "app-sarah" }, { id: "sarah-co", user_id: "app-sarah" }, { id: "ben", user_id: "app-ben" }, { id: "cat", user_id: null }];
    tables.charity_appeals = [];
    tables.charity_appeal_recipients = [];
    tables.donor_messages = [];
    const pick = { donors: donorList as never, stopped: 0, thisWeek: 0, recordedOnly: 0, label: "Gave this month" };
    const id = await createAppeal({ charityId: C, userId: "u1", subject: "Thank you", body: "Thank you for giving this month.", audience: { kind: "gave", period: "this_month" }, pick, inApp: true });
    expect(tables.charity_appeals[0].audience).toEqual({ value: "gave:this_month", inApp: true });
    for (const r of tables.charity_appeal_recipients) r.status = "waiting";
    dropFor = new Set(["ben@x.co"]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await sendAppeal({ charityId: C, appealId: id, charityName: "Meals Fund", replyTo: null, userId: "u1" });
    // Pressing again ("Send the rest") never adds a second copy.
    await sendAppeal({ charityId: C, appealId: id, charityName: "Meals Fund", replyTo: null, userId: "u1" });
    err.mockRestore();
    // One email per inbox still: Sarah once, Cat once; Ben's may not have gone.
    expect(sent.map((m) => m.to).sort()).toEqual(["cat@x.co", "sarah@x.co"]);
    expect(tables.donor_messages.map((m) => ({ user: m.user_id, donor: m.donor_id, appeal: m.appeal_id, subject: m.subject }))).toEqual([{ user: "app-sarah", donor: "sarah", appeal: id, subject: "Thank you" }]);
  });

  it("an ordinary email to donors doesn't show in the app", async () => {
    donorList = [donor("sarah", "sarah@x.co")];
    tables.donors = [{ id: "sarah", user_id: "app-sarah" }];
    tables.charity_appeals = [];
    tables.charity_appeal_recipients = [];
    tables.donor_messages = [];
    const id = await createAppeal({ charityId: C, userId: "u1", subject: "Winter parcels", body: "News from our kitchen.", audience: { kind: "all" }, pick: { donors: donorList as never, stopped: 0, thisWeek: 0, recordedOnly: 0, label: "All your donors" } });
    for (const r of tables.charity_appeal_recipients) r.status = "waiting";
    await sendAppeal({ charityId: C, appealId: id, charityName: "Meals Fund", replyTo: null, userId: "u1" });
    expect(sent.map((m) => m.to)).toEqual(["sarah@x.co"]);
    expect(tables.donor_messages).toEqual([]);
  });
});

describe("the email service saying 'not now' part-way (review 16/11/2026)", () => {
  it("stops the appeal and leaves that donor and everyone after waiting for Send the rest; nothing is lost", async () => {
    donorList = [donor("ann", "ann@x.co"), donor("ben", "ben@x.co"), donor("cat", "cat@x.co")];
    tables.charity_appeals = [];
    tables.charity_appeal_recipients = [];
    const id = await createAppeal({ charityId: C, userId: "u1", subject: "Winter parcels", body: "Thank you for helping.", audience: { kind: "all" }, pick: { donors: donorList as never, stopped: 0, thisWeek: 0, recordedOnly: 0, label: "All your donors" } });
    for (const r of tables.charity_appeal_recipients) r.status = "waiting";
    busyFor = new Set(["ben@x.co"]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const p = await sendAppeal({ charityId: C, appealId: id, charityName: "Meals Fund", replyTo: null, userId: "u1" });
    err.mockRestore();
    expect(sent.map((m) => m.to)).toEqual(["ann@x.co"]);
    const status = Object.fromEntries(tables.charity_appeal_recipients.map((r) => [r.donor_id, r.status]));
    expect(status).toEqual({ ann: "sent", ben: "waiting", cat: "waiting" });
    expect(p).toMatchObject({ sent: 1, failed: 0, waiting: 2 });
    // Send the rest, once the service is happy again: the two who waited get it, nobody twice.
    busyFor = new Set();
    await sendAppeal({ charityId: C, appealId: id, charityName: "Meals Fund", replyTo: null, userId: "u1" });
    expect(sent.map((m) => m.to).sort()).toEqual(["ann@x.co", "ben@x.co", "cat@x.co"]);
  });
});

describe("a journey email reaches each inbox once a run", () => {
  const steps = [1, 2].map((position) => ({ id: `s${position}`, journey_id: J, charity_id: C, position, subject: `Email ${position}`, body: "Thank you for your gift.", wait_days: 7 }));
  const enrol = (id: string, donor_id: string) => ({ id, charity_id: C, journey_id: J, donor_id, status: "active", next_step: 1, attempts: 0, next_due_at: "2026-11-11T08:00:00+02:00", enrolled_at: "2026-11-05T08:00:00+02:00" });

  it("the second place of the same address waits a week instead of a second email", async () => {
    tables.charity_journeys = [{ id: J, kind: "general", campaign_id: null, charity_id: C, enabled: true, switched_on_at: "2026-11-01T00:00:00+02:00" }];
    tables.charity_journey_steps = steps;
    tables.charity_journey_enrolments = [enrol("e1", "sarah"), enrol("e2", "sarah-co"), enrol("e3", "ben")];
    tables.donations.push(
      gift("g1", "sarah", "2026-11-05T08:00:00+02:00", "sarah@x.co"),
      gift("g2", "sarah-co", "2026-11-05T09:00:00+02:00", "Sarah@X.co", { donation_checkout_details: details("Sarah@X.co", { donor_type: "company", contact_person: "Sarah Cohen" }) }),
      gift("g3", "ben", "2026-11-05T10:00:00+02:00", "ben@x.co"),
    );
    const run = await runJourneys(NOW, Date.now() + 10_000);
    expect(sent.map((m) => m.to).sort()).toEqual(["ben@x.co", "sarah@x.co"]);
    expect(run).toMatchObject({ sent: 2, waiting: 1 });
    const e2 = tables.charity_journey_enrolments.find((e) => e.id === "e2")!;
    expect(e2).toMatchObject({ status: "active", next_step: 1 });
    // From the next Monday, as any second message in a week.
    expect(new Date(String(e2.next_due_at)).getTime()).toBe(new Date("2026-11-16T00:00:00+02:00").getTime());
  });

  it("an email with a picture goes out with it (23/11/2026)", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.test";
    const path = `${C}/journey-aaaaaaaa-1111-4111-8111-111111111111.jpg`;
    tables.charity_journeys = [{ id: J, kind: "general", campaign_id: null, charity_id: C, enabled: true, switched_on_at: "2026-11-01T00:00:00+02:00" }];
    tables.charity_journey_steps = [{ ...steps[0], image_path: path, image_alt: "Children at our club" }, steps[1]];
    tables.charity_journey_enrolments = [enrol("e1", "ben")];
    tables.donations.push(gift("g3", "ben", "2026-11-05T10:00:00+02:00", "ben@x.co"));
    await runJourneys(NOW, Date.now() + 10_000);
    expect(sent).toEqual([
      { to: "ben@x.co", subject: "Email 1", picture: { url: `https://proj.supabase.test/storage/v1/object/public/charity-public/${path}`, alt: "Children at our club" } },
    ]);
  });

  it("each email's log row names the picture it carried, or '' for none (07/12/2026)", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.test";
    const path = `${C}/journey-aaaaaaaa-1111-4111-8111-111111111111.jpg`;
    tables.charity_journeys = [{ id: J, kind: "general", campaign_id: null, charity_id: C, enabled: true, switched_on_at: "2026-11-01T00:00:00+02:00" }];
    tables.charity_journey_steps = [{ ...steps[0], image_path: path, image_alt: "Children at our club" }, steps[1]];
    tables.charity_journey_enrolments = [enrol("e1", "ben"), { ...enrol("e2", "ann"), next_step: 2 }];
    tables.donations.push(gift("g3", "ben", "2026-11-05T10:00:00+02:00", "ben@x.co"), gift("g4", "ann", "2026-11-05T11:00:00+02:00", "ann@x.co"));
    await runJourneys(NOW, Date.now() + 10_000);
    expect(sent.map((m) => [m.to, m.picture?.url ?? null])).toEqual([
      ["ben@x.co", `https://proj.supabase.test/storage/v1/object/public/charity-public/${path}`],
      ["ann@x.co", null],
    ]);
    const logs = tables.charity_journey_sends.map((r) => ({ enrolment_id: r.enrolment_id, position: r.position, status: r.status, image_path: r.image_path }));
    expect(logs).toEqual([
      { enrolment_id: "e1", position: 1, status: "sent", image_path: path },
      { enrolment_id: "e2", position: 2, status: "sent", image_path: "" },
    ]);
  });

  it("before the migration (no picture column on the log) the emails still go, logged as before", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.test";
    missingColumns = { charity_journey_sends: ["image_path"] };
    const path = `${C}/journey-aaaaaaaa-1111-4111-8111-111111111111.jpg`;
    tables.charity_journeys = [{ id: J, kind: "general", campaign_id: null, charity_id: C, enabled: true, switched_on_at: "2026-11-01T00:00:00+02:00" }];
    tables.charity_journey_steps = [{ ...steps[0], image_path: path, image_alt: "Children at our club" }, steps[1]];
    tables.charity_journey_enrolments = [enrol("e1", "ben"), enrol("e2", "ann")];
    tables.donations.push(gift("g3", "ben", "2026-11-05T10:00:00+02:00", "ben@x.co"), gift("g4", "ann", "2026-11-05T11:00:00+02:00", "ann@x.co"));
    const run = await runJourneys(NOW, Date.now() + 10_000);
    expect(run).toMatchObject({ sent: 2, failed: 0 });
    expect(sent.map((m) => m.to).sort()).toEqual(["ann@x.co", "ben@x.co"]);
    expect(tables.charity_journey_sends.map((r) => [r.status, "image_path" in r])).toEqual([
      ["sent", false],
      ["sent", false],
    ]);
    // Found out on the first email: the second is logged without the column straight away.
    expect(refusedWrites).toEqual(["charity_journey_sends.image_path"]);
  });

  it("a long-standing donor is never enrolled as new because another donor's many gifts filled the read", async () => {
    tables.charity_journeys = [{ id: J, kind: "general", campaign_id: null, charity_id: C, enabled: true, switched_on_at: "2026-11-01T00:00:00+02:00" }];
    tables.charity_journey_steps = steps;
    tables.charity_journey_enrolments = [];
    // "big" gave 1 500 times before the journey was switched on, "old" once; both gave again after it.
    for (let i = 0; i < 1500; i++) tables.donations.push(gift(`a${String(i).padStart(4, "0")}`, "big", "2026-06-01T10:00:00+02:00", "big@x.co"));
    tables.donations.push(gift("z-old-1", "old", "2026-05-01T10:00:00+02:00", "old@x.co"));
    tables.donations.push(gift("n1", "big", "2026-11-06T10:00:00+02:00", "big@x.co"), gift("n2", "old", "2026-11-07T10:00:00+02:00", "old@x.co"), gift("n3", "new", "2026-11-08T10:00:00+02:00", "new@x.co"));
    await runJourneys(NOW, Date.now() + 10_000);
    expect(tables.charity_journey_enrolments.map((e) => e.donor_id)).toEqual(["new"]);
  });
});
