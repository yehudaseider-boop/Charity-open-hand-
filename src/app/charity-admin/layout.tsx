import { ChromeMark } from "@/components/chrome-mark";

/** The charity side wears its own header and footer, with no donor links (Yehuda 30/11/2026, option 1). */
export default function CharityAdminLayout({ children }: LayoutProps<"/charity-admin">) {
  return (
    <>
      <ChromeMark kind="charity" />
      {children}
    </>
  );
}
