import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMAIL_CHARACTERS, emailLayout, textEmailHtml } from "@/lib/email/html";
import { confirmationEmail } from "@/lib/donations/confirmation-email";

// The small Givezy hearts above two emails' headlines (character map, approved 06/12/2026).
describe("email hearts", () => {
  it("has a PNG copy of every heart an email can show", () => {
    for (const n of EMAIL_CHARACTERS) expect(existsSync(`public/email/${n}.png`)).toBe(true);
  });

  it("puts the thank-you heart on the donor's donation confirmation, from the full site address", () => {
    const m = confirmationEmail({ id: "00000000-0000-0000-0000-000000000001", charityName: "Sample Trust", amountCents: 25_000, contributionCents: 0, totalCents: 25_000, paidAt: "2026-12-06T10:00:00Z", wants18a: false });
    expect(m.character).toBe("heart-thank-you");
    const html = textEmailHtml({ subject: m.subject, text: m.text, siteUrl: "https://test.givezy.co.za/", character: m.character });
    expect(html).toContain('<img src="https://test.givezy.co.za/email/heart-thank-you.png" alt="" width="80" height="80"');
  });

  it("leaves the heart out when there is no site address, so it is never a broken picture", () => {
    const html = emailLayout({ title: "Hi", bodyHtml: "<p>x</p>", character: "heart-receipt" });
    expect(html).not.toContain("heart-receipt");
  });

  it("shows no heart on emails that don't ask for one", () => {
    expect(emailLayout({ title: "Hi", siteUrl: "https://test.givezy.co.za", bodyHtml: "<p>x</p>" })).not.toContain("/email/");
  });
});
