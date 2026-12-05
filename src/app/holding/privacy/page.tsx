import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import PrivacyPage, { metadata as page } from "@/app/privacy/page";

// Never listed by search engines (review 05/12/2026): these pages repeat the real page's title and description, and
// only stand in for it on a holding address until launch. Links on them are still followed.
export const metadata: Metadata = { ...page, robots: { index: false, follow: true } };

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
