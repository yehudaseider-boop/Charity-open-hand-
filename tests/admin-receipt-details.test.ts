/**
 * Givezy staff correcting the details that print on a charity's s18A receipts (06/12/2026): legal name, NPO, PBO and
 * s18A reference numbers, registered address. Only a Givezy admin, only with the service role, every change in the
 * audit trail with what it was and what it is now, the charity's own checks, and the charity told.
 * The database, email and audit log are stand-ins (the database side is in receipt-details-correction-db.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKED_AGAINST_FIELD, receiptDetailValues, SEEN_FIELD, seenDetails } from "@/lib/charity/receipt-details";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let refreshFails = false;
vi.mock("@/lib/charity/public-cache", () => ({
  revalidateCharityPages: async () => {
    if (refreshFails) throw new Error("cache down");
  },
}));
const redirects: string[] = [];
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirects.push(to);
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` });
  },
}));
/** Not a Givezy admin: the guard sends them away before anything is read or written, as requirePlatformAdmin does. */
let isAdmin = true;
vi.mock("@/lib/auth", () => ({
  requirePlatformAdmin: async () => {
    if (!isAdmin) {
      redirects.push("/account?denied=admin");
      throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/account?denied=admin;307;" });
    }
    return { userId: "admin1" };
  },
}));
const audits: { action: string; actorUserId: string; entityId: string; details: Record<string, unknown> }[] = [];
/** The audit log can't be written (it is down, or refuses): the details are already saved by then. */
let auditFails = false;
vi.mock("@/lib/audit", () => ({
  logAudit: async (a: (typeof audits)[number]) => {
    if (auditFails) throw new Error("Audit log write failed: connection lost");
    audits.push(a);
  },
}));
const emails: { to: string; subject: string; text: string }[] = [];
let mailFails = false;
vi.mock("@/lib/email", () => ({
  getEmailTransport: () => ({ send: async (m: (typeof emails)[number]) => (mailFails ? Promise.reject(new Error("mail down")) : (emails.push(m), "sent")) }),
}));
let same: { id: string; name: string; status: string }[] = [];
vi.mock("@/lib/charity/same-number", () => ({ charitiesWithSameNumber: async () => same }));
vi.mock("@/lib/gateway", () => ({ getGateway: () => ({ name: "test" }), GatewayError: class extends Error {} }));

const CHARITY = "11111111-1111-1111-1111-111111111111";
type Row = Record<string, unknown>;
let charity: Row | null;
let contactEmail: string | null;
let updates: { patch: Row; filters: Row }[];
/** Someone else saved in between reading and writing: the guarded update matches nothing. */
let raced = false;
let reads: string[];
/** Receipt runs of this charity being issued right now. */
let runs: { status: string; remaining?: unknown }[] = [];
let runsUnreadable = false;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      reads.push(table);
      const filters: Row = {};
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        maybeSingle: async () => ({ data: table === "charities" ? charity : { contact_email: contactEmail }, error: null }),
        // charityRunUnderway: this charity's runs being issued, or finished with receipts still to issue, any tax year.
        in: async (k: string, vs: string[]) => {
          if (runsUnreadable) return { data: null, error: { message: "connection lost" } };
          return { data: table === "receipt_runs" && filters.charity_id === CHARITY && !("tax_year" in filters) ? runs.filter((r) => vs.includes(String(r[k as "status"]))) : [], error: null };
        },
        update: (patch: Row) => {
          const u = { patch, filters: {} as Row };
          const w = {
            eq: (k: string, v: unknown) => ((u.filters[k] = v), w),
            select: async () => {
              if (raced) return { data: [], error: null };
              updates.push(u);
              return { data: [{ id: CHARITY }], error: null };
            },
          };
          return w;
        },
      };
      return q;
    },
  }),
}));

const { correctReceiptDetails } = await import("@/app/admin/charities/[id]/actions");

const BEFORE = {
  legal_name_en: "Meals Fund NPC",
  npo_number: "123-456 NPO",
  pbo_number: "930012345",
  s18a_reference: "930012345",
  address_line1: "12 Main Road",
  address_line2: null,
  suburb: "Sea Point",
  city: "Cape Town",
  postal_code: "8005",
};

function form(o: Record<string, string> = {}, seen = seenDetails(receiptDetailValues(BEFORE))) {
  const fd = new FormData();
  const all: Record<string, string> = {
    ...Object.fromEntries(Object.entries(BEFORE).map(([k, v]) => [k, v ?? ""])),
    [CHECKED_AGAINST_FIELD]: "PBO approval letter from SARS, 12/03/2024",
    [SEEN_FIELD]: seen,
    ...o,
  };
  for (const [k, v] of Object.entries(all)) fd.set(k, v);
  return fd;
}

async function run(p: Promise<unknown>): Promise<{ ok: boolean; message?: string; fieldErrors?: Record<string, string>; to?: string }> {
  try {
    return (await p) as { ok: boolean };
  } catch (e) {
    if (String((e as { digest?: string }).digest).startsWith("NEXT_REDIRECT")) return { ok: true, to: redirects.at(-1) };
    throw e;
  }
}
const correct = (fd: FormData) => run(correctReceiptDetails(CHARITY, { ok: false }, fd));

beforeEach(() => {
  isAdmin = true;
  charity = { id: CHARITY, slug: "meals", name_en: "Meals Fund", status: "approved", is_s18a: true, updated_at: "2026-12-01T10:00:00Z", ...BEFORE };
  contactEmail = "office@meals.example.co.za";
  updates = [];
  reads = [];
  audits.length = 0;
  emails.length = 0;
  redirects.length = 0;
  mailFails = false;
  raced = false;
  same = [];
  auditFails = false;
  refreshFails = false;
  runs = [{ status: "done", remaining: 0 }, { status: "cancelled" }, { status: "charity_approved" }];
  runsUnreadable = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("who may correct a charity's receipt details", () => {
  it("refuses anyone who isn't a Givezy admin, before anything is read or written", async () => {
    isAdmin = false;
    const r = await correct(form({ address_line1: "21 Main Road" }));
    expect(r.to).toBe("/account?denied=admin");
    expect(reads).toEqual([]);
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);
    expect(emails).toEqual([]);
  });

  it("is only for an approved or suspended charity; an application is sent back instead", async () => {
    for (const status of ["pending_review", "draft", "rejected"]) {
      charity!.status = status;
      const r = await correct(form({ address_line1: "21 Main Road" }));
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/Nothing was changed/);
    }
    charity!.status = "suspended";
    expect((await correct(form({ address_line1: "21 Main Road" }))).to).toBeTruthy();
    expect(updates).toHaveLength(1);
  });
});

describe("saving a correction", () => {
  it("writes only what changed, with the service role, and only if the charity is as it was read", async () => {
    const r = await correct(form({ address_line1: "21 Main Road", pbo_number: "930012346" }));
    expect(r.to).toBe(`/admin/charities/${CHARITY}?corrected=emailed#receipt-details`);
    expect(updates).toEqual([{ patch: { pbo_number: "930012346", address_line1: "21 Main Road" }, filters: { id: CHARITY, updated_at: "2026-12-01T10:00:00Z" } }]);
  });

  it("writes an audit entry with the old and new value of each changed field, and what it was checked against", async () => {
    await correct(form({ legal_name_en: "Meals Fund NPC (RF)", suburb: "", city: "Cape Town" }));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "charity.receipt_details_corrected", actorUserId: "admin1", entityId: CHARITY });
    expect(audits[0].details).toEqual({
      changes: {
        legal_name_en: { from: "Meals Fund NPC", to: "Meals Fund NPC (RF)" },
        suburb: { from: "Sea Point", to: null },
      },
      checked_against: "PBO approval letter from SARS, 12/03/2024",
    });
  });

  it("notes another charity with the same number in the audit entry", async () => {
    same = [{ id: "other", name: "Meals Fund (old)", status: "suspended" }];
    await correct(form({ npo_number: "999-999 NPO" }));
    expect(audits[0].details.same_number_as).toEqual(["other"]);
  });

  it("emails the charity's contact each change with what it was, in plain words", async () => {
    await correct(form({ address_line1: "21 Main Road", address_line2: "Unit 4" }));
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe("office@meals.example.co.za");
    expect(emails[0].subject).toBe("The details on Meals Fund's s18A receipts were corrected");
    expect(emails[0].text).toContain('- Street address: now "21 Main Road" (was "12 Main Road")');
    expect(emails[0].text).toContain('- Unit or building: now "Unit 4" (was left blank)');
    expect(emails[0].text).toContain("s18A receipts already issued are not changed");
    expect(emails[0].text).not.toMatch(/[!—]/);
  });

  it("still saves when the email fails or there is no contact, and the page says to tell the charity", async () => {
    mailFails = true;
    expect((await correct(form({ city: "Cape Town Central" }))).to).toContain("corrected=not-emailed");
    charity!.city = "Cape Town Central";
    contactEmail = null;
    const seen = seenDetails(receiptDetailValues({ ...BEFORE, city: "Cape Town Central" }));
    expect((await correct(form({ city: "Cape Town" }, seen))).to).toContain("corrected=no-contact");
    expect(updates).toHaveLength(2);
  });

  it("never overwrites a change made since the page was opened", async () => {
    const stale = seenDetails(receiptDetailValues({ ...BEFORE, city: "Durban" }));
    const r = await correct(form({ address_line1: "21 Main Road" }, stale));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/nothing was saved/);
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);

    raced = true;
    const r2 = await correct(form({ address_line1: "21 Main Road" }));
    expect(r2.ok).toBe(false);
    expect(r2.message).toMatch(/Someone changed this charity just now, so nothing was saved/);
    expect(audits).toEqual([]);
    expect(emails).toEqual([]);
  });

  it("ignores anything posted beyond the receipt details: status, s18A, address on the site, gateway", async () => {
    const r = await correct(form({ city: "Cape Town Central", status: "draft", is_s18a: "false", slug: "elsewhere", gateway_subaccount_ref: "ACCT_evil", name_en: "Someone else", approved_at: "" }));
    expect(r.to).toBeTruthy();
    expect(updates).toHaveLength(1);
    expect(updates[0].patch).toEqual({ city: "Cape Town Central" });
    expect(Object.keys(audits[0].details.changes as object)).toEqual(["city"]);
  });

  it("refuses while a receipt run for this charity is being issued, and changes nothing", async () => {
    runs.push({ status: "issuing" });
    const r = await correct(form({ address_line1: "21 Main Road" }));
    expect(r).toEqual({ ok: false, message: "This charity's s18A receipts are being issued right now, so nothing was changed. Wait for the run to finish, or, if it has stopped, mark it stopped on the Receipts page, then correct the details." });
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);
    expect(emails).toEqual([]);
  });

  it("refuses while a run of any tax year stopped for time with receipts still to issue (Finish carries on with it)", async () => {
    runs.push({ status: "done", remaining: 3 });
    const r = await correct(form({ address_line1: "21 Main Road" }));
    expect(r).toEqual({ ok: false, message: "A receipt run for this charity stopped part-way with approved s18A receipts still to issue, so nothing was changed. Press Finish on the Receipts page until none are left, then correct the details." });
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);
    expect(emails).toEqual([]);
  });

  it("refuses when the runs can't be checked, and changes nothing", async () => {
    runsUnreadable = true;
    const r = await correct(form({ address_line1: "21 Main Road" }));
    expect(r).toEqual({ ok: false, message: "We couldn't check whether this charity's s18A receipts are being issued. Nothing was changed. Please try again." });
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);
    expect(emails).toEqual([]);
  });

  it("a finished run with nothing left, a cancelled one or one waiting for sign-off doesn't stop a correction", async () => {
    expect((await correct(form({ address_line1: "21 Main Road" }))).to).toBeTruthy();
  });

  it("a page refresh that fails after saving still ends on the saved notice", async () => {
    refreshFails = true;
    const r = await correct(form({ address_line1: "21 Main Road" }));
    expect(r.to).toContain("corrected=emailed");
    expect(audits).toHaveLength(1);
  });

  it("when the audit entry can't be written after saving, says the details were saved, to tell a developer, and still tells the charity", async () => {
    auditFails = true;
    const r = await correct(form({ address_line1: "21 Main Road" }));
    expect(updates).toHaveLength(1);
    expect(r.ok).toBe(false);
    expect(r.to).toBeUndefined();
    expect(r.message).toBe(
      'The corrected details were saved, and new s18A receipts will print them (Street address: now "21 Main Road" (was "12 Main Road")). But Givezy\'s record of the change (the audit trail) wasn\'t saved, so please tell a developer. Don\'t save the correction again. The charity\'s contact was emailed what changed.',
    );
    expect(emails).toHaveLength(1);
    expect(r.message).not.toMatch(/[!—]/);

    mailFails = true;
    charity!.address_line1 = "21 Main Road";
    const seen = seenDetails(receiptDetailValues({ ...BEFORE, address_line1: "21 Main Road" }));
    const r2 = await correct(form({ address_line1: "12 Main Road" }, seen));
    expect(r2.message).toMatch(/tell a developer\. Don't save the correction again\. We couldn't email the charity, so please tell them what changed\.$/);
  });

  it("doesn't list a stored space at the end as a change", async () => {
    charity!.city = "Cape Town ";
    charity!.legal_name_en = " Meals Fund NPC";
    const r = await correct(form());
    expect(r).toEqual({ ok: false, message: "Nothing to save: these are the details already on record." });
    expect(updates).toEqual([]);
  });

  it("saves nothing when nothing changed", async () => {
    const r = await correct(form());
    expect(r).toEqual({ ok: false, message: "Nothing to save: these are the details already on record." });
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);
  });
});

describe("the same checks as the charity's own form", () => {
  const refusedFor = async (o: Record<string, string>, field: string, pattern: RegExp) => {
    const r = await correct(form(o));
    expect(r.ok).toBe(false);
    expect(r.fieldErrors?.[field]).toMatch(pattern);
    expect(r.fieldErrors?.[field]).not.toMatch(/[!—]/);
  };

  it("refuses details that can't be right, and writes nothing", async () => {
    await refusedFor({ legal_name_en: "" }, "legal_name_en", /^Enter the registered legal name$/);
    await refusedFor({ npo_number: "hello" }, "npo_number", /doesn't look like an NPO number. Copy it from the charity's NPO certificate/);
    await refusedFor({ pbo_number: "PBO abc" }, "pbo_number", /doesn't look like a PBO reference number/);
    await refusedFor({ npo_number: "", pbo_number: "", s18a_reference: "" }, "npo_number", /Enter an NPO number or a PBO reference number/);
    await refusedFor({ pbo_number: "" }, "pbo_number", /must have a PBO reference number\. Enter the charity's own PBO reference number from its PBO approval letter from SARS, not the s18A reference number\./);
    await refusedFor({ postal_code: "80051" }, "postal_code", /Postal codes have 4 digits/);
    await refusedFor({ address_line1: "" }, "address_line1", /Enter the street address/);
    await refusedFor({ city: "x".repeat(81) }, "city", /80 characters or fewer/);
    await refusedFor({ s18a_reference: "x".repeat(41) }, "s18a_reference", /40 characters or fewer/);
    await refusedFor({ [CHECKED_AGAINST_FIELD]: "ok" }, CHECKED_AGAINST_FIELD, /what you checked the corrected details against/);
    expect(updates).toEqual([]);
    expect(audits).toEqual([]);
  });

  it("accepts the number shapes the charity's form accepts", async () => {
    const r = await correct(form({ npo_number: "123–456 NPO", pbo_number: "PBO 930 012 346" }));
    expect(r.to).toBeTruthy();
  });

  it("keeps the s18A reference number of a charity that gives s18A receipts", async () => {
    await refusedFor({ s18a_reference: "" }, "s18a_reference", /needs its s18A reference number/);
    charity!.is_s18a = false;
    expect((await correct(form({ s18a_reference: "" }))).to).toBeTruthy();
    expect(updates[0].patch).toEqual({ s18a_reference: null });
  });
});
