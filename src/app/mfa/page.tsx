import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import { leadsToCharitySide } from "@/lib/charity-side";
import { redirect } from "next/navigation";
import { SupportContact } from "@/components/legal";
import { getViewer, signedInWithPassword } from "@/lib/auth";
import { passedSecondStep, safeNextPath } from "@/lib/mfa";
import { createClient } from "@/lib/supabase/server";
import { CodeField, Enrol } from "./enrol";
import { verifyCode } from "./actions";
import Link from "next/link";
import { SafeForm } from "@/components/forms/safe-form";
import { PendingButton } from "@/components/forms/pending-button";

export const metadata: Metadata = { title: "Second step", robots: { index: false, follow: false } };

export default async function MfaPage({ searchParams }: PageProps<"/mfa">) {
  const sp = await searchParams;
  const next = safeNextPath(sp.next);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // Only sessions started with an emailed code reach the second step (see auth.ts).
  if (!user || (await signedInWithPassword(supabase))) redirect(`/login?next=${encodeURIComponent(`/mfa?next=${encodeURIComponent(next)}`)}`);
  if (await passedSecondStep(supabase)) redirect(next);
  // Only charity admins and Givezy staff need a second step; anyone else is sent on their way.
  const viewer = await getViewer();
  if (viewer && viewer.managedCharityIds.length === 0 && !viewer.isPlatformAdmin) redirect(next.startsWith("/charity-admin") || next.startsWith("/admin") ? "/account" : next);

  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verified = factors?.totp?.[0]; // listFactors returns verified factors here
  const error =
    sp.error === "code" ? "That code didn't work. Check the code and try again."
    : sp.error === "busy" ? "Too many tries. Please wait 15 minutes and try again."
    : sp.error === "locked" ? "Too many wrong codes, so this sign-in is paused to keep the account safe. You can try again 24 hours after the first of those tries. If that wasn't you, email hello@givezy.co.za."
    : null;

  return (
    <div className="mx-auto max-w-md rounded-card border-2 border-border bg-surface p-6 sm:p-8">
      {leadsToCharitySide(next) ? <ChromeMark kind="charity" /> : null}
      <h1 className="font-display text-2xl text-indigo">{verified ? "Enter your code" : "Set up a second step"}</h1>
      <div className="mt-4">
        {error ? <p role="alert" className="mb-3 text-sm text-danger">{error}</p> : null}
        {verified ? (
          <SafeForm action={verifyCode} className="space-y-3">
            <p className="text-sm text-muted">Open your authenticator app and enter the 6-digit code for Givezy.</p>
            <input type="hidden" name="factorId" value={verified.id} />
            <input type="hidden" name="next" value={next} />
            <CodeField />
            <PendingButton pendingLabel="Checking…" className="w-full rounded-control bg-brand px-4 py-2.5 font-medium text-brand-contrast">Continue</PendingButton>
          </SafeForm>
        ) : (
          <Enrol next={next} />
        )}
        {verified ? (
          <p className="mt-4 text-xs text-muted">
            Lost your phone or changed it? We can reset this for you once we&apos;ve checked it&apos;s you: <SupportContact />.
          </p>
        ) : (
          <p className="mt-4 text-xs text-muted">This protects your donors&apos; details. It takes a minute, once.</p>
        )}
        <p className="mt-4 text-sm"><Link href="/account" className="text-brand underline">Back to your account</Link></p>
      </div>
    </div>
  );
}
