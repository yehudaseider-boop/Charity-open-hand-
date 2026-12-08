/**
 * The site's Content-Security-Policy (security hardening 23/11/2026; every page rendered per request added 06/12/2026).
 * Dependency-free and pure: next.config.ts (the policy for pages built ahead of time) and src/proxy.ts (the per-request
 * nonce policy) both build theirs here, so the two can differ only in how scripts are allowed.
 *
 * Two policies:
 *  - "nonce": scripts run only with this request's one-time nonce (and what those scripts load, 'strict-dynamic').
 *    No 'unsafe-inline' for scripts. Next.js puts the nonce on its own scripts by itself, but only on pages rendered
 *    per request, so each such page must be dynamic.
 *  - "static": scripts allow 'unsafe-inline', because a page built ahead of time has no request to take a nonce from.
 *
 * Which page gets which (cspPolicyFor):
 *  - "nonce": every page that handles sign-in, money or personal data (NONCE_AREAS and the give page). Enforced.
 *  - "trial": every other page rendered per request (a charity's page, a search of the charities list, the demo
 *    dashboard, a charity's preview, Coming soon opened at its own address, ...). Enforced: the static policy. Also sent: the nonce policy as
 *    Content-Security-Policy-Report-Only, so the browser reports what the nonce policy would block without blocking it.
 *    CSP_PUBLIC_PAGES=enforce (set nowhere yet) makes the nonce policy the enforced one on these pages too.
 *  - "static": the pages built ahead of time (BUILT_AHEAD) and files that are not pages. The static policy only: giving
 *    them the nonce policy would block every script on them, and making them per request costs a server render on each
 *    visit (home, the charities list, FAQ, ...): left as a decision (docs/go-live-checklist.md).
 *
 * On a holding ("coming soon") address the proxy shows the holding page, and the policies and deletion page in its
 * frame, before it reaches the policy code: there every page has the static policy only, whatever is listed here. No
 * policy header sent by the browser is ever used: the proxy removes them first. The report-only policy has no report
 * address: the trial is checked by hand, in the browser's console.
 */
// A relative path: next.config.ts reads this file too, outside the app's "@/" paths.
import { botCheckConfig } from "../config/bot-check";

export type CspPolicy = "nonce" | "trial" | "static";

/**
 * Cloudflare's bot check (Turnstile, 23/11/2026): its script and its frame, on both policies. The nonce pages load
 * the script with the nonce (and 'strict-dynamic' lets it run); the host is named too, for browsers without
 * 'strict-dynamic', and on the static policy because moving from a public page to Sign in or Give without a full
 * page load keeps the public page's policy. No connect-src is needed (Cloudflare's CSP guide, 23/11/2026).
 */
export const BOT_CHECK_ORIGIN = botCheckConfig.origin;

/** Areas whose every page, and everything under it, gets the nonce policy (a path equal to it or starting "<it>/"). */
export const NONCE_AREAS = [
  "/account",
  "/admin",
  "/charity-admin",
  "/login",
  "/mfa",
  "/auth",
  "/agree",
  "/donate",
  "/receipts",
  "/documents",
  "/proofs",
  "/monthly",
  "/thanks",
  "/news",
  "/launch-list",
  "/apply",
  "/charities/request",
  "/test-gateway",
] as const;

/** A charity's give page: /c/<slug>/donate. */
const GIVE_PAGE = /^\/c\/[^/]+\/donate(?:\/|$)/;

/**
 * The pages built ahead of time (a "static" or "revalidated" page in the build's list): they have no nonce, so they
 * keep the static policy. The plain charities list (/charities with no search) is served from /browse-charities, so the
 * proxy asks about that one. A page added here that is in fact rendered per request only loses the report; a page built
 * ahead of time missing from here would only report every script. tests/csp-built-ahead.test.ts checks the list against
 * a build: in the End-to-end checks, which build the website first, it must have one (CSP_BUILD_CHECK=yes).
 */
export const BUILT_AHEAD = [
  "/",
  "/browse-charities",
  "/coming-soon",
  "/delete-account",
  "/faq",
  "/for-charities",
  "/for-donors",
  "/holding/delete-account",
  "/holding/privacy",
  "/holding/terms",
  "/home-preview",
  "/privacy",
  "/terms",
] as const;

/** Not pages: the API, and files such as /sitemap.xml, /llms.txt and the share pictures. */
const NOT_A_PAGE = /^\/api(?:\/|$)|\/[^/]*\.[a-z0-9]+$|\/(?:opengraph-image|twitter-image|icon|apple-icon)(?:-[^/]*)?$/;

/** Which policy a page address gets. Matched without regard to capital letters, so a strange spelling is never looser. */
export function cspPolicyFor(pathname: string): CspPolicy {
  const p = pathname.toLowerCase();
  if (GIVE_PAGE.test(p)) return "nonce";
  if (NONCE_AREAS.some((area) => p === area || p.startsWith(`${area}/`))) return "nonce";
  const trimmed = p.length > 1 ? p.replace(/\/+$/, "") : p;
  if ((BUILT_AHEAD as readonly string[]).includes(trimmed) || NOT_A_PAGE.test(p)) return "static";
  return "trial";
}

/** Whether the pages on trial get the nonce policy enforced, or only reported (the default). */
export function enforcePublicNonce(setting: string | undefined): boolean {
  return setting === "enforce";
}

/** A fresh, unguessable value for one request. */
export function newNonce(): string {
  return btoa(crypto.randomUUID());
}

export type CspInput = {
  /** Present for the "nonce" policy; absent for the "static" one. */
  nonce?: string;
  dev: boolean;
  /** Charity logos and covers come from here. */
  supabaseOrigin: string;
  /** The payment provider's own page, which a form on our site may land on (see checkout-origins.ts). */
  formActionOrigins: readonly string[];
  /** The two video players a charity's profile video may use. */
  videoFrameOrigins: readonly string[];
  /** Sent as Content-Security-Policy-Report-Only, where browsers ignore upgrade-insecure-requests (and say so). */
  reportOnly?: boolean;
};

/**
 * frame-ancestors 'none' stops other sites showing our pages in a frame (clickjacking on checkout). form-action: our
 * forms only post to us, and may land on the payment provider's page. Once the page has loaded, that page is reached
 * by a script, but a tap before then is a plain form post, and the browser refuses to follow our redirect unless its
 * address is named here.
 */
export function buildCsp(i: CspInput): string {
  const scripts = i.nonce
    ? `script-src 'self' 'nonce-${i.nonce}' 'strict-dynamic' ${BOT_CHECK_ORIGIN}${i.dev ? " 'unsafe-eval'" : ""}`
    : `script-src 'self' 'unsafe-inline' ${BOT_CHECK_ORIGIN}${i.dev ? " 'unsafe-eval'" : ""}`;
  return [
    "default-src 'self'",
    scripts,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${i.supabaseOrigin ? ` ${i.supabaseOrigin}` : ""}`,
    "font-src 'self'",
    // A charity's profile video plays in a frame, only after the visitor presses play: exactly these two players, nothing wider,
    // and Cloudflare's bot check, whose tick box (when it shows one) is a frame from its own address.
    `frame-src ${[...i.videoFrameOrigins, BOT_CHECK_ORIGIN].join(" ")}`,
    `connect-src 'self'${i.dev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    ["form-action 'self'", ...i.formActionOrigins].join(" "),
    "frame-ancestors 'none'",
    ...(i.dev || i.reportOnly ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}
