import type { Metadata } from "next";
import Link from "next/link";
import { SupportContact } from "@/components/legal";
import { confirmStop } from "./actions";
import { SafeForm } from "@/components/forms/safe-form";
import { PendingButton } from "@/components/forms/pending-button";
import { thankYousStopped } from "@/lib/charity/thank-you-send";

// The address carries the donor's link: never pass it on in a Referer header.
export const metadata: Metadata = { title: "Stop emails from charities", referrer: "no-referrer" };

/** From the link in a charity's thank-you. Asks first, so an email scanner opening the link changes nothing. */
export default async function StopThanksPage({ searchParams }: PageProps<"/thanks/stop">) {
  const sp = await searchParams;
  const token = typeof sp.t === "string" ? sp.t : "";
  // "Done" only after a real stop: the link's email is on the stop list. "?done=1" alone, or with a link that hasn't
  // stopped anything (or a lookup that failed), shows the question again instead.
  const done = sp.done === "1" && token ? await thankYousStopped(token).catch((e) => {
    console.error(e);
    return false;
  }) : false;
  return (
    <div className="mx-auto max-w-sm rounded-card border border-border bg-surface p-6">
      <h1 className="text-xl font-semibold">Emails from charities</h1>
      {done ? (
        <p className="mt-3 text-sm">Done. Charities won&apos;t send you thank-yous, news, appeals or reminders about your s18A details through Givezy any more. You still get your donation confirmations and s18A receipts.</p>
      ) : token ? (
        <SafeForm nothingTyped action={confirmStop} className="mt-4 space-y-3">
          <p className="text-sm">Stop thank-yous, news, appeals and reminders about your s18A details from all charities on Givezy? You will still get your donation confirmations and s18A receipts.</p>
          <input type="hidden" name="t" value={token} />
          {sp.error === "1" ? <p role="alert" className="text-sm text-danger">That link didn&apos;t work. Please use the link from your most recent thank-you email.</p> : null}
          {sp.error === "2" ? <p role="alert" className="text-sm text-danger">Something went wrong on our side, so nothing was changed. Please try again in a few minutes. If it keeps happening: <SupportContact />.</p> : null}
          <PendingButton pendingLabel="Stopping…" className="w-full rounded-control bg-brand px-4 py-2.5 font-medium text-brand-contrast">Stop emails from charities</PendingButton>
        </SafeForm>
      ) : (
        <p className="mt-3 text-sm text-muted">Open the link at the bottom of an email from a charity to stop them.</p>
      )}
      <Link href="/" className="mt-4 inline-block text-sm text-brand underline">Go to the home page</Link>
    </div>
  );
}
