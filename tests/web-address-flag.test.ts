/**
 * Web addresses in a charity's appeal or thank-you words are flagged for a look, not blocked (Yehuda, 07/12/2026,
 * decision 10; "Security check of 18/11/2026", point 1). Outside links stay refused as before (review 02/12/2026);
 * a link to Givezy itself is safe and not flagged (07/12/2026); what slips past (written out, a number address) is
 * flagged: to the charity before it sends, and to Givezy in Admin, Emails with a web address.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WEB_ADDRESS_FLAG, hasWebAddress, mentionsWebAddress, webAddressesIn } from "@/lib/charity/thank-you-note";
import { checkAppeal } from "@/lib/charity/appeals-rules";
import { checkThankYou } from "@/lib/charity/thank-you";
import { checkJourneySteps } from "@/lib/charity/journey";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let failing: string | null = null;
const reads: string[] = [];
const narrowed: string[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: ((r: Row) => boolean)[] = [];
      let from = 0;
      let to = Infinity;
      reads.push(table);
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), q),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
        // Postgres's "~*": the pattern is written so JavaScript reads it the same way.
        filter: (c: string, op: string, v: string) => {
          if (op !== "imatch") throw new Error(`unexpected filter ${op}`);
          narrowed.push(table);
          filters.push((r) => new RegExp(v, "i").test(String(r[c])));
          return q;
        },
        order: () => q,
        range: (a: number, b: number) => ((from = a), (to = b), q),
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve(failing === table ? { data: null, error: { message: "database down" } } : { data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(from, to + 1), error: null }).then(ok),
      };
      return q;
    },
  }),
}));

const { flagged, loadFlaggedEmails, MAYBE_ADDRESS, PAGE, READ_CAP } = await import("@/lib/charity/flagged-emails");
const { default: FlaggedEmailsPage } = await import("@/app/admin/emails/page");
const { ThankYouForm } = await import("@/app/charity-admin/[id]/thank-donors/forms");

const OWN = ["givezy.co.za", "test.givezy.co.za"];

describe("what is flagged", () => {
  it("the charity's line, in plain words", () => {
    expect(WEB_ADDRESS_FLAG).toBe("Your message has a web address in it. Check it's one you mean to send.");
  });

  it.each([
    "Read more at https://kitchen.example/winter",
    "See www.kitchen.org.za",
    "Our site kitchen.org.za has photos",
    "Visit kitchen dot org for more",
    "Visit kitchen (dot) com",
    "Visit kitchen [dot] co . za",
    "kitchen . org . za",
    "Photos at 196.25.1.200/winter",
    "Photos at 196.25.1.200",
  ])("flags %s", (text) => {
    expect(mentionsWebAddress(text, OWN)).toBe(true);
    // Everything flagged is caught by the database's wide net too, so the admin list doesn't miss it.
    expect(new RegExp(MAYBE_ADDRESS, "i").test(text)).toBe(true);
  });

  it("doesn't flag a link to Givezy's own addresses, but does once it isn't one of ours", () => {
    expect(mentionsWebAddress("Give again on givezy.co.za/c/kitchen", OWN)).toBe(false);
    expect(mentionsWebAddress("Give again on https://www.givezy.co.za/c/kitchen", OWN)).toBe(false);
    expect(mentionsWebAddress("Give again on givezy.co.za.evil.example/c/kitchen", OWN)).toBe(true);
    expect(mentionsWebAddress("Give again on givezy.co.za/c/kitchen or kitchen dot org", OWN)).toBe(true);
    // Written out, ours isn't flagged either (review 07/12/2026); a look-alike around it is.
    expect(mentionsWebAddress("Give again on givezy dot co dot za", OWN)).toBe(false);
    expect(mentionsWebAddress("Give again on www (dot) givezy [dot] co . za, thank you.", OWN)).toBe(false);
    expect(mentionsWebAddress("Give again on GIVEZY DOT CO DOT ZA", OWN)).toBe(false);
    expect(mentionsWebAddress("Give again on evil dot givezy dot co dot za", OWN)).toBe(true);
    expect(mentionsWebAddress("Give again on givezy dot co dot za dot evil dot com", OWN)).toBe(true);
    expect(mentionsWebAddress("Give again on givezy dot co dot za, or kitchen dot org", OWN)).toBe(true);
    expect(webAddressesIn("Give again on givezy dot co dot za, or kitchen dot org", 5, OWN)).toEqual(["kitchen dot org"]);
    // Without our hosts, written out it is flagged.
    expect(mentionsWebAddress("Give again on givezy dot co dot za")).toBe(true);
    // Without the site's hosts (none set), any address is flagged.
    expect(mentionsWebAddress("Give again on givezy.co.za/c/kitchen")).toBe(true);
  });

  it.each([
    "Thank you. Me and the team are so grateful.",
    "R1 250 fed 3.5 tonnes of food, e.g. our winter parcels.",
    "Write to info@kitchen.org.za with any questions.",
    "Our next drive is on 07.12.2026 at 10.30.",
    "We rated it 4.5/5 and served 1.250.000 meals",
    "",
  ])("doesn't flag %s", (text) => {
    expect(mentionsWebAddress(text, OWN)).toBe(false);
  });

  it("is a step past the block: outside addresses are still refused, a link to Givezy goes through unflagged", () => {
    const outside = checkAppeal({ subject: "Winter parcels", body: "Read more at kitchen.org.za please" }, OWN);
    expect(outside.ok).toBe(false);
    const own = checkAppeal({ subject: "Winter parcels", body: "Give again at givezy.co.za/c/kitchen, thank you." }, OWN);
    expect(own.ok).toBe(true);
    expect(mentionsWebAddress(own.ok ? own.body : "", OWN)).toBe(false);
    // Written out, it isn't a link the checks know, so it goes through, flagged.
    const written = checkThankYou("Thank you so much. See kitchen dot org for photos.", OWN);
    expect(written.ok).toBe(true);
    expect(hasWebAddress("See kitchen dot org for photos.")).toBe(false);
    expect(mentionsWebAddress("See kitchen dot org for photos.", OWN)).toBe(true);
  });

  it("donor journey emails: a typed address is still refused, a written-out one is saved and flagged in the editor", () => {
    const step = (body: string) => [{ subject: "Welcome to the kitchen", body, waitDays: "0" }];
    expect(checkJourneySteps(step("Thank you, see kitchen.org.za for photos.")).ok).toBe(false);
    const written = checkJourneySteps(step("Thank you, see kitchen dot org for photos."));
    expect(written.ok).toBe(true);
    expect(mentionsWebAddress(written.ok ? written.steps[0].body : "")).toBe(true);
    const editor = readFileSync(join(process.cwd(), "src/app/charity-admin/[id]/journey/editor.tsx"), "utf8");
    expect(editor).toContain("const flagged = !link && mentionsWebAddress(");
    expect(editor).toContain("{WEB_ADDRESS_FLAG}");
  });

  it("names the addresses for Givezy, as plain text, at most five", () => {
    expect(webAddressesIn("Give at (givezy.co.za/c/kitchen). Or kitchen dot org, or 196.25.1.200.")).toEqual(["givezy.co.za/c/kitchen", "196.25.1.200", "kitchen dot org"]);
    expect(webAddressesIn("Give at (givezy.co.za/c/kitchen). Or kitchen dot org, or 196.25.1.200.", 5, OWN)).toEqual(["196.25.1.200", "kitchen dot org"]);
    expect(webAddressesIn("a.com b.com c.com d.com e.com f.com g.com")).toHaveLength(5);
    expect(webAddressesIn("Nothing here, info@kitchen.org.za")).toEqual([]);
  });
});

describe("Admin, Emails with a web address", () => {
  const C1 = "c0000000-0000-0000-0000-000000000001";
  const C2 = "c0000000-0000-0000-0000-000000000002";
  const now = new Date("2026-12-07T10:00:00+02:00");

  it("keeps only flagged words, newest first, one line for the same personal thank-you to many", () => {
    const out = flagged([
      { kind: "appeal", charityId: C1, sentAt: "2026-12-01T10:00:00Z", subject: "Winter", body: "No links here at all." },
      { kind: "appeal", charityId: C1, sentAt: "2026-12-02T10:00:00Z", subject: "See www.kitchen.org", body: "Words" },
      { kind: "personal_thank_you", charityId: C2, sentAt: "2026-12-03T10:00:00Z", subject: null, body: "Thanks, see kitchen.org/x" },
      { kind: "personal_thank_you", charityId: C2, sentAt: "2026-12-04T10:00:00Z", subject: null, body: "Thanks, see kitchen.org/x" },
      { kind: "personal_thank_you", charityId: C2, sentAt: "2026-12-05T10:00:00Z", subject: null, body: "Thanks, give again at givezy.co.za/c/x" },
    ], OWN);
    expect(out.map((e) => [e.kind, e.sentAt, e.copies, e.addresses])).toEqual([
      ["personal_thank_you", "2026-12-04T10:00:00Z", 2, ["kitchen.org/x"]],
      ["appeal", "2026-12-02T10:00:00Z", 1, ["www.kitchen.org"]],
    ]);
  });

  it("reads the last 90 days of appeals, monthly and personal thank-yous and the saved journey emails, and shows them with the charity's name, addresses never as links", async () => {
    failing = null;
    vi.stubEnv("SITE_URL", "https://givezy.co.za");
    tables = {
      charity_appeals: [
        { charity_id: C1, subject: "Winter parcels", body: "Give at kitchen dot org", created_at: "2026-12-05T08:00:00Z" },
        { charity_id: C1, subject: "Our own page", body: "Give at givezy.co.za/c/kitchen", created_at: "2026-12-06T08:00:00Z" },
        { charity_id: C1, subject: "Old one", body: "kitchen dot org", created_at: "2026-08-01T08:00:00Z" },
      ],
      charity_journey_steps: [
        { journey_id: "j1", position: 2, charity_id: C1, subject: "Still with us", body: "Photos at kitchen (dot) org", updated_at: "2026-06-01T08:00:00Z" },
        { journey_id: "j1", position: 1, charity_id: C1, subject: "Welcome", body: "Thank you for joining us.", updated_at: "2026-06-01T08:00:00Z" },
        { journey_id: "j2", position: 1, charity_id: C2, subject: "See kitchen dot org", body: "Thank you for joining us.", updated_at: "2025-01-01T08:00:00Z" },
        { journey_id: "j2", position: 2, charity_id: C2, subject: "See kitchen dot org", body: "And kitchen dot org again.", updated_at: "2025-01-01T08:00:00Z" },
      ],
      charity_thank_yous: [{ charity_id: C2, body: "Thank you, see kitchen dot org", sent_at: "2026-12-01T08:00:00Z" }],
      charity_donor_thanks: [
        { charity_id: C2, kind: "thank_you", body: "Thanks, 196.25.1.200", sent_at: "2026-11-20T08:00:00Z" },
        { charity_id: C2, kind: "journey", body: "givezy.co.za journey claim", sent_at: "2026-11-20T08:00:00Z" },
      ],
      charities: [{ id: C1, name_en: "Soup Kitchen" }, { id: C2, name_en: "Shelter <b>Trust</b>" }],
    };
    const read = await loadFlaggedEmails(now);
    // Journey emails however long ago they were saved, each once, whether the address is in the subject or the words.
    expect(read.emails.map((e) => e.kind)).toEqual(["appeal", "thank_you", "personal_thank_you", "journey", "journey", "journey"]);
    expect(read.mayBeMore).toBe(false);
    // The thank-yous are narrowed in the database first.
    expect(narrowed).toEqual(expect.arrayContaining(["charity_thank_yous", "charity_donor_thanks", "charity_journey_steps"]));
    expect(read.names.get(C2)).toBe("Shelter <b>Trust</b>");

    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      const html = renderToStaticMarkup(await FlaggedEmailsPage());
      expect(html).toContain("05/12/2026 · News or appeal");
      expect(html).toContain("Saved 01/06/2026 · Donor journey email");
      expect(html).not.toContain("Our own page");
      expect(html).toContain("Monthly thank-you");
      expect(html).toContain("Personal thank-you");
      expect(html).toContain("kitchen dot org");
      expect(html).not.toContain("Old one");
      // The charity's name is escaped; the addresses are text, not links.
      expect(html).toContain("Shelter &lt;b&gt;Trust&lt;/b&gt;");
      expect(html).not.toMatch(/href="[^"]*(givezy\.co\.za|kitchen|196\.25)/);
      expect(html).not.toContain("!");
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("pages through, so one big send of plain thank-yous hides nothing, and says so when it stops at the cap", async () => {
    failing = null;
    const plain = Array.from({ length: 2 * PAGE + 100 }, (_, i) => ({ id: `p${i}`, charity_id: C1, kind: "thank_you", body: "Thank you for your gift this month.", sent_at: "2026-12-06T08:00:00Z" }));
    const linked = Array.from({ length: PAGE + 5 }, (_, i) => ({ id: `l${i}`, charity_id: C2, kind: "thank_you", body: "Thanks, see kitchen dot org", sent_at: "2026-12-05T08:00:00Z" }));
    tables = { charity_appeals: [], charity_thank_yous: [], charity_donor_thanks: [...plain, ...linked, { id: "x", charity_id: C1, kind: "thank_you", body: "Photos on 196.25.1.200", sent_at: "2026-12-01T08:00:00Z" }], charities: [] };
    reads.length = 0;
    const read = await loadFlaggedEmails(now, []);
    expect(read.emails.map((e) => [e.charityId, e.copies])).toEqual([[C2, PAGE + 5], [C1, 1]]);
    expect(read.mayBeMore).toBe(false);
    expect(reads.filter((t) => t === "charity_donor_thanks")).toHaveLength(2);

    // Plain journey emails, however many, don't count towards the cap.
    tables.charity_journey_steps = Array.from({ length: READ_CAP + 1 }, (_, i) => ({ journey_id: `j${i}`, position: 1, charity_id: C1, subject: "Welcome", body: "Thank you for joining us.", updated_at: "2024-01-01T08:00:00Z" }));
    expect((await loadFlaggedEmails(now, [])).mayBeMore).toBe(false);
    tables.charity_journey_steps = [];

    tables.charity_appeals = Array.from({ length: READ_CAP + 1 }, (_, i) => ({ id: `a${i}`, charity_id: C1, subject: "News", body: "Plain words.", created_at: "2026-12-06T08:00:00Z" }));
    expect((await loadFlaggedEmails(now, [])).mayBeMore).toBe(true);
    tables.charity_appeals = [];
  });

  it("says so plainly when nothing is flagged, and when it couldn't load", async () => {
    tables = { charity_appeals: [], charity_thank_yous: [], charity_donor_thanks: [], charity_journey_steps: [], charities: [] };
    failing = null;
    expect(renderToStaticMarkup(await FlaggedEmailsPage())).toContain("No emails to donors with a web address in the last 90 days.");
    failing = "charity_thank_yous";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const html = renderToStaticMarkup(await FlaggedEmailsPage());
    expect(html).toContain("We couldn&#x27;t load the emails just now. Nothing was changed. Refresh the page to try again.");
    failing = null;
  });
});

describe("the charity sees the flag before sending", () => {
  it("the monthly thank-you form shows it, and adds it to the ask-first line, when the words have a web address", () => {
    const action = async () => ({ ok: false });
    const flaggedHtml = renderToStaticMarkup(createElement(ThankYouForm, { action, defaultBody: "Thank you, see our photos at kitchen dot org", confirm: "Send it?", ownHosts: OWN }));
    expect(flaggedHtml).toContain("Your message has a web address in it. Check it&#x27;s one you mean to send.");
    const own = renderToStaticMarkup(createElement(ThankYouForm, { action, defaultBody: "Thank you, give again at givezy.co.za/c/kitchen", confirm: "Send it?", ownHosts: OWN }));
    expect(own).not.toContain("web address");
    const clean = renderToStaticMarkup(createElement(ThankYouForm, { action, defaultBody: "Thank you for your gift this month.", confirm: "Send it?" }));
    expect(clean).not.toContain("web address");
  });
});
