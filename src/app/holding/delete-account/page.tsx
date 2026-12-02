import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import DeleteAccountInfoPage, { metadata as page } from "@/app/delete-account/page";

export const metadata: Metadata = { ...page };

/** How to delete your account, with the holding page's header and footer, on a holding address (see holding/privacy/page.tsx). */
export default function HoldingDeleteAccountPage() {
  return (
    <>
      <ChromeMark kind="holding" />
      <DeleteAccountInfoPage />
    </>
  );
}
