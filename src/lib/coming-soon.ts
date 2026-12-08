/**
 * "Coming soon" mode for the public address (Yehuda, 11/11/2026): until launch, givezy.co.za shows one landing page
 * and nothing else, while test.givezy.co.za and the hosting company's own address stay the full site.
 *
 * It is a switch in the environment, not in the code: COMING_SOON_HOSTS lists the addresses (comma-separated, for
 * example "givezy.co.za"). Since 02/12/2026 the hosted production site also fails closed: until SITE_LAUNCHED=yes, every
 * address but the test site's own shows the holding page (isHoldingHost below). Pure and dependency-free so the proxy
 * and the tests share one rule. See docs/decisions.md and docs/go-live-checklist.md ("Launch day").
 */

/**
 * Fails closed (review 02/12/2026). On the hosted production site every address shows the holding page until launch,
 * whatever COMING_SOON_HOSTS says, except the test site's own address: SITE_URL, when it is a test address
 * (test.<domain>, a vercel.app address). So test.givezy.co.za keeps the full site with no new setting, while
 * givezy.co.za, www and every vercel.app address of the project hold even if COMING_SOON_HOSTS is lost or SITE_URL is
 * moved early. SITE_LAUNCHED=yes (exactly "yes") opens the site; from then on only COMING_SOON_HOSTS hold, as before.
 */
export type HoldingSettings = { hosts: string | undefined; siteUrl: string | undefined; launched: string | undefined };

/** The settings as the proxy reads them. */
export function holdingSettings(env: Record<string, string | undefined>): HoldingSettings {
  return { hosts: env.COMING_SOON_HOSTS, siteUrl: env.SITE_URL, launched: env.SITE_LAUNCHED };
}

/** Whether SITE_LAUNCHED opens the site: exactly "yes", so a typo or "true" keeps the holding page. */
export function siteLaunched(value: string | undefined): boolean {
  return value === "yes";
}

/** A test address: test.<domain>, a vercel.app address, or this computer. Never the public address. */
export function isTestAddress(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host.startsWith("test.") || host.endsWith(".vercel.app") || host === "localhost" || host === "127.0.0.1";
}

/** The host of SITE_URL when it is an https address, else null. */
function siteHost(siteUrl: string | undefined): string | null {
  try {
    const url = new URL(siteUrl ?? "");
    return url.protocol === "https:" ? url.hostname.toLowerCase().replace(/\.$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * Whether this address shows the holding page (on the hosted production site; the caller checks that). A plain string
 * is the COMING_SOON_HOSTS list alone (the rule before 02/12/2026, kept for callers that only ask about the list).
 */
export function isHoldingHost(hostname: string, setting: string | undefined | HoldingSettings): boolean {
  if (typeof setting !== "object") return isComingSoonHost(hostname, setting);
  if (isComingSoonHost(hostname, setting.hosts)) return true;
  if (siteLaunched(setting.launched)) return false;
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const own = siteHost(setting.siteUrl);
  return !(own && host === own && isTestAddress(own));
}

/** What the proxy does with a request. */
export type ComingSoonAction =
  /** Not a coming-soon address (or the switch is off): the site works as normal. */
  | "pass-through"
  /** The front page of a coming-soon address: show the coming-soon page, address unchanged. */
  | "serve"
  /** Any other page on a coming-soon address: back to the front page (temporary redirect). */
  | "redirect-home"
  /** The app's and the payment provider's calls, and anything that isn't a page visit: a plain 404, never a redirect. */
  | "not-found";

/** The route that holds the coming-soon page. */
export const COMING_SOON_ROUTE = "/coming-soon";

/** Files a coming-soon address still serves: the logo and pictures, the share picture, icons, robots.txt. */
/**
 * Picture files at the top of the site (icon.png, apple-icon.png, logo.png). Only there: a deeper address ending in .png
 * is a page, not a file (19/11/2026: /demo/dashboard/x.png rendered the demo dashboard past these rules).
 */
const STATIC_FILE = /^\/[^/]+\.(?:svg|png|jpe?g|gif|webp|ico)$/i;

/** The addresses in the setting as bare lower-case host names ("https://Givezy.co.za:443/x" becomes "givezy.co.za"). */
export function comingSoonHosts(setting: string | undefined): string[] {
  return (setting ?? "")
    .split(",")
    .map((h) =>
      h
        .trim()
        .toLowerCase()
        .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
        .replace(/[/?#].*$/, "")
        .replace(/:\d+$/, "")
        .replace(/\.$/, ""),
    )
    .filter(Boolean);
}

/** Whether this host is a coming-soon address. "www." of a listed address counts, so it can never show the full site. */
export function isComingSoonHost(hostname: string, setting: string | undefined): boolean {
  const list = comingSoonHosts(setting);
  if (list.length === 0) return false;
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return list.some((h) => host === h || host === `www.${h}`);
}

/**
 * The charity sign-up path stays open on a coming-soon address (Yehuda, 17/11/2026): a charity can apply, sign in with
 * the emailed code, finish its application, read the policies and try the demo dashboard (made-up data). Everything else (donating, the charity list, the
 * app's and payment provider's calls) stays closed. These pages post to themselves (server actions), so they take
 * any method. "/proofs" (review 04/12/2026): the proof documents for gifts recorded by hand, linked from the dashboard
 * like "/documents"; each opening checks the signed-in person may see it (src/app/proofs/[id]/route.ts).
 */
const CHARITY_SIGN_UP_PATHS = ["/apply", "/login", "/auth", "/charity-admin", "/mfa", "/agree", "/documents", "/proofs", "/demo"];
/**
 * How to delete your account and data (25/11/2026): always open, on every address, to read signed out. Google Play wants
 * a public page like this in the store listing, and the page is information only (it asks for nothing). GET and HEAD only.
 */
const DELETE_INFO_PATH = "/delete-account";
/** The policies and the launch list's unsubscribe link: open while charities can apply or givers can join the list. */
const POLICY_PATHS = ["/privacy", "/terms", "/launch-list/stop"];

/**
 * What a holding address still answers in /api (02/12/2026): the health check (GET and HEAD), the payment provider's
 * messages and the scheduled jobs (any method). Each checks its own caller (the provider's signature, CRON_SECRET), and
 * Vercel's scheduler may call the project's vercel.app address, so refusing them would silently stop the daily job.
 */
const OPEN_API_PATHS = ["/api/webhooks", "/api/jobs"];
const HEALTH_PATH = "/api/health";

/** The policies and the deletion page are shown in the holding page's own frame on a holding address (src/app/holding). */
export const HOLDING_CHROME_ROOT = "/holding";
const HOLDING_CHROME_PAGES = ["/privacy", "/terms", "/delete-account"];

/** Where the proxy sends an open page on a holding address so it gets the holding page's header, or null. */
export function holdingChromeRoute(pathname: string, method: string): string | null {
  if (method !== "GET" && method !== "HEAD") return null;
  return HOLDING_CHROME_PAGES.includes(pathname) ? `${HOLDING_CHROME_ROOT}${pathname}` : null;
}

const under = (list: string[], pathname: string) => list.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * What a coming-soon address opens besides its page (19/11/2026). Both off by default: then the address shows its one
 * page and nothing else, so nobody ever lands on the full site from it. `signUp` follows CHARITY_SIGNUP=yes,
 * `policies`: the live proxy passes true always since 01/12/2026 (the page links to them); closed here by default.
 */
export type ComingSoonOpen = { signUp: boolean; policies: boolean; launchList?: boolean };
const CLOSED: ComingSoonOpen = { signUp: false, policies: false, launchList: false };

/** A path a coming-soon address still serves as it is. */
function isAllowedFile(pathname: string): boolean {
  return (
    pathname === "/robots.txt" ||
    pathname.startsWith("/_next/") ||
    pathname === "/opengraph-image" ||
    pathname.startsWith("/opengraph-image-") ||
    // The pre-launch page's own share picture (src/app/coming-soon/opengraph-image.tsx).
    pathname === "/coming-soon/opengraph-image" ||
    pathname.startsWith("/coming-soon/opengraph-image-") ||
    pathname.startsWith("/brand/") ||
    pathname.startsWith("/home/") ||
    // The Givezy characters and cause objects the pre-launch For charities page shows (06/12/2026), and the email hearts.
    pathname.startsWith("/characters/") ||
    pathname.startsWith("/causes/") ||
    // The three waving petals at the top of the holding page (08/12/2026).
    pathname.startsWith("/petals/") ||
    pathname.startsWith("/email/") ||
    STATIC_FILE.test(pathname)
  );
}

/**
 * What to do with a request. `deployed` is true only on the hosted production site (like the one-address rule in
 * canonical-host.ts), so a developer's own machine and every preview behave normally.
 */
export function comingSoonAction(url: URL, method: string, setting: string | undefined | HoldingSettings, deployed: boolean, open: ComingSoonOpen = CLOSED, serverAction = false): ComingSoonAction {
  if (!deployed || !isHoldingHost(url.hostname, setting)) return "pass-through";
  const pathname = url.pathname;
  // What must keep working on any address the scheduler or the payment provider might use (see OPEN_API_PATHS).
  if (pathname === HEALTH_PATH && (method === "GET" || method === "HEAD")) return "pass-through";
  if (under(OPEN_API_PATHS, pathname)) return "pass-through";
  // Technical files first, so robots.txt and the logo work for any method a browser or crawler uses.
  if ((isAllowedFile(pathname) || pathname === DELETE_INFO_PATH) && (method === "GET" || method === "HEAD")) return "pass-through";
  // The charity sign-up path (see above), and the one call its header makes to know who is signed in.
  if (open.signUp && (under(CHARITY_SIGN_UP_PATHS, pathname) || (pathname === "/api/viewer" && (method === "GET" || method === "HEAD")))) return "pass-through";
  if ((open.signUp || open.policies) && under(POLICY_PATHS, pathname)) return "pass-through";
  // The app's and the payment provider's calls never come here (they use the other addresses): refuse them, don't redirect
  // them, because a redirect would be followed as if it were an answer.
  if (pathname === "/api" || pathname.startsWith("/api/")) return "not-found";
  // The launch list's form posts to the page it is on (a server action, sent with a Next-Action header). While the
  // list is open, that one post reaches the page; any other post to it is refused (review 19/11/2026: before, the
  // first giver to type an email got "Not found").
  if (pathname === "/" && method === "POST" && serverAction && open.launchList) return "serve";
  if (method !== "GET" && method !== "HEAD") return "not-found";
  if (pathname === "/") return "serve";
  return "redirect-home";
}

/**
 * A coming-soon address keeps its visitors: its open pages are never moved on to SITE_URL (the test site until launch),
 * so nobody is sent from givezy.co.za into the full test site (19/11/2026: Privacy there went to test.givezy.co.za).
 */
export function staysOnComingSoonHost(url: URL, setting: string | undefined | HoldingSettings, deployed: boolean): boolean {
  return deployed && isHoldingHost(url.hostname, setting);
}

/**
 * Whether search engines may list the coming-soon page on this address (Yehuda, 23/11/2026): only on the coming-soon
 * address itself (givezy.co.za), never on the test site or any other address the same deployment answers on.
 */
export function comingSoonListable(host: string, setting: string | undefined): boolean {
  return isComingSoonHost(host.replace(/:\d+$/, ""), setting);
}

/**
 * The X-Robots-Tag the proxy sends with the coming-soon page (08/12/2026): "noindex, nofollow" on every address but
 * the coming-soon one, nothing there. The page is built ahead of time and cannot tell the addresses apart, so it says
 * it may be listed (follow: false); search engines take the stricter of the page and this header.
 */
export function comingSoonRobotsHeader(host: string, setting: string | undefined): string | null {
  return comingSoonListable(host, setting) ? null : "noindex, nofollow";
}
