/**
 * The suspended state, from the design review of 08/12/2026: one name ("suspended", the badge's) on the charity's
 * dashboard, its application page and the email; one next step (a button that starts the email, telling a charity
 * without s18A the two things that list it again); and Admin says before pressing that Reinstate needs s18A, and names
 * the suspension on the Remove s18A button.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { suspendedEmail } = await import("@/lib/charity/emails");

const read = (p: string) => readFileSync(p, "utf8");

describe("one name for a suspended charity", () => {
  it("says suspended, never paused, on the dashboard, the application page and in the email", () => {
    const overview = read("src/app/charity-admin/[id]/page.tsx");
    expect(overview).toContain("Your page is suspended");
    expect(read("src/app/charity-admin/[id]/application/page.tsx")).toContain("Your page is suspended");
    // One tone too: the badge and both notices are amber (something the charity can fix), not alarm red.
    expect(read("src/lib/charity/status.ts")).toContain('suspended: { label: "Suspended", tone: "warning" }');
    for (const f of ["src/app/charity-admin/[id]/page.tsx", "src/app/charity-admin/[id]/application/page.tsx"]) expect(read(f)).not.toMatch(/page is paused|While it is paused/);
    const m = suspendedEmail("office@meals.test", "Meals Fund", "c1", "No s18A", "https://test.givezy.co.za");
    expect(m.subject).toBe("Meals Fund is suspended on Givezy");
    expect(m.text).not.toContain("paused");
  });
});

describe("the suspended dashboard's next step", () => {
  it("is a button that starts the email, and tells a charity without s18A what to send", () => {
    const overview = read("src/app/charity-admin/[id]/page.tsx");
    expect(overview).toContain('{s18a ? "Email us your s18A documents" : "Email us to sort it out"}');
    expect(overview).toContain("<SuspendedNextStep name={charity.name_en} s18a={!canIssue18a(charity)} />");
    // Only what is missing: both, the letter, or the mandate.
    expect(overview).toContain("we need two things: your SARS s18A approval letter and your signed receipting mandate.");
    expect(overview).toContain("we need your SARS s18A approval letter.");
    expect(overview).toContain("we need your signed receipting mandate.");
    // Not twice: the s18A-only change's own reason already asks for both.
    expect(overview).toContain("canIssue18a(charity) || reasonAsksForBoth(charity.rejection_reason) ? null");
    // The plain contact details stay the fallback when there is no support address.
    expect(overview).toContain("To sort this out, <SupportContact />.");
  });
});

describe("Admin, for a charity that can't issue s18A receipts", () => {
  const admin = read("src/app/admin/charities/[id]/page.tsx");
  it("says before pressing that Reinstate needs s18A, with a link to where it is set up", () => {
    expect(admin).toMatch(/\{canIssue18a\(charity\) \? \(\s*<SimpleForm action=\{reinstateCharity/);
    expect(admin).toContain('href="#s18a-receipts"');
    expect(admin).toContain('id="s18a-receipts"');
  });

  it("names the suspension on the Remove s18A button when the charity is listed", () => {
    expect(admin).toContain('confirmLabel={charity.status === "approved" ? "Yes, remove and suspend" : undefined}');
    expect(admin).toContain("Remove s18A and suspend this charity?");
    expect(read("src/app/admin/charities/[id]/forms.tsx")).toContain("confirm={confirm} confirmLabel={confirmLabel}");
  });
});

describe("the For donors samples at 375px", () => {
  it("fit the secure page label whole and fill the kitchen's cover", () => {
    const pictures = read("src/components/landing/pictures.tsx");
    expect(pictures).toContain("Secure payment page");
    expect(pictures).toContain('src="/causes/food-and-welfare.webp"');
  });
});
