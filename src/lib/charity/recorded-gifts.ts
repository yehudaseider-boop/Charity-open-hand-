import { legalConfig } from "@/config/legal";
/**
 * Gifts a charity records itself (21/10/2026): EFT, cash, a debit order or another programme, typed in one at
 * a time or imported from a CSV file. Pure: no database, no clock (the caller passes "today"). Every rule here
 * says what is wrong in plain words; nothing is guessed. An amount or a date that could be read two ways is
 * refused with how to write it, never read one way silently.
 */
import { platformConfig } from "@/config/platform";
import { taxYearFor } from "@/lib/dates";
import { typedDay } from "@/lib/typed-date";
import { formatRand, parseRandToCents, usesCommaThousands } from "@/lib/money";
import { normaliseSaPhone, SA_PHONE } from "@/lib/phone";
import { plainPunctuation } from "@/lib/plain-text";
import { isValidSaIdNumber, saIdDigits } from "@/lib/sa-id";
import { DONOR_TAX_REFERENCE_FIRST_DIGITS, isValidCompanyRegistration, isValidTaxReference } from "@/lib/sars-numbers";
import { TAX_NUMBER_MESSAGES } from "@/lib/donations/s18a-rules";

export const RECORDED_METHODS = {
  eft: "EFT (bank transfer)",
  cash: "Cash",
  debit_order: "Debit order",
  other_programme: "Another giving programme",
  other: "Other",
} as const;
export type RecordedMethod = keyof typeof RECORDED_METHODS;

/** How a gift came in, in words: "EFT (recorded by you)" for one the charity recorded, else "Givezy". */
export function cameInBy(recordedMethod: string | null | undefined): string {
  return recordedMethod && Object.hasOwn(RECORDED_METHODS, recordedMethod) ? `${RECORDED_METHODS[recordedMethod as RecordedMethod]} (recorded by you)` : "Givezy";
}
export const isRecordedMethod = (s: unknown): s is RecordedMethod => typeof s === "string" && Object.hasOwn(RECORDED_METHODS, s);

/** The most rows one file may hold, and its largest size: a bigger file is split in two. */
export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 1_000_000;

/** One gift as typed or read from a file: every field a string, as it arrived. */
export type GiftFields = Partial<Record<GiftField, string>>;
export type GiftField =
  | "date" | "amount" | "method" | "donor_type" | "first_name" | "last_name" | "organisation_name" | "registration_number"
  | "email" | "phone" | "wants_18a" | "id_number" | "tax_reference" | "address_line1" | "address_line2" | "suburb" | "city"
  | "postal_code" | "campaign" | "reference";

/** A gift that passed every check, ready to record. */
export type CleanGift = {
  /** yyyy-mm-dd */
  date: string;
  amountCents: number;
  method: RecordedMethod;
  donorType: "individual" | "company" | "trust";
  firstName: string | null;
  lastName: string | null;
  organisationName: string | null;
  registrationNumber: string | null;
  /** Needed only for an s18A receipt (Yehuda, 04/12/2026): a gift recorded without one has null here. */
  email: string | null;
  phone: string | null;
  wants18a: boolean;
  idNumber: string | null;
  taxReference: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  suburb: string | null;
  city: string | null;
  postalCode: string | null;
  /** The campaign's title as typed (matched to one of the charity's campaigns by the caller). */
  campaign: string | null;
  reference: string | null;
};

export type GiftCheck = { ok: true; gift: CleanGift } | { ok: false; errors: Partial<Record<GiftField, string>> };

/** One line of text: line breaks, control and direction characters become spaces, then trimmed. */
function oneLine(v: string | undefined, max: number): string | null {
  if (v === undefined) return null;
  // Typographic quotes, dashes and odd spaces made plain, as at checkout, so SARS's file can hold them (20/11/2026).
  const s = plainPunctuation(v).replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

/**
 * An amount from a person or a bank file, in cents. "1250", "1 250", "R1 250.50", "1250,50", "1,250.00" and
 * "1.250,00" are clear. "1,250" and "1.250" are not (R1 250 or R1.25?), so they are refused with how to write them.
 */
export function parseGiftAmount(raw: string | undefined): { cents: number } | { error: string } {
  // Spaces may only separate thousands in groups of three ("1 250", "12 500 000"): "12 50" is refused, never read as
  // R1 250 (review 30/11/2026).
  const spaced = (raw ?? "").trim().replace(/^R\s*/i, "").replace(/[\s ]+/g, " ");
  const wholePart = spaced.split(/[.,](?=\d{1,2}$)/)[0];
  if (/\d \d/.test(wholePart) && !/^\d{1,3}( \d{3})+$/.test(wholePart)) {
    return { error: `"${raw?.trim()}" could be read two ways. Write it as 1250 or 1250.00` };
  }
  const s = (raw ?? "").trim().replace(/^R\s*/i, "").replace(/[\s ]/g, "");
  if (!s) return { error: "Amount missing" };
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  let normal = s;
  if (lastComma >= 0 && lastDot >= 0) {
    // Both marks: the last one is the decimal mark and the other separates thousands, in proper groups of
    // three ("1,250.00", "1.250,00"). Anything else ("1,25.00") is refused rather than read one way.
    const dec = lastDot > lastComma ? "." : ",";
    const sep = dec === "." ? "," : ".";
    const [whole, cents] = [s.slice(0, s.lastIndexOf(dec)), s.slice(s.lastIndexOf(dec) + 1)];
    const groups = new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`);
    if (!groups.test(whole) || !/^\d{1,2}$/.test(cents)) return { error: `"${raw?.trim()}" could be read two ways. Write it as 1250 or 1250.00` };
    normal = `${whole.split(sep).join("")}.${cents}`;
  } else if (usesCommaThousands(s) || /\d\.\d{3}$/.test(s) || /\d\.\d{3}\./.test(s)) {
    return { error: `"${raw?.trim()}" could be read two ways. Write it as 1250 or 1250.00` };
  }
  const cents = parseRandToCents(normal);
  if (cents === null) return { error: `"${raw?.trim()}" isn't an amount we can read. Write it as 1250 or 1250.00` };
  if (cents <= 0) return { error: "The amount must be more than R0" };
  if (cents > platformConfig.maxDonationCents) return { error: `Over ${formatRand(platformConfig.maxDonationCents)}: please check it, or tell us and we'll add it (email ${legalConfig.supportEmail ?? "us"}${legalConfig.supportWhatsApp ? ` or WhatsApp ${legalConfig.supportWhatsApp}` : ""})` };
  return { cents };
}

/** A date written dd/mm/yyyy (SA), d/m/yyyy or yyyy-mm-dd, as yyyy-mm-dd. Never in the future. */
export function parseGiftDate(raw: string | undefined, today: string): { date: string } | { error: string } {
  const s = (raw ?? "").trim();
  if (!s) return { error: "Date missing" };
  const iso = typedDay(s);
  if (!iso) {
    const shaped = /^(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s*[/.\- ]\s*\d{1,2}\s*[/.\- ]\s*\d{4}|\d{8})$/.test(s);
    return { error: shaped ? `"${s}" isn't a real date (dd/mm/yyyy)` : `"${s}" isn't a date we can read. Write it as dd/mm/yyyy, for example 05/03/2026` };
  }
  const y = Number(iso.slice(0, 4));
  if (iso > today) return { error: `${s} is in the future` };
  if (y < 2000) return { error: `${s} is too long ago to record` };
  return { date: iso };
}

/** Could this dd/mm date also be read mm/dd? (Both parts 12 or under, and different.) */
export function dateReadsBothWays(raw: string | undefined): boolean {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}$/.exec((raw ?? "").trim());
  return Boolean(match && Number(match[1]) <= 12 && Number(match[2]) <= 12 && match[1] !== match[2]);
}

const YES = new Set(["yes", "y", "true", "1", "on", "ja"]);
const NO = new Set(["", "no", "n", "false", "0", "off", "nee"]);

function parseMethod(raw: string | undefined, fallback: RecordedMethod | null): RecordedMethod | null {
  const s = (raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return fallback;
  if (isRecordedMethod(s)) return s;
  const words: Record<string, RecordedMethod> = { bank: "eft", transfer: "eft", bank_transfer: "eft", debit: "debit_order", debitorder: "debit_order", programme: "other_programme", program: "other_programme" };
  return words[s] ?? null;
}

/** A cell that starts with = is a formula a spreadsheet saved as text, never a name, an address or an email. */
export const FORMULA = /^=/;
export const formulaProblem = (label: string) => `${label} starts with "=", which a spreadsheet reads as a formula. Type it as plain text`;

/**
 * Check one gift. `fallbackMethod` is the method chosen for the whole file, used where a row leaves it out.
 * `today` is yyyy-mm-dd in Johannesburg time.
 */
export function checkGift(f: GiftFields, opts: { today: string; fallbackMethod?: RecordedMethod | null }): GiftCheck {
  const e: Partial<Record<GiftField, string>> = {};
  const date = parseGiftDate(f.date, opts.today);
  if ("error" in date) e.date = date.error;
  const amount = parseGiftAmount(f.amount);
  if ("error" in amount) e.amount = amount.error;
  const method = parseMethod(f.method, opts.fallbackMethod ?? null);
  if (!method) e.method = f.method?.trim() ? `"${f.method.trim()}" isn't a way of giving we know. Use EFT, cash, debit order, other programme or other` : "Choose how the gift came in";

  const typeRaw = (f.donor_type ?? "").trim().toLowerCase();
  const donorType = typeRaw === "" || typeRaw === "individual" || typeRaw === "person" ? "individual" : typeRaw === "company" ? "company" : typeRaw === "trust" ? "trust" : null;
  if (!donorType) e.donor_type = "Donor type is individual, company or trust";

  const firstName = oneLine(f.first_name, 80), lastName = oneLine(f.last_name, 80);
  const organisationName = oneLine(f.organisation_name, 200), registrationNumber = oneLine(f.registration_number, 40);
  if (donorType === "individual") {
    if (!firstName) e.first_name = "First name missing";
    if (!lastName) e.last_name = "Surname missing";
  } else if (donorType && !organisationName) e.organisation_name = "Organisation name missing";

  const s18aRaw = (f.wants_18a ?? "").trim().toLowerCase();
  const wants18a = YES.has(s18aRaw);
  if (!wants18a && !NO.has(s18aRaw)) e.wants_18a = 'Write "yes" or "no" for the s18A receipt';

  // An email only when an s18A receipt is wanted (Yehuda, 04/12/2026): a cash gift from someone with no email address
  // can still be recorded. A mistyped one is refused either way.
  const email = (f.email ?? "").trim().toLowerCase();
  if (!email) {
    if (wants18a) e.email = "Email missing (we send the s18A receipt there)";
  } else if (FORMULA.test(email)) e.email = formulaProblem("Email");
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) e.email = `"${f.email?.trim()}" isn't an email address`;

  // The same phone rule as the donor import and the donate form (src/lib/phone.ts).
  const phone = normaliseSaPhone(f.phone ?? "") || null;
  if (phone && !SA_PHONE.test(phone)) e.phone = "Use a South African number, e.g. 082 123 4567";

  const idNumber = saIdDigits(f.id_number ?? "") || null;
  const taxReference = (f.tax_reference ?? "").replace(/\s/g, "") || null;
  const addressLine1 = oneLine(f.address_line1, 200), city = oneLine(f.city, 80);
  const postalCode = (f.postal_code ?? "").trim() || null;
  if (idNumber && !isValidSaIdNumber(idNumber)) e.id_number = "That isn't a valid SA ID number";
  if (taxReference && !/^\d{10}$/.test(taxReference)) e.tax_reference = TAX_NUMBER_MESSAGES.notTenDigits;
  else if (taxReference && !isValidTaxReference(taxReference, DONOR_TAX_REFERENCE_FIRST_DIGITS)) e.tax_reference = TAX_NUMBER_MESSAGES.wrong;
  if (postalCode && !/^\d{4}$/.test(postalCode)) e.postal_code = "Postal codes are 4 digits";
  if (wants18a) {
    // What SARS needs on the receipt (section 18A(2)): the donor's name and address, and who they are.
    if (!addressLine1) e.address_line1 = "Street address missing (needed on the s18A receipt)";
    if (!city) e.city = "City or town missing (needed on the s18A receipt)";
    if (!postalCode) e.postal_code = "Postal code missing (needed on the s18A receipt)";
    // SARS needs a person's SA ID number to report the receipt (decided 03/11/2026), and the income tax number must
    // appear on the certificate (the accountant, 03/12/2026).
    if (!taxReference) e.tax_reference = "Income tax number missing (needed on the s18A receipt)";
    if (donorType === "individual" && !idNumber) e.id_number = "SA ID number missing (SARS needs it for the s18A receipt)";
    if (donorType && donorType !== "individual" && !registrationNumber) e.registration_number = "Registration number missing (needed on the s18A receipt)";
    else if (donorType === "company" && registrationNumber && !isValidCompanyRegistration(registrationNumber, new Date())) {
      e.registration_number = "Use the company's CIPC number, for example 2015/123456/07";
    }
  }

  // The same rule as the donor import (break-it, 10/12/2026: the gift import took "=HYPERLINK(...)" as a first name).
  // Every text that is kept and shown again (the s18A receipt, the dashboard, downloads) is checked.
  const texts: [GiftField, string | null | undefined, string][] = [
    ["first_name", firstName, "First name"], ["last_name", lastName, "Surname"], ["organisation_name", organisationName, "Organisation name"],
    ["registration_number", registrationNumber, "Registration number"], ["address_line1", addressLine1, "Address"],
    ["address_line2", oneLine(f.address_line2, 200), "Address line 2"], ["suburb", oneLine(f.suburb, 80), "Suburb"], ["city", city, "City"],
    ["reference", oneLine(f.reference, 100), "Reference"],
  ];
  for (const [field, value, label] of texts) if (value && FORMULA.test(value)) e[field] = formulaProblem(label);

  if (Object.keys(e).length) return { ok: false, errors: e };
  return {
    ok: true,
    gift: {
      date: (date as { date: string }).date,
      amountCents: (amount as { cents: number }).cents,
      method: method!,
      donorType: donorType!,
      firstName: donorType === "individual" ? firstName : null,
      lastName: donorType === "individual" ? lastName : null,
      organisationName: donorType === "individual" ? null : organisationName,
      registrationNumber: donorType === "individual" ? null : registrationNumber,
      email: email || null,
      phone,
      wants18a,
      idNumber: wants18a ? idNumber : null,
      taxReference: wants18a ? taxReference : null,
      addressLine1: wants18a ? addressLine1 : null,
      addressLine2: wants18a ? oneLine(f.address_line2, 200) : null,
      suburb: wants18a ? oneLine(f.suburb, 80) : null,
      city: wants18a ? city : null,
      postalCode: wants18a ? postalCode : null,
      campaign: oneLine(f.campaign, 120),
      reference: oneLine(f.reference, 100),
    },
  };
}

/** The noon of a gift's date in Johannesburg, as the moment it was paid (clear of any time-zone edge). */
export function paidAtOf(date: string): string {
  return `${date}T12:00:00+02:00`;
}

/** The tax year a recorded gift falls in. */
export const taxYearOfGift = (date: string) => taxYearFor(paidAtOf(date));

// ---------------------------------------------------------------------------------------------------------
// Files

/** Read CSV text into rows of cells (quotes, doubled quotes, commas, semicolons and line breaks in quotes). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  // Excel in South Africa often saves with semicolons: use whichever the header line has more of.
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Column headings we understand, in plain words, with the other ways people write them. */
const HEADINGS: Record<GiftField, string[]> = {
  date: ["date", "gift date", "donation date", "transaction date", "datum"],
  amount: ["amount", "amount (r)", "rand", "value", "donation", "bedrag"],
  method: ["method", "how", "payment method", "type of payment", "channel"],
  donor_type: ["donor type", "type"],
  first_name: ["first name", "firstname", "name", "given name"],
  last_name: ["surname", "last name", "lastname", "family name"],
  organisation_name: ["organisation", "organization", "company", "organisation name", "company name", "trust name"],
  registration_number: ["registration number", "reg number", "company registration"],
  email: ["email", "e-mail", "email address"],
  phone: ["phone", "cell", "mobile", "phone number", "cellphone"],
  wants_18a: ["s18a", "18a", "s18a receipt", "wants s18a", "section 18a"],
  id_number: ["id number", "sa id", "id", "identity number"],
  tax_reference: ["tax number", "income tax number", "tax reference"],
  address_line1: ["address", "street address", "address line 1", "address 1"],
  address_line2: ["address line 2", "address 2"],
  suburb: ["suburb"],
  city: ["city", "town", "city or town"],
  postal_code: ["postal code", "postcode", "code", "zip"],
  campaign: ["campaign", "appeal", "project"],
  reference: ["reference", "ref", "bank reference", "transaction reference"],
};

/** The headings of the template file, in order. */
export const TEMPLATE_HEADINGS = ["Date", "Amount", "Method", "Donor type", "First name", "Surname", "Organisation", "Registration number", "Email", "Phone", "s18A", "ID number", "Tax number", "Address", "Address line 2", "Suburb", "City", "Postal code", "Campaign", "Reference"];

/**
 * Fields where using the wrong one of two columns would put a wrong fact on a gift or an s18A receipt (review
 * 21/11/2026): the date, the amount, who it is from, and the details SARS reads.
 */
const ONE_COLUMN_ONLY: GiftField[] = ["date", "amount", "email", "id_number", "tax_reference", "wants_18a"];

/**
 * Which column holds which field. Unknown columns are listed so the person sees what was left out. Two columns for
 * one of ONE_COLUMN_ONLY ("Date" and "Transaction date", or two "Amount" columns) can't be told apart, so they are
 * reported in `twice` and the file is refused (review 21/11/2026): taking the first one silently could record the
 * wrong date or amount. For any other field (ordinary exports have "Phone" and "Mobile", or "Name" and "First name")
 * the first column is used and the others are listed with the unknown ones, under "Columns we didn't use".
 */
export function mapHeadings(header: string[]): { columns: Partial<Record<GiftField, number>>; unknown: string[]; missing: GiftField[]; twice: string[][] } {
  const columns: Partial<Record<GiftField, number>> = {};
  const seen: Partial<Record<GiftField, string[]>> = {};
  const unknown: string[] = [];
  header.forEach((raw, i) => {
    const h = raw.trim().toLowerCase().replace(/\s+/g, " ");
    const field = (Object.keys(HEADINGS) as GiftField[]).find((f) => HEADINGS[f].includes(h));
    if (field && columns[field] === undefined) {
      columns[field] = i;
      seen[field] = [raw.trim()];
    } else if (field && ONE_COLUMN_ONLY.includes(field)) seen[field]!.push(raw.trim());
    else if (h) unknown.push(raw.trim());
  });
  // No Email column is fine: a gift without an s18A receipt needs no email (04/12/2026); a row that wants one says so.
  const missing = (["date", "amount"] as GiftField[]).filter((f) => columns[f] === undefined);
  const twice = Object.values(seen).filter((names): names is string[] => Boolean(names && names.length > 1));
  return { columns, unknown, missing, twice };
}

export type RowResult = { line: number; fields: GiftFields; check: GiftCheck; duplicateOf?: string; duplicateOfErased?: boolean };
export type FileCheck =
  | { ok: false; message: string }
  | { ok: true; rows: RowResult[]; unknownColumns: string[]; good: number; bad: number; totalCents: number; datesReadBothWays: boolean };

/** Read and check a whole file. `seen` holds keys of gifts already recorded (see giftKey), to spot repeats. */
export function checkFile(text: string, opts: { today: string; fallbackMethod: RecordedMethod | null; seen?: Set<string> }): FileCheck {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, message: "This file is over 1 MB. Split it into smaller files and import them one at a time." };
  const all = parseCsv(text);
  if (all.length < 2) return { ok: false, message: "This file has no gifts in it: we need a heading row and at least one gift." };
  const { columns, unknown, missing, twice } = mapHeadings(all[0]);
  if (twice.length) {
    return { ok: false, message: `Two columns mean the same thing (${twice.map((t) => t.map((n) => `"${n}"`).join(" and ")).join("; ")}), so we can't tell which one to use. Keep one of them and check the file again. Nothing was recorded.` };
  }
  if (missing.length) {
    const names: Record<string, string> = { date: "Date", amount: "Amount" };
    return { ok: false, message: `We couldn't find the ${missing.map((m) => names[m]).join(", ")} column. Use the headings in our template (download it below).` };
  }
  if (all.length - 1 > MAX_IMPORT_ROWS) return { ok: false, message: `This file has ${all.length - 1} gifts. Import at most ${MAX_IMPORT_ROWS} at a time: split it into smaller files.` };
  const seen = new Set(opts.seen ?? []);
  const rows: RowResult[] = all.slice(1).map((cells, i) => {
    const fields: GiftFields = {};
    for (const [f, col] of Object.entries(columns) as [GiftField, number][]) fields[f] = cells[col] ?? "";
    // More filled cells than headings: something unquoted (often an amount like 1,250) split a cell in
    // two, so every value after it sits under the wrong heading. Refused rather than recorded shifted.
    const spill = cells.slice(all[0].length).some((c) => c.trim());
    const check: GiftCheck = spill
      ? { ok: false, errors: { amount: "This row has more values than there are headings, so its details are in the wrong columns. An amount like 1,250 splits in two: write it as 1250, or put it in quotes" } }
      : checkGift(fields, { today: opts.today, fallbackMethod: opts.fallbackMethod });
    const r: RowResult = { line: i + 2, fields, check };
    if (check.ok) {
      const key = giftKey(check.gift);
      const hit = alreadyRecorded(seen, check.gift);
      if (hit) r.duplicateOf = key;
      if (hit === "erased") r.duplicateOfErased = true;
      seen.add(key);
    }
    return r;
  });
  const good = rows.filter((r) => r.check.ok && !r.duplicateOf);
  return {
    ok: true,
    rows,
    unknownColumns: unknown,
    good: good.length,
    bad: rows.length - good.length,
    totalCents: good.reduce((t, r) => t + (r.check.ok ? r.check.gift.amountCents : 0), 0),
    // No date in the file settles which part is the day (none over 12), and some could be read either way.
    datesReadBothWays: !rows.some((r) => Number(/^(\d{1,2})[/.-]\d{1,2}[/.-]\d{4}$/.exec((r.fields.date ?? "").trim())?.[1] ?? 0) > 12) && rows.some((r) => dateReadsBothWays(r.fields.date)),
  };
}

/** What giftKey needs to know about a gift. The names matter only for a gift without an email. */
export type GiftKeyFacts = {
  reference: string | null;
  email: string | null;
  amountCents: number;
  date: string;
  donorType?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  organisationName?: string | null;
};

/** A name as compared for repeats: lower case, spaces collapsed, trimmed (as record_gifts compares it). */
const sameName = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * What makes a recorded gift "the same one" as another: the charity's own reference when there is one, else
 * the donor's email, the amount and the date. Without an email (04/12/2026): the donor type and name, the amount and
 * the date. A second file with the same gifts is caught this way. The database holds the same rule (record_gifts,
 * 20261204000001_recorded_gifts_without_email.sql).
 */
export function giftKey(g: GiftKeyFacts): string {
  if (g.reference) return `ref:${g.reference.toLowerCase()}`;
  if (g.email) return `gift:${g.email.toLowerCase()}|${g.amountCents}|${g.date}`;
  // Parts joined with a character no typed name can hold (oneLine turns it into a space), so "A|B" + "C" and "A" +
  // "B|C" stay apart.
  const name = g.donorType === "individual" ? `${sameName(g.firstName)}\u0000${sameName(g.lastName)}` : sameName(g.organisationName);
  return `named:${g.donorType ?? ""}\u0000${name}\u0000${g.amountCents}\u0000${g.date}`;
}

/**
 * A recorded gift whose donor was erased has lost its email, so its own key can't catch the same bank line
 * imported again. It keeps this key instead: amount and date only, and nothing about the person. A new gift
 * without a reference that matches it is held back too; with a reference it can be recorded.
 */
export function erasedGiftKey(g: { amountCents: number; date: string }): string {
  return `erased:${g.amountCents}|${g.date}`;
}

/** Is this gift already recorded: by its own key, or (without a reference) as an erased donor's gift? */
export function alreadyRecorded(seen: Set<string>, g: GiftKeyFacts): "same" | "erased" | null {
  if (seen.has(giftKey(g))) return "same";
  if (!g.reference && seen.has(erasedGiftKey(g))) return "erased";
  return null;
}
