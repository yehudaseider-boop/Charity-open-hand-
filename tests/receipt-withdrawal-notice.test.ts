/**
 * Code review 02/12/2026: a donor is emailed, once, when an s18A receipt they were sent is withdrawn (a refund, a
 * chargeback, or Withdraw in Admin). A failed send is recorded for Admin, s18A receipts with "Send the email again";
 * a send that may have gone is never sent again by itself. The database and the email service are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWithdrawalEmail } from "@/lib/receipts/withdrawal-email";
import type { ReceiptDetails } from "@/lib/receipts/details";

vi.mock("server-only", () => ({}));

const details = {
  receipt_reference: "NMF-2027-0001",
  charity: { legal_name_en: "Northcliff Meals Fund NPC", npo_number: null, pbo_number: "930012345", s18a_reference: null, address: ["1 Main Road"] },
  donor: { donor_type: "individual", name: "Thandi Mokoena", registration_number: null, id_number_last4: "1234", tax_reference_last4: null, address: ["2 Oak Street"] },
  donations: [{ date: "01/10/2026", amount_cents: 50_000 }],
  tax_year: 2027,
  period: "01/03/2026 to 28/02/2027",
  wording: { title: "Section 18A receipt", statement: "..." },
  issued_on: "02/03/2027",
} as unknown as ReceiptDetails & { receipt_reference: string };

describe("the email", () => {
  it("says plainly which s18A receipt was withdrawn, why, and what happens next", () => {
    const m = buildWithdrawalEmail({ details, reference: "NMF-2027-0001", why: "refunded", siteUrl: "https://givezy.co.za/", platformName: "Givezy" });
    expect(m.subject).toBe("Your s18A receipt NMF-2027-0001 from Northcliff Meals Fund NPC has been withdrawn");
    expect(m.text).toContain("Dear Thandi,");
    expect(m.text).toContain("because a donation on it was refunded");
    expect(m.text).toContain("Please don't use it for your tax return");
    expect(m.text).toContain("https://givezy.co.za/account");
    expect(m.text).toContain("Givezy, on behalf of Northcliff Meals Fund NPC");
    expect(m.html).toContain("NMF-2027-0001");
  });

  it("each reason in its own words; no exclamation marks and no payment provider's name", () => {
    const words = { refunded: "a donation on it was refunded", partly_refunded: "part of a donation on it was refunded", charged_back: "a payment on it was reversed (a chargeback)", by_hand: "it needed correcting" } as const;
    for (const [why, said] of Object.entries(words)) {
      const m = buildWithdrawalEmail({ details, reference: "NMF-2027-0001", why: why as keyof typeof words, siteUrl: "https://givezy.co.za", platformName: "Givezy" });
      expect(m.text).toContain(said);
      for (const s of [m.subject, m.text, m.html]) {
        // (The shared layout's "<!doctype" and CSS "!important" aren't words anyone reads.)
        expect(s.replace(/<!(doctype|--)/gi, "").replace(/!important/g, "")).not.toContain("!");
        expect(s).not.toMatch(/paystack|stitch|payfast|peach|yoco|ozow/i);
      }
    }
  });

  it("gives the charity's phone and email so the donor can ask (10/12/2026)", () => {
    const m = buildWithdrawalEmail({ details, reference: "R", why: "refunded", siteUrl: "https://x", platformName: "Givezy", contact: { phone: "011 555 0100", email: "info@northcliff.example" }, supportEmail: "hello@givezy.co.za" });
    expect(m.text).toContain("please contact Northcliff Meals Fund NPC:\nPhone: 011 555 0100\nEmail: info@northcliff.example");
    expect(m.text).not.toContain("hello@givezy.co.za");
    expect(m.html).toContain("011 555 0100");
    expect(m.html).toContain("info@northcliff.example");
  });

  it("with only one of the charity's details, shows that one", () => {
    const m = buildWithdrawalEmail({ details, reference: "R", why: "refunded", siteUrl: "https://x", platformName: "Givezy", contact: { phone: "  ", email: "info@northcliff.example" }, supportEmail: "hello@givezy.co.za" });
    expect(m.text).toContain("Email: info@northcliff.example");
    expect(m.text).not.toContain("Phone:");
  });

  it("without the charity's details, offers Givezy's help address instead", () => {
    const m = buildWithdrawalEmail({ details, reference: "R", why: "refunded", siteUrl: "https://x", platformName: "Givezy", contact: { phone: null, email: null }, supportEmail: "hello@givezy.co.za" });
    expect(m.text).toContain("please contact Northcliff Meals Fund NPC, or write to us at hello@givezy.co.za and we'll put you in touch.");
  });

  it("greets a company by its name", () => {
    const company = { ...details, donor: { ...details.donor, donor_type: "company", name: "Acme (Pty) Ltd" } } as typeof details;
    expect(buildWithdrawalEmail({ details: company, reference: "R", why: "refunded", siteUrl: "https://x", platformName: "Givezy" }).text).toContain("Dear Acme (Pty) Ltd,");
  });
});

// --- The sender, with a stand-in database and email service ---------------------------------------------------

type Notice = { receipt_id: string; why: string; status: string; claimed_at: string | null; sent_at: string | null; last_error: string | null };
let notices: Map<string, Notice>;
let email: string | null;
let tableMissing: boolean;
/** The withdrawn receipt itself, as s18a_receipts holds it. */
let receipt: { status: string; voided_at: string | null; void_reason: string | null; emailed_at?: string | null; email_claimed_at?: string | null };
const audits: string[] = [];
const sent: { to: string; subject: string; replyTo?: string; text?: string }[] = [];
/** The charity's contact details, as charity_private holds them. */
let charityContact: { contact_phone: string | null; contact_email: string | null } | null | "throws";
let sendAnswer: "sent" | "skipped" | Error;

class FakeEmailError extends Error {}
class FakeMaybeSent extends Error {}
vi.mock("@/lib/email", () => ({
  EmailMaybeSent: FakeMaybeSent,
  isErasedAddress: (a: string) => a.startsWith("erased+"),
  getEmailTransport: () => ({
    name: "fake",
    send: async (m: { to: string; subject: string; replyTo?: string; text?: string }) => {
      if (sendAnswer instanceof Error) throw sendAnswer;
      if (sendAnswer === "sent") sent.push({ to: m.to, subject: m.subject, replyTo: m.replyTo, text: m.text });
      return sendAnswer;
    },
  }),
}));
vi.mock("@/lib/email/retry-plan", () => ({ wasCutOff: (e: unknown) => e instanceof FakeMaybeSent, safeErrorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (a: { action: string }) => void audits.push(a.action) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const f: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      let insert: Notice | null = null;
      const missing = { data: null, error: { code: "PGRST205", message: "no table" } };
      const q: Record<string, unknown> = {
        select: () => q,
        upsert: (row: Notice) => ((insert = row), q),
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (c: string, v: unknown) => ((f[c] = v), q),
        in: (c: string, v: unknown[]) => ((f[`${c}:in`] = v), q),
        lt: (c: string, v: unknown) => ((f[`${c}:lt`] = v), q),
        maybeSingle: async () => {
          if (table === "s18a_receipts") {
            return { data: { emailed_at: "2027-03-02T08:00:00Z", email_claimed_at: null, ...receipt, details, charity_id: "c1", s18a_receipt_donations: [{ donations: { paid_at: "2026-10-01T10:00:00Z", donation_checkout_details: email === null ? null : { email } } }] }, error: null };
          }
          if (table === "charity_private") {
            if (charityContact === "throws") throw new Error("connection reset");
            return { data: f.charity_id === "c1" ? charityContact : null, error: null };
          }
          if (tableMissing) return missing;
          return { data: notices.get(String(f.receipt_id)) ?? null, error: null };
        },
        then: (ok: (v: unknown) => unknown) => {
          if (tableMissing) return Promise.resolve(missing).then(ok);
          if (insert) {
            if (notices.has(insert.receipt_id)) return Promise.resolve({ data: [], error: null }).then(ok);
            notices.set(insert.receipt_id, { ...insert, sent_at: insert.sent_at ?? null, last_error: insert.last_error ?? null });
            return Promise.resolve({ data: [{ receipt_id: insert.receipt_id }], error: null }).then(ok);
          }
          const n = notices.get(String(f.receipt_id));
          const hit =
            n &&
            (f.status === undefined || n.status === f.status) &&
            (f["status:in"] === undefined || (f["status:in"] as string[]).includes(n.status)) &&
            (f.claimed_at === undefined || n.claimed_at === f.claimed_at) &&
            (f.last_error === undefined || n.last_error === f.last_error) &&
            (f["last_error:in"] === undefined || (f["last_error:in"] as (string | null)[]).includes(n.last_error)) &&
            (f["claimed_at:lt"] === undefined || (n.claimed_at !== null && n.claimed_at < String(f["claimed_at:lt"])));
          if (hit && patch) Object.assign(n, patch);
          return Promise.resolve({ data: hit ? [{ receipt_id: n.receipt_id }] : [], error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));

const { EMAIL_SWITCHED_OFF, noticeCanBeSentAgain, notifyReceiptWithdrawn, sendWithdrawalNoticeAgain, missingNotice, whyFromVoidReason } = await import("@/lib/receipts/withdrawal-notice");

beforeEach(() => {
  notices = new Map();
  email = "thandi@example.co.za";
  tableMissing = false;
  receipt = { status: "void", voided_at: "2026-12-02T09:00:00Z", void_reason: "Withdrawn automatically: a payment on it was charged back. A corrected receipt follows." };
  audits.length = 0;
  sent.length = 0;
  sendAnswer = "sent";
  charityContact = { contact_phone: "011 555 0100", contact_email: "info@northcliff.example" };
  process.env.SITE_URL = "https://givezy.co.za";
});

describe("telling the donor", () => {
  it("sends once: a second call for the same receipt sends nothing", async () => {
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("sent");
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("already");
    expect(sent).toMatchObject([{ to: "thandi@example.co.za", subject: "Your s18A receipt NMF-2027-0001 from Northcliff Meals Fund NPC has been withdrawn" }]);
    expect(sent).toHaveLength(1);
    expect(notices.get("r1")).toMatchObject({ status: "sent", claimed_at: null });
    expect(notices.get("r1")?.sent_at).toBeTruthy();
    expect(audits).toEqual(["receipt.withdrawal_notice_sent"]);
  });

  it("includes the charity's contact details, and a reply goes to the charity (10/12/2026)", async () => {
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("sent");
    expect(sent[0].replyTo).toBe("info@northcliff.example");
    expect(sent[0].text).toContain("Phone: 011 555 0100");
  });

  it("a charity with no contact details on record: still sent, with Givezy's help address and no reply-to", async () => {
    charityContact = null;
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("sent");
    expect(sent[0].replyTo).toBeUndefined();
    expect(sent[0].text).toContain("write to us at");
  });

  it("reading the charity's details throwing still sends, with Givezy's help address", async () => {
    charityContact = "throws";
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("sent");
    expect(sent[0].text).toContain("write to us at");
  });

  it("a refused send is recorded as failed, never throws, and can be sent again by a person", async () => {
    sendAnswer = new FakeEmailError("The email service said no");
    expect(await notifyReceiptWithdrawn("r1", "charged_back")).toBe("failed");
    expect(notices.get("r1")).toMatchObject({ status: "failed", last_error: "The email service said no", claimed_at: null });
    expect(audits).toEqual(["receipt.withdrawal_notice_failed"]);
    // The automatic path never tries again by itself.
    sendAnswer = "sent";
    expect(await notifyReceiptWithdrawn("r1", "charged_back")).toBe("already");
    expect(sent).toEqual([]);
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("sent");
    expect(sent).toHaveLength(1);
    // Sent: "Send again" does nothing more.
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("already");
    expect(sent).toHaveLength(1);
  });

  it("a send cut off part-way may have gone: recorded as unknown, never sent again automatically", async () => {
    sendAnswer = new FakeMaybeSent("cut off");
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("unknown");
    expect(notices.get("r1")?.status).toBe("unknown");
    expect(audits).toEqual(["receipt.withdrawal_notice_unknown"]);
    sendAnswer = "sent";
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("already");
    expect(sent).toEqual([]);
  });

  it("a donor whose details were erased, or with no address, is not emailed (recorded as skipped)", async () => {
    email = "erased+abc@givezy.invalid";
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("skipped");
    email = null;
    expect(await notifyReceiptWithdrawn("r2", "refunded")).toBe("skipped");
    expect(sent).toEqual([]);
    expect(notices.get("r1")?.status).toBe("skipped");
  });

  it("with email switched off (nothing really sent) it is recorded as skipped, not sent, and can be sent once email is on (review 05/12/2026)", async () => {
    sendAnswer = "skipped";
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("skipped");
    expect(notices.get("r1")).toMatchObject({ status: "skipped", last_error: EMAIL_SWITCHED_OFF });
    expect(noticeCanBeSentAgain({ status: "skipped", lastError: EMAIL_SWITCHED_OFF, stuck: false })).toBe(true);
    // Never by itself.
    sendAnswer = "sent";
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("already");
    expect(sent).toEqual([]);
    // A person sends it from Admin: it goes, once.
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("already");
    expect(sent).toHaveLength(1);
  });

  it("a skip recorded before 06/12/2026 with the old email-off words can still be sent again", async () => {
    const old = "email is switched off here, so nothing was sent";
    notices.set("r1", { receipt_id: "r1", why: "refunded", status: "skipped", claimed_at: null, sent_at: null, last_error: old });
    expect(noticeCanBeSentAgain({ status: "skipped", lastError: old, stuck: false })).toBe(true);
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  it("the email-off reason is true for an address not on the allow list as well as email switched off", () => {
    expect(EMAIL_SWITCHED_OFF).toMatch(/for this address/);
  });

  it("a skip with nothing to send (no address) is never sent again", async () => {
    email = null;
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("skipped");
    email = "thandi@example.co.za";
    expect(noticeCanBeSentAgain({ status: "skipped", lastError: notices.get("r1")!.last_error, stuck: false })).toBe(false);
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("already");
    expect(sent).toEqual([]);
  });

  it("a receipt that was never emailed is still told about: the donor can download it from their account or the app (review 05/12/2026)", async () => {
    receipt = { ...receipt, emailed_at: null, email_claimed_at: null };
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("sent");
    expect(notices.get("r1")).toMatchObject({ status: "sent", last_error: null });
    expect(sent).toHaveLength(1);
  });

  it("a receipt whose own email was started but not confirmed may have reached the donor, so they are told", async () => {
    receipt = { ...receipt, emailed_at: null, email_claimed_at: "2027-03-02T08:00:00Z" };
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  it("before the table exists, nothing is sent (it couldn't be kept to once) and nothing throws", async () => {
    tableMissing = true;
    expect(await notifyReceiptWithdrawn("r1", "refunded")).toBe("not_set_up");
    expect(sent).toEqual([]);
  });
});

describe("a withdrawn receipt with no notice row (code review 02/12/2026)", () => {
  it("withdrawn since withdrawal emails exist: not emailed, and \"Send the email again\" creates the row and sends once", async () => {
    // The withdrawal stopped before its email was claimed (a crash, or the claim itself failed).
    expect(missingNotice("2026-12-02T09:00:00Z")).toBe("not_sent");
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(notices.get("r1")).toMatchObject({ status: "sent", why: "charged_back" });
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("already");
    expect(await notifyReceiptWithdrawn("r1", "charged_back")).toBe("already");
    expect(sent).toHaveLength(1);
  });

  it("withdrawn before withdrawal emails were added: said so, and never sent", async () => {
    expect(missingNotice("2026-11-20T09:00:00Z")).toBe("before_emails");
    expect(missingNotice(null)).toBe("before_emails");
    receipt = { status: "void", voided_at: "2026-11-20T09:00:00Z", void_reason: "Wrong address" };
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("already");
    expect(sent).toEqual([]);
    expect(notices.has("r1")).toBe(false);
  });

  it("a receipt that is not withdrawn is never emailed about", async () => {
    receipt = { status: "issued", voided_at: null, void_reason: null };
    expect(await sendWithdrawalNoticeAgain("r1")).toBe("already");
    expect(sent).toEqual([]);
  });

  it("reads why from the reason the receipt was withdrawn with", () => {
    expect(whyFromVoidReason("Withdrawn automatically: a donation on it was refunded. A corrected receipt follows.")).toBe("refunded");
    expect(whyFromVoidReason("Withdrawn automatically: part of a donation on it was refunded. A corrected receipt follows.")).toBe("partly_refunded");
    expect(whyFromVoidReason("Withdrawn automatically: a donation on it was charged back. A corrected receipt follows.")).toBe("charged_back");
    expect(whyFromVoidReason("The donor was refunded by the charity, wrong amount")).toBe("by_hand");
    expect(whyFromVoidReason(null)).toBe("by_hand");
  });
});
