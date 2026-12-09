/**
 * Legal details shown in the Privacy policy, Terms and footer. The ONLY place
 * they are set. Empty values show as "[to be confirmed]" and the pages carry a
 * draft notice until `reviewedByLegal` is true. Never fill these in by guess:
 * Yehuda supplies them, Yosef signs off the wording.
 */
import { POLICY_VERSION } from "@/lib/policy";

export const legalConfig = {
  /** Registered company name (CIPC, registered 30/11/2026; Yehuda supplied these three details). */
  companyName: "Givezy (Pty) Ltd" as string | null,
  /** CIPC registration number. */
  registrationNumber: "2026/944212/07" as string | null,
  /** Registered address. */
  address: "12 Mansion Street, Glenhazel, Johannesburg, Gauteng, 2192" as string | null,
  /**
   * Directors, as the ECT Act (s43) asks a website to list office bearers. From the legal doc of 09/12/2026; whether
   * to keep them on the Terms is on Yosef's sign-off list (point 6).
   */
  directors: ["Yehudah Leib Seider", "Josef Menachem Zimbler"] as readonly string[],
  /** POPIA Information Officer: name and contact email. */
  informationOfficer: { name: null as string | null, email: null as string | null },
  /** Where people send privacy requests and complaints (Yehuda, 16/11/2026: the one Givezy mailbox). */
  privacyEmail: "hello@givezy.co.za" as string | null,
  /** Where donors and charities ask for help (Yehuda, 16/11/2026: hello@givezy.co.za, the one Givezy mailbox). */
  supportEmail: "hello@givezy.co.za" as string | null,

  /** WhatsApp for questions (Yehuda, 19/11/2026), written as South Africans write it. Links use whatsAppChat() (src/lib/whatsapp.ts). */
  supportWhatsApp: "078 616 0489" as string | null,

  /** Version of the Terms and Privacy policy (set in src/lib/policy.ts, shared with the app). */
  policyVersion: POLICY_VERSION,

  /** Set to true only once Yosef has approved the wording. */
  reviewedByLegal: false,
} as const;

export const TBC = "[to be confirmed]";
export const show = (v: string | null | undefined) => v || TBC;
