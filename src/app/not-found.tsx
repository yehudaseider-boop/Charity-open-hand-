import Link from "next/link";
import { ErrorPanel, errorPanelSecondary } from "@/components/error-panel";

/** The same card as the error pages (states sweep, 02/12/2026), with the way on and a person to reach. */
export default function NotFound() {
  return (
    <ErrorPanel
      alert={false}
      title="Page not found"
      help="If a link from us brought you here:"
      actions={
        <>
          <Link href="/charities" className="pressable inline-flex min-h-12 items-center rounded-[1.125rem] bg-coral px-5 font-bold text-navy">Find a charity</Link>
          <Link href="/" className={errorPanelSecondary}>Go to the home page</Link>
        </>
      }
    >
      This page doesn&apos;t exist, or you don&apos;t have access to it.
    </ErrorPanel>
  );
}
