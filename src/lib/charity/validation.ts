import { z } from "zod";
import { normaliseSaPhone, SA_PHONE } from "@/lib/phone";
import { normaliseLineBreaks } from "@/lib/text";

const tooLong = (max: number) => `Please keep it to ${max.toLocaleString("en-ZA").replace(/[\s,]/g, " ")} characters or fewer`;
const optional = (max = 200) => z.string().max(max, tooLong(max)).optional();
const required = (label: string, max = 200) =>
  z
    .string({ error: (issue) => (issue.input === undefined ? `Enter the ${label.toLowerCase()}` : undefined) })
    .min(1, `Enter the ${label.toLowerCase()}`)
    .max(max, tooLong(max));

/**
 * NPO and PBO numbers (02/12/2026, Yehuda: "make rules but not so harsh so hello wouldn't work but numbers would"; every
 * charity is checked against the public register by a person before approval). After taking out spaces, dashes,
 * slashes, dots and the word NPO or PBO, what is left must be digits, at least 3 of them. No official length is assumed.
 */
function registrationDigits(v: string, word: "NPO" | "PBO"): boolean {
  const rest = v.toUpperCase().replace(new RegExp(`^${word}|${word}$`, "g"), "").replace(/[\s\-/.]/g, "").replace(new RegExp(`^${word}|${word}$`, "g"), "");
  return /^\d{3,}$/.test(rest);
}
export const looksLikeNpoNumber = (v: string): boolean => registrationDigits(v, "NPO");
export const looksLikePboNumber = (v: string): boolean => registrationDigits(v, "PBO");
export const NPO_FORMAT = "That doesn't look like an NPO number. Type the number from your NPO certificate, for example 123-456 NPO.";
/** A PBO reference number: Givezy states no official format for it, so only that it is digits (02/12/2026). */
export const PBO_FORMAT = "That doesn't look like a PBO reference number. Copy it from your PBO approval letter from SARS.";

export const organisationSchema = z
  .object({
    // The message names the box as the person sees it ("Name donors will see"), 02/12/2026.
    name_en: required("Name donors will see", 120),
    legal_name_en: required("Registered legal name", 200),
    npo_number: optional(40).refine((v) => v === undefined || looksLikeNpoNumber(v), NPO_FORMAT),
    pbo_number: optional(40).refine((v) => v === undefined || looksLikePboNumber(v), PBO_FORMAT),
    s18a_reference: optional(40),
  })
  .refine((v) => v.npo_number || v.pbo_number, {
    message: "Enter an NPO number or a PBO reference number",
    path: ["npo_number"],
  })
  .refine((v) => !v.s18a_reference || v.pbo_number, {
    message: "An s18A-approved organisation must have a PBO reference number",
    path: ["pbo_number"],
  });

export const addressSchema = z.object({
  address_line1: required("Street address"),
  address_line2: optional(),
  suburb: optional(80),
  city: required("City", 80),
  // South African postal codes are 4 digits: "12345" is told that, not "keep it to 4 characters" (02/12/2026).
  postal_code: required("Postal code", 40).regex(/^\d{4}$/, "Postal codes have 4 digits"),
});

export const contactSchema = z.object({
  contact_name: required("Contact person"),
  contact_email: z.email("Enter a valid email address"),
  contact_phone: z
    .string()
    .regex(SA_PHONE, "Use a South African number, for example 082 123 4567")
    .optional()
    .transform((v) => v),
});

export const bankNames = [
  "Absa",
  "African Bank",
  "Capitec",
  "Capitec Business",
  "Discovery Bank",
  "FNB",
  "Investec",
  "Nedbank",
  "Standard Bank",
  "TymeBank",
  "Other",
] as const;

/** A number typed with spaces or dashes ("250 655", "250-655"), without them. */
const digitsOnly = (v: unknown) => (typeof v === "string" ? v.replace(/[\s-]/g, "") : v);

export const bankSchema = z.object({
  bank_name: z.enum(bankNames, { error: "Choose your bank" }),
  bank_account_holder: required("Account holder name"),
  // Typed as on a bank letter ("1234 5678 90", "250-655"): spaces and dashes are taken out before the check.
  bank_account_number: z.preprocess(digitsOnly, required("Account number", 16).regex(/^\d{6,16}$/, "Account number is 6 to 16 digits")),
  bank_branch_code: z.preprocess(digitsOnly, required("Branch code", 6).regex(/^\d{6}$/, "Branch code is 6 digits")),
});

export const profileSchema = z.object({
  name_en: required("Name", 120),
  description_en: optional(3000),
  funds_use_en: optional(1500),
  thank_you_en: optional(300),
  impact_en: optional(140),
  // "example.org.za" is how people type it: https:// is added for them.
  website: z
    .preprocess(
      (v) => (typeof v === "string" && v.trim() && !/^[a-z]+:\/\//i.test(v.trim()) ? `https://${v.trim()}` : v),
      // A space can pass the URL rule (in the path) but not the database check: refused first, with what to change.
      z
        .string()
        .regex(/^\S*$/, "Take out the spaces: a website address has none, for example example.org.za/donate")
        .pipe(z.url({ protocol: /^https?$/, error: "Enter your website address, for example example.org.za" })),
    )
    .optional(),
});

export const documentTypes = {
  npo_certificate: "NPO registration certificate",
  pbo_approval: "PBO approval letter (SARS)",
  s18a_approval: "s18A approval (SARS)",
  bank_confirmation: "Bank confirmation letter",
  receipting_mandate: "Signed receipting mandate",
  other: "Other supporting document",
} as const;
export type DocumentType = keyof typeof documentTypes;

// 4 MB: the hosting (Vercel) refuses any request over 4.5 MB before our code sees it, so the limit sits below that.
// The one limit: the file picker (src/components/forms/fields.tsx) checks the same number before uploading.
export const MAX_UPLOAD_MB = 4;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const DOCUMENT_MIME = ["application/pdf", "image/jpeg", "image/png"] as const;
export const IMAGE_MIME = ["image/jpeg", "image/png", "image/webp"] as const;

/** Phone numbers as typed: "082 123 4567" -> "0821234567", "+27 (0)82 123 4567" -> "+27821234567" (src/lib/phone.ts). */
export function normalisePhone(v: string | undefined) {
  return v === undefined ? undefined : normaliseSaPhone(v);
}

/** A short update from a charity, and a photo caption. */
export const updateSchema = z.object({
  // A line break counts as one character, as the text box counts it (it arrives as \r\n).
  body_en: z.preprocess(
    (v) => (typeof v === "string" ? normaliseLineBreaks(v) : v),
    z.string({ error: (i) => (i.input === undefined ? "Write your update" : undefined) }).min(1, "Write your update").max(500, "Please keep it to 500 characters or fewer"),
  ),
});
export const photoSchema = z.object({ caption_en: optional(120) });
export const MAX_PHOTOS = 12;
