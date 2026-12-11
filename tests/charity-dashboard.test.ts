import { describe, expect, it } from "vitest";
import { allTime, donorName, safeSearch, saDate, thisMonth, thisTaxYear } from "@/lib/charity/dashboard";
import { centsToPlain, csvCell, csvPhone, toCsv } from "@/lib/csv";

describe("csv export", () => {
  it("quotes commas, quotes and new lines", () => {
    expect(csvCell('Levin, "Sarah"')).toBe('"Levin, ""Sarah"""');
    expect(csvCell("line one\nline two")).toBe('"line one\nline two"');
    expect(csvCell(null)).toBe("");
    // A formula behind a separator and quote marks is defused too (security test 11/12/2026).
    expect(csvCell('x;"=1+41')).toBe(`"x;""'=1+41"`);
    expect(csvCell('x, ""@SUM(A1)')).toBe(`"x, """"'@SUM(A1)"`);
    expect(csvCell(1250)).toBe("1250");
    // South African Excel splits on semicolons: a formula hidden after one is defused, and the cell is quoted.
    expect(csvCell("Thanks;=cmd|'/C calc'!A0;x")).toBe(`"Thanks;'=cmd|'/C calc'!A0;x"`);
    expect(csvCell("a, @SUM(1)")).toBe(`"a, '@SUM(1)"`);
  });

  it("neutralises anything a spreadsheet could read as a formula", () => {
    for (const evil of ["=1+1", "+1+1", "-2+3", "@SUM(A1)", "=HYPERLINK(\"http://evil\")", "\tcmd", "+cmd|' /C calc'!A0"]) {
      expect(csvCell(evil).replace(/^"/, "").startsWith("'")).toBe(true);
    }
  });

  it("writes South African phone numbers so a spreadsheet keeps the leading 0", () => {
    expect(csvPhone("0821234567")).toBe("082 123 4567");
    expect(csvPhone("+27821234567")).toBe("082 123 4567");
    expect(csvPhone("+442012345678")).toBe("+442012345678");
    expect(csvCell(csvPhone("+44 20 1234 5678"))).toBe("'+44 20 1234 5678");
    expect(csvPhone(null)).toBe("");
  });

  it("leaves ordinary numbers and phone numbers alone", () => {
    expect(csvCell("1250.00")).toBe("1250.00");
    expect(csvCell("-35.50")).toBe("-35.50");
    expect(csvCell("082 123 4567")).toBe("082 123 4567");
  });

  it("keeps the + on a foreign phone number by writing it as text", () => {
    expect(csvCell("+447911123456")).toBe("'+447911123456");
    expect(csvCell(csvPhone("+447911123456"))).toBe("'+447911123456");
    expect(csvCell("+27821234567")).toBe("'+27821234567");
    // Still defused like any other cell that starts with +.
    expect(csvCell("+1+cmd|' /C calc'!A0")).toBe("'+1+cmd|' /C calc'!A0");
  });

  it("writes a header, CRLF rows and a byte order mark (for accents and Hebrew)", () => {
    const text = toCsv(["Name", "Amount"], [["Sarah", "10.00"], ["דוד", "5.00"]]);
    expect(text.startsWith("﻿Name,Amount\r\n")).toBe(true);
    expect(text).toContain("דוד,5.00");
    expect(text.endsWith("\r\n")).toBe(true);
  });

  it("writes cents as Rand without any floating point", () => {
    expect(centsToPlain(125_050)).toBe("1250.50");
    expect(centsToPlain("5")).toBe("0.05");
    expect(centsToPlain(0)).toBe("0.00");
    expect(centsToPlain("9007199254740993")).toBe("90071992547409.93");
    expect(centsToPlain(-350)).toBe("-3.50");
  });
});

describe("dashboard periods (Johannesburg time)", () => {
  it("finds the Johannesburg date even late at night UTC", () => {
    expect(saDate(new Date("2026-10-31T23:30:00Z"))).toBe("2026-11-01");
  });

  it("gives this calendar month, and rolls over December", () => {
    expect(thisMonth(new Date("2026-10-08T10:00:00Z"))).toEqual({ from: "2026-10-01T00:00:00+02:00", to: "2026-11-01T00:00:00+02:00" });
    expect(thisMonth(new Date("2026-12-15T10:00:00Z"))).toEqual({ from: "2026-12-01T00:00:00+02:00", to: "2027-01-01T00:00:00+02:00" });
  });

  it("gives the current SARS tax year, ending the day before 1 March", () => {
    expect(thisTaxYear(new Date("2026-10-08T10:00:00Z"))).toMatchObject({ taxYear: 2027, from: "2026-03-01T00:00:00+02:00", to: "2027-03-01T00:00:00+02:00", end: "2027-02-28" });
    expect(thisTaxYear(new Date("2027-02-28T10:00:00Z")).taxYear).toBe(2027);
    expect(thisTaxYear(new Date("2027-03-01T10:00:00Z"))).toMatchObject({ taxYear: 2028, to: "2028-03-01T00:00:00+02:00" });
    expect(thisTaxYear(new Date("2027-12-31T10:00:00Z")).to).toBe("2028-03-01T00:00:00+02:00"); // leap year 2028: 29 February
    expect(thisTaxYear(new Date("2028-01-10T10:00:00Z"))).toMatchObject({ taxYear: 2028, end: "2028-02-29" });
  });

  it("covers all time", () => {
    expect(allTime.from < "2026" && allTime.to > "2099").toBe(true);
  });
});

describe("names and search", () => {
  it("shows a person's name or the organisation's name", () => {
    expect(donorName({ donor_type: "individual", first_name: "Sarah", last_name: "Levin", organisation_name: null })).toBe("Sarah Levin");
    expect(donorName({ donor_type: "company", first_name: null, last_name: null, organisation_name: "Test Trading" })).toBe("Test Trading");
    expect(donorName({ donor_type: null, first_name: null, last_name: null, organisation_name: null })).toBe("Donor");
  });

  it("keeps emails and names as typed, and removes only what could break out of the quoted filter", () => {
    expect(safeSearch("  sarah.cohen@gmail.com ")).toBe("sarah.cohen@gmail.com");
    expect(safeSearch("O'Brien")).toBe("O'Brien");
    expect(safeSearch('levin"),email.neq.x')).toBe("levin ),email.neq.x");
    expect(safeSearch("a%b*c\\d")).toBe("a b c d");
    expect(safeSearch("a".repeat(200))).toHaveLength(60);
  });
  it("quotes the search inside the filter, so commas and brackets are plain text", async () => {
    const { containsPattern } = await import("@/lib/charity/dashboard");
    expect(containsPattern("levin),email.neq.x")).toBe('"%levin),email.neq.x%"');
  });
  it("makes LIKE's wildcards plain, escaped twice: once for Postgres LIKE, once for PostgREST's quoted value (review 21/11/2026)", async () => {
    const { containsPattern, likeLiteral } = await import("@/lib/charity/dashboard");
    // "_" matched any one character: PostgREST reads \\_ as \_, which LIKE reads as a plain "_".
    expect(containsPattern("sarah_levin@x.co.za")).toBe('"%sarah\\\\_levin@x.co.za%"');
    expect(containsPattern("a_b_c")).toBe('"%a\\\\_b\\\\_c%"');
    // Even without safeSearch first, nothing can end the quoted value or act as a wildcard.
    expect(likeLiteral("50%")).toBe("50\\\\%");
    expect(likeLiteral("a\\b")).toBe("a\\\\\\\\b");
    expect(likeLiteral('say "hi"')).toBe('say \\"hi\\"');
    // Commas, dots, colons and brackets stay inside the quotes: one value, never a second filter.
    const p = containsPattern('x"),email.ilike.*,(id.eq.1');
    expect(p).toBe('"%x ),email.ilike. ,(id.eq.1%"');
    expect(p.slice(1, -1)).not.toContain('"');
  });
});

describe("monthly donations for charities", () => {
  it("names each state the way the charity sees it", async () => {
    const { monthlyState } = await import("@/lib/charity/dashboard");
    expect(monthlyState({ status: "active", retrying: false })).toBe("running");
    expect(monthlyState({ status: "active", retrying: true })).toBe("retrying");
    expect(monthlyState({ status: "paused", retrying: false })).toBe("paused");
    expect(monthlyState({ status: "failed", retrying: false })).toBe("stopped");
    expect(monthlyState({ status: "cancelled", retrying: false })).toBe("cancelled");
  });

  it("adds up only running donations, in whole cents, for the amount a month", async () => {
    const { monthlySummary } = await import("@/lib/charity/dashboard");
    expect(
      monthlySummary([
        { status: "active", amount_cents: 18_000 },
        { status: "active", amount_cents: 5_050 },
        { status: "paused", amount_cents: 100_000 },
        { status: "failed", amount_cents: 36_000 },
        { status: "cancelled", amount_cents: 7_200 },
      ]),
    ).toEqual({ runningCount: 2, runningCentsPerMonth: 23_050, pausedCount: 1, endedCount: 2 });
  });

  it("says which day of the month, and that 29 to 31 fall back to the last day", async () => {
    const { chargeDayLabel } = await import("@/lib/charity/dashboard");
    expect(chargeDayLabel(1)).toBe("the 1st");
    expect(chargeDayLabel(2)).toBe("the 2nd");
    expect(chargeDayLabel(11)).toBe("the 11th");
    expect(chargeDayLabel(23)).toBe("the 23rd");
    expect(chargeDayLabel(31)).toBe("the 31st (or the last day of a shorter month)");
    expect(chargeDayLabel(null)).toBeNull();
    expect(chargeDayLabel(0)).toBeNull();
  });
});

describe("details that must read right", () => {
  it("a campaign past its last day counts as ended", async () => {
    const { isRunning } = await import("@/lib/charity/campaigns");
    const now = new Date("2026-10-16T10:00:00+02:00");
    expect(isRunning({ status: "active", endsAt: null }, now)).toBe(true);
    expect(isRunning({ status: "active", endsAt: "2026-10-16T23:59:59+02:00" }, now)).toBe(true);
    expect(isRunning({ status: "active", endsAt: "2026-10-15T23:59:59+02:00" }, now)).toBe(false);
    expect(isRunning({ status: "ended", endsAt: null }, now)).toBe(false);
  });
  it("an erased donor shows as erased, never as a blank name or a placeholder address", async () => {
    const { donorName, shownEmail, isErasedEmail } = await import("@/lib/charity/dashboard");
    const erased = { donor_type: "individual", first_name: null, last_name: null, organisation_name: null, email: "erased+abc@erased.invalid" };
    expect(donorName(erased)).toBe("Erased at the donor's request");
    expect(shownEmail(erased.email)).toBeNull();
    expect(isErasedEmail("sarah@erased.invalid.co.za")).toBe(false);
    expect(shownEmail("sarah@x.co")).toBe("sarah@x.co");
  });
});
