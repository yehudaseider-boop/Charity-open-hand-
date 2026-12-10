/** Gifts a charity records itself: amounts and dates are never guessed, files are read safely, repeats are caught. */
import { describe, expect, it } from "vitest";
import { alreadyRecorded, cameInBy, checkFile, checkGift, dateReadsBothWays, erasedGiftKey, giftKey, mapHeadings, parseCsv, parseGiftAmount, parseGiftDate, taxYearOfGift } from "@/lib/charity/recorded-gifts";

const today = "2026-10-21";

describe("amounts", () => {
  it("reads every clear way of writing Rand, in cents", () => {
    expect(parseGiftAmount("1250")).toEqual({ cents: 125_000 });
    expect(parseGiftAmount("1 250")).toEqual({ cents: 125_000 });
    expect(parseGiftAmount("R1 250.50")).toEqual({ cents: 125_050 });
    expect(parseGiftAmount("1250,50")).toEqual({ cents: 125_050 });
    expect(parseGiftAmount("1,250.00")).toEqual({ cents: 125_000 });
    expect(parseGiftAmount("1.250,00")).toEqual({ cents: 125_000 });
    expect(parseGiftAmount("R 30")).toEqual({ cents: 3_000 });
    expect(parseGiftAmount("0.5")).toEqual({ cents: 50 });
  });
  it("refuses an amount that could be read two ways, and says how to write it", () => {
    for (const s of ["1,250", "1.250", "50,000", "1.250.000", "1,25.00", "12,34.50", "1.2.3,00", "1,250.5.0"]) expect(parseGiftAmount(s)).toEqual({ error: expect.stringMatching(/two ways.*1250/) });
  });
  it("refuses empty, zero, nonsense, three decimals and anything over R1 000 000", () => {
    expect(parseGiftAmount("")).toEqual({ error: "Amount missing" });
    expect(parseGiftAmount("0")).toEqual({ error: expect.stringMatching(/more than R0/) });
    expect(parseGiftAmount("-50")).toHaveProperty("error");
    expect(parseGiftAmount("abc")).toHaveProperty("error");
    expect(parseGiftAmount("12.345")).toHaveProperty("error");
    expect(parseGiftAmount("1000000.01")).toEqual({ error: expect.stringMatching(/Over R1 000 000/) });
  });
});

describe("dates", () => {
  it("reads dd/mm/yyyy and yyyy-mm-dd, never in the future", () => {
    expect(parseGiftDate("05/03/2026", today)).toEqual({ date: "2026-03-05" });
    expect(parseGiftDate("5/3/2026", today)).toEqual({ date: "2026-03-05" });
    expect(parseGiftDate("2026-03-05", today)).toEqual({ date: "2026-03-05" });
    expect(parseGiftDate("22/10/2026", today)).toEqual({ error: expect.stringMatching(/future/) });
    expect(parseGiftDate("31/02/2026", today)).toEqual({ error: expect.stringMatching(/real date/) });
    expect(parseGiftDate("March 5", today)).toHaveProperty("error");
    expect(parseGiftDate("", today)).toEqual({ error: "Date missing" });
  });
  it("knows when a date could also be month/day", () => {
    expect(dateReadsBothWays("05/03/2026")).toBe(true);
    expect(dateReadsBothWays("25/03/2026")).toBe(false);
    expect(dateReadsBothWays("03/03/2026")).toBe(false);
    expect(dateReadsBothWays("2026-03-05")).toBe(false);
  });
  it("puts a gift in the right SARS tax year (March starts a new one)", () => {
    expect(taxYearOfGift("2026-02-28")).toBe(2026);
    expect(taxYearOfGift("2026-03-01")).toBe(2027);
  });
});

describe("one gift", () => {
  const base = { date: "05/03/2026", amount: "500", method: "eft", first_name: "Sarah", last_name: "Levin", email: "Sarah@Example.co.za" };
  it("a gift without an s18A receipt needs only who, when and how much", () => {
    const r = checkGift(base, { today });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.gift).toMatchObject({ date: "2026-03-05", amountCents: 50_000, method: "eft", email: "sarah@example.co.za", wants18a: false, idNumber: null });
  });
  it("an s18A gift needs what the receipt needs: address, an SA ID number and the income tax number (03/12/2026)", () => {
    const r = checkGift({ ...base, wants_18a: "yes" }, { today });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["address_line1", "city", "id_number", "postal_code", "tax_reference"]);
    const home = { address_line1: "5 Road", city: "Johannesburg", postal_code: "2192" };
    const taxOnly = checkGift({ ...base, wants_18a: "Yes", tax_reference: "0001339050", ...home }, { today });
    expect(!taxOnly.ok && taxOnly.errors.id_number).toBe("SA ID number missing (SARS needs it for the s18A receipt)");
    const idOnly = checkGift({ ...base, wants_18a: "Yes", id_number: "8001015009087", ...home }, { today });
    expect(!idOnly.ok && idOnly.errors).toEqual({ tax_reference: "Income tax number missing (needed on the s18A receipt)" });
    // Without an s18A receipt nothing asks for it.
    expect(checkGift({ ...base, wants_18a: "no" }, { today }).ok).toBe(true);
    expect(checkGift({ ...base, wants_18a: "Yes", id_number: "8001015009087", tax_reference: "0001339050", ...home }, { today }).ok).toBe(true);
    const badTax = checkGift({ ...base, wants_18a: "Yes", id_number: "8001015009087", tax_reference: "0001339051", ...home }, { today });
    expect(!badTax.ok && badTax.errors.tax_reference).toBe("That income tax number doesn't look right. Check the 10 digits");
  });
  it("a company's registration number for a receipt must be a CIPC number (SARS Appendix K); a trust's just not empty", () => {
    const org = { date: "05/03/2026", amount: "500", method: "eft", email: "a@b.co.za", wants_18a: "yes", organisation_name: "Acme", tax_reference: "9000000001", address_line1: "1 Rd", city: "Jhb", postal_code: "2000" };
    const bad = checkGift({ ...org, donor_type: "company", registration_number: "K123" }, { today });
    expect(!bad.ok && bad.errors.registration_number).toMatch(/CIPC/);
    expect(checkGift({ ...org, donor_type: "company", registration_number: "2015/123456/07" }, { today }).ok).toBe(true);
    expect(checkGift({ ...org, donor_type: "trust", registration_number: "IT1234/2015" }, { today }).ok).toBe(true);
  });
  it("a company needs its name, and its registration number for a receipt", () => {
    const r = checkGift({ date: "05/03/2026", amount: "500", method: "eft", donor_type: "company", email: "a@b.co.za", wants_18a: "yes", address_line1: "1 Rd", city: "Jhb", postal_code: "2000" }, { today });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["organisation_name", "registration_number", "tax_reference"]);
  });
  it("refuses a bad email, a bad ID number, an unknown method or an unclear s18A answer", () => {
    const r = checkGift({ ...base, email: "not-an-email", id_number: "123", method: "bitcoin", wants_18a: "maybe" }, { today });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["email", "id_number", "method", "wants_18a"]);
  });
  it("records a gift without an email unless an s18A receipt is wanted (Yehuda, 04/12/2026)", () => {
    const r = checkGift({ ...base, email: "  " }, { today });
    expect(r.ok && r.gift.email).toBeNull();
    const s18a = checkGift({ ...base, email: "", wants_18a: "yes", id_number: "8001015009087", tax_reference: "0000000001", address_line1: "1 Rd", city: "Jhb", postal_code: "2000" }, { today });
    expect(s18a.ok).toBe(false);
    if (!s18a.ok) expect(s18a.errors.email).toBe("Email missing (we send the s18A receipt there)");
    // A mistyped one is still refused.
    expect(checkGift({ ...base, email: "nope" }, { today }).ok).toBe(false);
  });
  it("tells gifts without an email apart by the donor's name, amount and date, as record_gifts does", () => {
    const g = { reference: null, email: null, amountCents: 20_000, date: "2026-03-05", donorType: "individual", firstName: "Thandi", lastName: "Mokoena", organisationName: null };
    expect(giftKey({ ...g, firstName: " thandi ", lastName: "MOKOENA" })).toBe(giftKey(g));
    expect(giftKey({ ...g, firstName: "Sipho" })).not.toBe(giftKey(g));
    expect(giftKey({ ...g, amountCents: 20_100 })).not.toBe(giftKey(g));
    expect(giftKey({ ...g, email: "thandi@x.test" })).not.toBe(giftKey(g));
    const org = { ...g, donorType: "company", firstName: null, lastName: null, organisationName: "Acme Bakery" };
    expect(giftKey({ ...org, organisationName: "acme  bakery" })).toBe(giftKey(org));
    expect(giftKey(org)).not.toBe(giftKey({ ...org, donorType: "trust" }));
    // A name with a "|" in it can't run into the next part.
    expect(giftKey({ ...g, firstName: "A|B", lastName: "C" })).not.toBe(giftKey({ ...g, firstName: "A", lastName: "B|C" }));
    // Names outside English letters compare in any case, as the database's lower() does (ICU, en_US.UTF-8).
    expect(giftKey({ ...g, firstName: "ŞAHİN", lastName: "Öz" })).toBe(giftKey({ ...g, firstName: "ŞAHİN".toLowerCase(), lastName: "öz" }));
    // The same rule in a file: the second Thandi is caught, Sipho is not.
    const file = checkFile("Date,Amount,First name,Surname\n05/03/2026,200,Thandi,Mokoena\n05/03/2026,200,thandi,mokoena\n05/03/2026,200,Sipho,Mokoena\n", { today, fallbackMethod: "cash" });
    expect(file.ok && file.rows.map((x) => Boolean(x.duplicateOf))).toEqual([false, true, false]);
  });
  it("uses the file's method where a row has none, and plain words for it", () => {
    const r = checkGift({ ...base, method: "" }, { today, fallbackMethod: "cash" });
    expect(r.ok && r.gift.method).toBe("cash");
    expect(checkGift({ ...base, method: "Debit order" }, { today }).ok && checkGift({ ...base, method: "Debit order" }, { today })).toMatchObject({ gift: { method: "debit_order" } });
    expect(cameInBy("eft")).toBe("EFT (bank transfer) (recorded by you)");
    expect(cameInBy(null)).toBe("Givezy");
  });
  it("strips line breaks and direction characters from names (they print on receipts)", () => {
    const r = checkGift({ ...base, first_name: "Sa\nrah‮" }, { today });
    expect(r.ok && r.gift.firstName).toBe("Sa rah");
  });
});

describe("files", () => {
  it("reads quotes, doubled quotes, commas and line breaks inside quotes, and Excel's semicolons", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
    expect(parseCsv('a;b\r\n1;"2\n3"\r\n')).toEqual([["a", "b"], ["1", "2\n3"]]);
    expect(parseCsv("﻿a,b\n\n1,2\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("matches headings written different ways, and lists the ones it doesn't know", () => {
    const m = mapHeadings(["Transaction Date", "Bedrag", "E-mail", "Surname", "Favourite colour"]);
    expect(m.columns).toMatchObject({ date: 0, amount: 1, email: 2, last_name: 3 });
    expect(m.unknown).toEqual(["Favourite colour"]);
    expect(m.missing).toEqual([]);
    expect(mapHeadings(["Name", "Amount"]).missing).toEqual(["date"]);
    expect(mapHeadings(["Date", "Amount", "Email"]).twice).toEqual([]);
  });
  it("refuses a file with two columns for the same field, naming them, instead of silently using the first (review 21/11/2026)", () => {
    expect(mapHeadings(["Date", "Transaction date", "Amount", "Email"]).twice).toEqual([["Date", "Transaction date"]]);
    const dates = checkFile("Date,Transaction date,Amount,Email\n05/03/2026,04/03/2026,500,sarah@x.co.za", { today, fallbackMethod: "eft" });
    expect(dates).toEqual({ ok: false, message: 'Two columns mean the same thing ("Date" and "Transaction date"), so we can\'t tell which one to use. Keep one of them and check the file again. Nothing was recorded.' });
    const amounts = checkFile("Date,Amount,Email,Amount,Value\n05/03/2026,500,sarah@x.co.za,50,5", { today, fallbackMethod: "eft" });
    expect(amounts.ok).toBe(false);
    if (amounts.ok) return;
    expect(amounts.message).toContain('("Amount" and "Amount" and "Value")');
    expect(amounts.message).not.toMatch(/[!—]/);
    expect(mapHeadings(["Date", "Amount", "Email", "E-mail"]).twice).toEqual([["Email", "E-mail"]]);
    for (const pair of [["ID number", "ID"], ["Tax number", "Tax reference"], ["s18A", "Section 18A"]]) {
      expect(mapHeadings(["Date", "Amount", "Email", ...pair]).twice).toEqual([pair]);
    }
  });
  it("uses the first of two columns for an everyday field and lists the other under columns we didn't use", () => {
    const m = mapHeadings(["Date", "Amount", "Email", "Phone", "Mobile", "Name", "First name", "Type", "Donor type", "Code", "Postal code"]);
    expect(m.twice).toEqual([]);
    expect(m.columns).toMatchObject({ phone: 3, first_name: 5, donor_type: 7, postal_code: 9 });
    expect(m.unknown).toEqual(["Mobile", "First name", "Donor type", "Postal code"]);
    const file = checkFile("Date,Amount,Email,Phone,Mobile\n05/03/2026,500,sarah@x.co.za,0821234567,0731234567", { today, fallbackMethod: "eft" });
    expect(file.ok).toBe(true);
    if (!file.ok) return;
    expect(file.unknownColumns).toEqual(["Mobile"]);
    expect(file.rows[0].fields.phone).toBe("0821234567");
  });
  it("checks every row, leaves out problems and repeats, and adds up only what will be recorded", () => {
    const text = [
      "Date,Amount,First name,Surname,Email,Reference",
      "05/03/2026,500,Sarah,Levin,sarah@x.co.za,A1",
      "06/03/2026,1250.50,David,Cohen,david@x.co.za,",
      "07/03/2026,1,250,Bad,Amount,bad@x.co.za,",
      "08/03/2026,200,Sarah,Levin,sarah@x.co.za,A1",
      "09/03/2026,300,Thandi,Mokoena,thandi@x.co.za,OLD",
    ].join("\n");
    const r = checkFile(text, { today, fallbackMethod: "eft", seen: new Set([giftKey({ reference: "OLD", email: "", amountCents: 0, date: "" })]) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.good).toBe(2);
    expect(r.bad).toBe(3);
    expect(r.totalCents).toBe(50_000 + 125_050);
    expect(r.rows.map((x) => [x.line, x.check.ok, Boolean(x.duplicateOf)])).toEqual([[2, true, false], [3, true, false], [4, false, false], [5, true, true], [6, true, true]]);
  });
  it("refuses a row with more values than headings (an unquoted 1,250), instead of recording it shifted", () => {
    const text = [
      "Date,First name,Surname,Email,Amount",
      "05/03/2026,Sarah,Levin,sarah@x.co.za,1,250",
      "06/03/2026,David,Cohen,david@x.co.za,\"1,250.00\"",
      "07/03/2026,Thandi,Mokoena,thandi@x.co.za,300,,",
    ].join("\n");
    const r = checkFile(text, { today, fallbackMethod: "eft" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((x) => [x.line, x.check.ok])).toEqual([[2, false], [3, true], [4, true]]);
    const first = r.rows[0].check;
    expect(!first.ok && first.errors.amount).toMatch(/more values than there are headings/);
    expect(r.totalCents).toBe(125_000 + 30_000);
  });
  it("holds back a gift that matches one whose donor was erased, unless it has a reference", () => {
    // The erased gift kept only its amount and date (no email, no name).
    const seen = new Set([erasedGiftKey({ amountCents: 50_000, date: "2026-03-05" })]);
    const text = [
      "Date,Amount,First name,Surname,Email,Reference",
      "05/03/2026,500,Sarah,Levin,sarah@x.co.za,",
      "05/03/2026,500,Sarah,Levin,sarah@x.co.za,BANK-77",
      "06/03/2026,500,Sarah,Levin,sarah@x.co.za,",
    ].join("\n");
    const r = checkFile(text, { today, fallbackMethod: "eft", seen });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((x) => [x.line, Boolean(x.duplicateOf), Boolean(x.duplicateOfErased)])).toEqual([[2, true, true], [3, false, false], [4, false, false]]);
    expect(alreadyRecorded(seen, { reference: null, email: "x@y.co", amountCents: 50_000, date: "2026-03-05" })).toBe("erased");
    expect(alreadyRecorded(seen, { reference: "R1", email: "x@y.co", amountCents: 50_000, date: "2026-03-05" })).toBeNull();
  });
  it("refuses a file with no gifts, missing columns, too many rows or too many bytes, with what to do", () => {
    expect(checkFile("Date,Amount,Email\n", { today, fallbackMethod: "eft" })).toEqual({ ok: false, message: expect.stringMatching(/no gifts/) });
    expect(checkFile("Name,Amount\nA,1\n", { today, fallbackMethod: "eft" })).toEqual({ ok: false, message: expect.stringMatching(/the Date column/) });
    const many = ["Date,Amount,Email", ...Array.from({ length: 1001 }, () => "05/03/2026,1,a@b.co")].join("\n");
    expect(checkFile(many, { today, fallbackMethod: "eft" })).toEqual({ ok: false, message: expect.stringMatching(/at most 1000/) });
    expect(checkFile("x".repeat(1_000_001), { today, fallbackMethod: "eft" })).toEqual({ ok: false, message: expect.stringMatching(/over 1 MB/) });
  });
  it("warns when no date settles day/month, and not when one does", () => {
    const head = "Date,Amount,First name,Surname,Email\n";
    const r1 = checkFile(head + "05/03/2026,1,A,B,a@b.co\n04/02/2026,1,A,B,c@b.co\n", { today, fallbackMethod: "eft" });
    expect(r1.ok && r1.datesReadBothWays).toBe(true);
    const r2 = checkFile(head + "05/03/2026,1,A,B,a@b.co\n25/02/2026,1,A,B,c@b.co\n", { today, fallbackMethod: "eft" });
    expect(r2.ok && r2.datesReadBothWays).toBe(false);
  });
});

describe("spaces in an amount (review 30/11/2026)", () => {
  it("only separate thousands in groups of three", () => {
    expect(parseGiftAmount("1 250")).toEqual({ cents: 125_000 });
    expect(parseGiftAmount("R 1 250")).toEqual({ cents: 125_000 });
    expect(parseGiftAmount("R1 250.50")).toEqual({ cents: 125_050 });
    expect(parseGiftAmount("1 250,50")).toEqual({ cents: 125_050 });
    expect(parseGiftAmount("125 000")).toEqual({ cents: 12_500_000 });
    expect(parseGiftAmount("1250")).toEqual({ cents: 125_000 });
  });
  it("anything else is refused, never read as a bigger amount", () => {
    for (const x of ["12 50", "1 25", "12 500 00", "1 2 3"]) expect(parseGiftAmount(x)).toMatchObject({ error: expect.stringMatching(/read two ways/) });
  });
});

describe("a cell a spreadsheet would run (break-it, 10/12/2026)", () => {
  const gift = { date: "20/10/2026", amount: "250", method: "cash", donor_type: "individual", first_name: "Lerato", last_name: "Khumalo" };
  it("refuses a name or email starting with =, with the donor import's words", () => {
    const r = checkGift({ ...gift, first_name: '=HYPERLINK("http://x","Click")', last_name: "=1+1" }, { today });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.first_name).toBe('First name starts with "=", which a spreadsheet reads as a formula. Type it as plain text');
      expect(r.errors.last_name).toMatch(/^Surname starts with "="/);
    }
    const org = checkGift({ ...gift, donor_type: "company", first_name: "", last_name: "", organisation_name: "=cmd" }, { today });
    expect(!org.ok && org.errors.organisation_name).toMatch(/^Organisation name starts with "="/);
    const mail = checkGift({ ...gift, email: "=a@b.co" }, { today });
    expect(!mail.ok && mail.errors.email).toMatch(/^Email starts with "="/);
  });
  it("refuses an address, reference or registration number starting with =, and says formula before email format", () => {
    const r = checkGift({ ...gift, address_line1: "=1+1", address_line2: "=A1", suburb: "=x", city: "=y", reference: "=SUM(A1)" }, { today });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.address_line1).toMatch(/^Address starts with "="/);
      expect(r.errors.address_line2).toMatch(/^Address line 2 starts with "="/);
      expect(r.errors.suburb).toMatch(/^Suburb starts with "="/);
      expect(r.errors.city).toMatch(/^City starts with "="/);
      expect(r.errors.reference).toMatch(/^Reference starts with "="/);
    }
    const trust = checkGift({ ...gift, donor_type: "trust", first_name: "", last_name: "", organisation_name: "Hope Trust", registration_number: "=IT1" }, { today });
    expect(!trust.ok && trust.errors.registration_number).toMatch(/^Registration number starts with "="/);
    const mail = checkGift({ ...gift, email: '=HYPERLINK("x")' }, { today });
    expect(!mail.ok && mail.errors.email).toMatch(/^Email starts with "="/);
  });
  it("still takes an ordinary name with = inside it", () => {
    expect(checkGift({ ...gift, first_name: "Ann=Marie" }, { today }).ok).toBe(true);
  });
});
