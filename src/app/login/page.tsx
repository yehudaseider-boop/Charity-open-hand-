import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import { leadsToCharitySide } from "@/lib/charity-side";
import Link from "next/link";
import { TermsAndPrivacyLinks } from "@/components/legal";
import { getViewer } from "@/lib/auth";
import { sendLoginLink, verifyLoginCode } from "./actions";
import { PendingButton } from "@/components/forms/pending-button";
import { SafeForm } from "@/components/forms/safe-form";
import { safeNextPath } from "@/lib/safe-path";
import { Splash } from "@/components/splash";
import { Illustration } from "@/components/illustration";
import { Bubbles } from "@/components/marketing";
import { sentProofMatches, signInMessage } from "@/lib/sign-in";
import { SignInEmailField } from "@/components/forms/sign-in-email-field";
import { BotCheck } from "@/components/forms/bot-check";
import { botCheckSiteKey } from "@/lib/bot-check";
import { typedEmail } from "@/lib/sign-in-email";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const sent = params.sent === "1";
  const error = signInMessage(params.error);
  const next = typeof params.next === "string" ? params.next : "/account";
  // What was typed comes back in the sign-in action's short-lived cookie, never in the page address (review 02/12/2026).
  const typed = await typedEmail();
  // "We sent a link to …" names the address only when our own server just sent to it (a signed, short-lived proof
  // from the sign-in action): a link anyone makes with ?sent=1 shows no address and no code box. Otherwise the box is
  // filled in only when the action sent the person back with a problem, as on the apply page (review 03/12/2026: on a
  // shared device, opening Sign in afresh showed the last person's address for up to the code's lifetime).
  const email = sent ? (sentProofMatches(typed, params.s) ? typed : "") : error ? typed : "";
  const viewer = await getViewer();
  // The bot check on asking for a sign-in email (23/11/2026): null while it is off.
  const botKey = botCheckSiteKey();

  return (
    <div className="full-bleed relative overflow-x-clip pb-16">
    {/* Signing in to go to the dashboard (or to apply): the charity header, no donor links (option 1, 30/11/2026). */}
    {leadsToCharitySide(next) ? <ChromeMark kind="charity" /> : null}
    <Bubbles
      items={[
        { c: "-left-24 top-10 h-72 w-72 bg-honey-soft" },
        { c: "-right-20 top-40 h-64 w-64 bg-peach" },
        { c: "left-[14%] top-[60%] h-6 w-6 bg-coral", anim: "bob" },
        { c: "right-[16%] top-24 h-10 w-10 border-[4px] border-brand", anim: "bob-slow" },
        { c: "right-[24%] bottom-24 h-4 w-4 bg-brand", anim: "bob" },
      ]}
    />
    <div className="relative mx-auto flex max-w-md flex-col items-center px-4 pt-6 sm:pt-12">
    <Illustration name={sent ? "mailSent" : "login"} sparkle={sent ? "hearts" : "stars"} className="absolute -left-72 top-24 hidden w-60 xl:block" />
    <Splash className="pop-in relative z-10 -mb-6 h-auto w-28 sm:w-32" />
    <div className="w-full rounded-[1.75rem] border-2 border-border bg-surface p-6 shadow-[0_24px_48px_rgba(9,37,119,0.08)] sm:p-8">
      <h1 className="text-[2rem] leading-tight">{sent ? "Check your email" : "Sign in"}</h1>
      {viewer && !sent ? (
        <p className="mt-3 text-sm">
          You&apos;re signed in{viewer.email ? ` as ${viewer.email}` : ""}. <Link href={safeNextPath(next)} className="text-brand underline">{safeNextPath(next) === "/account" ? "Go to your account" : "Carry on"}</Link>.
        </p>
      ) : sent ? (
        <div className="mt-3 space-y-4">
          <p className="text-[15px] text-muted">
            {/* The full stop stays with the address (a long address must not leave it alone on the next line). */}
            {email ? (
              <>We sent a code to <span dir="auto" className="font-semibold text-navy [overflow-wrap:anywhere]">{email.slice(0, -1)}<span className="whitespace-nowrap">{email.slice(-1)}<span className="font-normal text-muted">.</span></span></span> Type it here.</>
            ) : (
              <>If you asked for a sign-in email, we sent it. To type the code, ask for a new email from this page.</>
            )}
          </p>
          {email ? (
            <SafeForm action={verifyLoginCode} className="space-y-3">
              <input type="hidden" name="email" value={email} />
              <input type="hidden" name="s" value={typeof params.s === "string" ? params.s : ""} />
              <input type="hidden" name="next" value={next} />
              <label className="block text-sm font-medium" htmlFor="code">Code from the email</label>
              <input
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                className="w-full rounded-control border-2 border-border bg-surface px-4 py-3 text-center font-display text-2xl tracking-[0.3em] text-navy outline-none focus:border-brand focus:ring-4 focus:ring-brand-soft"
              />
              {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
              <PendingButton pendingLabel="Signing in…" className="pressable w-full rounded-control bg-coral px-4 py-3.5 text-[17px] font-bold text-navy disabled:opacity-60">Sign in</PendingButton>
            </SafeForm>
          ) : null}
          <p className="text-xs text-muted">
            Nothing arrived? Check spam, or <Link href={`/login?next=${encodeURIComponent(next)}`} className="-my-3.5 inline-block py-3.5 text-brand underline">ask for a new email</Link>.
          </p>
        </div>
      ) : (
        // The site's own message for an empty or mistyped email, not the browser's popup (22/11/2026): the server
        // checks it and sends the person back here with what they typed still in the box.
        <SafeForm action={sendLoginLink} noValidate className="mt-4 space-y-3">
          <p className="text-[15px] text-muted">
            {/* A charity (the footer's "Charity sign in" and every dashboard link carry next=/charity-admin, 04/12/2026) reads
                about its dashboard, never about giving. */}
            {leadsToCharitySide(next) ? <>Sign in to your charity dashboard. </> : null}
            No password needed. We&apos;ll email you a sign-in code.{leadsToCharitySide(next) ? null : <> You don&apos;t need an account to give.</>}
          </p>
          <input type="hidden" name="next" value={next} />
          <label className="block text-sm font-medium" htmlFor="email">Email</label>
          {/* The message about what was typed goes once the address is changed (review 04/12/2026). */}
          <SignInEmailField
            id="email"
            defaultValue={email}
            error={error ?? null}
            invalid={params.error === "email" || params.error === "email-empty"}
            className="w-full rounded-control border-2 border-border bg-surface px-4 py-3 text-[17px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-soft aria-invalid:border-danger"
          />
          {botKey ? <BotCheck siteKey={botKey} action="sign-in" kind="sign-in" button="Email me a sign-in code" guardForm /> : null}
          <PendingButton pendingLabel="Sending…" className="pressable w-full rounded-control bg-coral px-4 py-3.5 text-[17px] font-bold text-navy disabled:opacity-60">
            Email me a sign-in code
          </PendingButton>
          <p className="text-xs text-muted">
            The first time you sign in you&apos;ll be asked to agree to <TermsAndPrivacyLinks />.
          </p>
        </SafeForm>
      )}
    </div>
    </div>
    </div>
  );
}
