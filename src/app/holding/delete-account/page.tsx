import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import DeleteAccountInfoPage, { metadata as page } from "@/app/delete-account/page";

// Never listed by search engines (review 05/12/2026): these pages repeat the real page's title and description, and
// only stand in for it on a holding address until launch. Links on them are still followed.
export const metadata: Metadata = { ...page, robots: { index: false, follow: true } };

/** How to delete your account, with the holding page's header and footer, on a holding address (see holding/privacy/page.tsx). */
export default function HoldingDeleteAccountPage() {
  return (
    <>
      <ChromeMark kind="holding" />
      <DeleteAccountInfoPage />
    </>
  );
}
