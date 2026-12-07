import type { Metadata } from "next";
import Link from "next/link";
import { ErrorPanel, errorPanelSecondary } from "@/components/error-panel";
import { NotFoundWords } from "@/components/not-found-words";
import { NothingFoundPetal } from "@/components/petal-moments/nothing-found";

/** Its own tab title, in the site's pattern ("Page not found | Givezy"), not the plain site name (review 04/12/2026). */
export const metadata: Metadata = { title: "Page not found" };

/**
 * The same card as the error pages (states sweep, 02/12/2026), with the way on and a person to reach. Static: the words
 * that depend on the address are chosen in the browser (review 05/12/2026).
 */
export default function NotFound() {
  return (
    <ErrorPanel
      alert={false}
      title="Page not found"
      pointer={<NothingFoundPetal />}
      help="If a link from us brought you here:"
      actions={
        <>
          <Link href="/charities" className="pressable inline-flex min-h-12 items-center rounded-[1.125rem] bg-coral px-5 font-bold text-navy">Find a charity</Link>
          <Link href="/" className={errorPanelSecondary}>Go to the home page</Link>
        </>
      }
    >
      <NotFoundWords />
    </ErrorPanel>
  );
}
