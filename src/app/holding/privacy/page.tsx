import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import PrivacyPage, { metadata as page } from "@/app/privacy/page";

export const metadata: Metadata = { ...page };

/**
 * The privacy policy as a holding address (givezy.co.za until launch) shows it: the same page, with the holding page's
 * header and footer instead of the full site's (02/12/2026). The proxy sends /privacy here on such an address; the
 * address in the browser stays /privacy, and /holding itself is closed there (src/lib/coming-soon.ts).
 */
export default function HoldingPrivacyPage() {
  return (
    <>
      <ChromeMark kind="holding" />
      <PrivacyPage />
    </>
  );
}
