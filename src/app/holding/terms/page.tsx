import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import TermsPage, { metadata as page } from "@/app/terms/page";

export const metadata: Metadata = { ...page };

/** The terms with the holding page's header and footer, on a holding address (see holding/privacy/page.tsx). */
export default function HoldingTermsPage() {
  return (
    <>
      <ChromeMark kind="holding" />
      <TermsPage />
    </>
  );
}
