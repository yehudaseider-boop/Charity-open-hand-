"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { signedInMarker } from "@/lib/header-viewer";

/**
 * The right-hand side of the charity header (Yehuda 30/11/2026, option 1: the charity side looks like its own place).
 * No donor links: how it works for charities, a person to reach, and Sign in, or Your charities and Sign out once
 * signed in. Whether someone is signed in comes from the meaningless marker cookie (lib/header-viewer.ts), so the page
 * itself can still be served the same to everyone.
 */
const subscribe = () => () => {};

export function CharityHeaderNav({ supportEmail }: { supportEmail: string | null }) {
  // Read again on every page change (the cookie can change with sign-in or sign-out).
  const path = usePathname();
  const signedIn = useSyncExternalStore(subscribe, () => Boolean(signedInMarker(document.cookie)), () => false);
  const link = "inline-flex min-h-11 items-center rounded-full px-3 font-semibold text-navy hover:text-brand";
  return (
    <nav aria-label="Charity" className="flex flex-wrap items-center justify-end gap-1 text-[15px] sm:gap-2">
      <Link href="/for-charities" prefetch={false} className={`${link} max-sm:hidden`}>How it works</Link>
      {supportEmail ? (
        <a href={`mailto:${supportEmail}`} className={`${link} max-md:hidden`}>Need a person?</a>
      ) : null}
      {signedIn ? (
        <>
          <Link href="/charity-admin" prefetch={false} className={`${link} max-[359px]:px-2`}>Your charities</Link>
          <form action="/auth/signout" method="post">
            <button type="submit" className="ml-1 inline-flex min-h-11 items-center rounded-full border-2 border-outline px-4 font-semibold text-navy hover:border-brand max-[359px]:ml-0 max-[359px]:px-3">
              Sign out
            </button>
          </form>
        </>
      ) : path === "/login" ? null : (
        <Link href={`/login?next=${encodeURIComponent("/charity-admin")}`} prefetch={false} className="ml-1 inline-flex min-h-11 items-center rounded-full bg-brand px-4 font-semibold text-brand-contrast hover:bg-navy max-[359px]:ml-0 max-[359px]:px-3">
          Sign in
        </Link>
      )}
    </nav>
  );
}
