import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_AHEAD, buildCsp, cspPolicyFor, enforcePublicNonce, newNonce, NONCE_AREAS } from "@/lib/csp";
import { proxy } from "@/proxy";
import { authCookieOptions, cookiesAreSecure, isAuthCookie, markerFix, markerForWrite } from "@/lib/supabase/auth-cookies";
import { SIGNED_IN_MARKER, signedInMarker } from "@/lib/header-viewer";

const input = { dev: false, supabaseOrigin: "https://x.supabase.co", formActionOrigins: ["https://checkout.paystack.com"], videoFrameOrigins: ["https://www.youtube-nocookie.com", "https://player.vimeo.com"] };

describe("which pages get the nonce policy (23/11/2026)", () => {
  it("every sign-in, account, dashboard, give and receipt page does", () => {
    for (const p of ["/account", "/account/data/export", "/admin", "/admin/charities/abc", "/charity-admin/x/donations", "/login", "/login/app", "/mfa", "/auth/callback", "/agree", "/donate/return", "/c/northcliff/donate", "/c/northcliff/donate/", "/receipts/abc", "/documents/abc", "/monthly/new-card", "/apply", "/charities/request", "/thanks/stop", "/test-gateway"]) {
      expect(cspPolicyFor(p), p).toBe("nonce");
    }
  });

  it("pages built ahead of time, and files that are not pages, keep the static policy", () => {
    for (const p of [...BUILT_AHEAD, "/faq/", "/FAQ", "/sitemap.xml", "/robots.txt", "/llms.txt", "/icon.png", "/charities/opengraph-image", "/c/northcliff/opengraph-image", "/api/health", "/api/app/ready"]) {
      expect(cspPolicyFor(p), p).toBe("static");
    }
  });

  it("every other page is rendered per request, so it is on trial: the nonce policy, reported (06/12/2026)", () => {
    for (const p of ["/c/northcliff", "/c/northcliff/", "/charities", "/demo/dashboard", "/demo/dashboard/donations", "/preview/charity/northcliff", "/accounting", "/administration", "/c/donate", "/c/a/b/donate", "/no-such-page", "/faq/more"]) {
      expect(cspPolicyFor(p), p).toBe("trial");
    }
  });

  it("the trial becomes enforced only with CSP_PUBLIC_PAGES=enforce, exactly", () => {
    expect(enforcePublicNonce("enforce")).toBe(true);
    for (const v of [undefined, "", "yes", "Enforce", "report"]) expect(enforcePublicNonce(v), String(v)).toBe(false);
  });

  it("a strange spelling is never looser", () => {
    expect(cspPolicyFor("/Account")).toBe("nonce");
    expect(cspPolicyFor("/C/x/DONATE")).toBe("nonce");
  });

  it("the list has no duplicates and each area is a path", () => {
    expect(new Set(NONCE_AREAS).size).toBe(NONCE_AREAS.length);
    for (const a of NONCE_AREAS) expect(a).toMatch(/^\/[a-z-]+(\/[a-z-]+)*$/);
  });

  it("every page in a nonce area is rendered per request (the nonce can't reach a page built ahead of time)", () => {
    // The one page in these areas that read nothing from the request says so explicitly.
    expect(readFileSync("src/app/login/app/page.tsx", "utf8")).toMatch(/await connection\(\)/);
  });
});

describe("the policies", () => {
  const nonce = newNonce();
  const strict = buildCsp({ ...input, nonce });
  const loose = buildCsp(input);
  const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

  it("the nonce policy lets scripts run with the nonce only, and allows no inline scripts", () => {
    const scripts = directive(strict, "script-src");
    expect(scripts).toContain(`'nonce-${nonce}'`);
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
  });

  it("the static policy is the one the site had before, plus Cloudflare's bot check", () => {
    expect(directive(loose, "script-src")).toBe("script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com");
  });

  it("both policies allow Cloudflare's bot check: its script and its frame, and nothing wider (23/11/2026)", () => {
    for (const csp of [strict, loose]) {
      expect(directive(csp, "script-src").split(" ")).toContain("https://challenges.cloudflare.com");
      expect(directive(csp, "frame-src")).toBe("frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://challenges.cloudflare.com");
      // Its guide asks for no connect-src of its own.
      expect(directive(csp, "connect-src")).toBe("connect-src 'self'");
      // Exactly that one address, in exactly those two places: no wildcard, nothing else of Cloudflare's.
      expect(csp.match(/cloudflare/g)).toEqual(["cloudflare", "cloudflare"]);
      expect(csp).not.toContain("*");
    }
    // The nonce policy still runs only nonce'd scripts (and those they add): the host is for browsers without 'strict-dynamic'.
    expect(directive(strict, "script-src")).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com`);
  });

  it("every other directive is the same in both", () => {
    const rest = (csp: string) => csp.split("; ").filter((d) => !d.startsWith("script-src ")).join("; ");
    expect(rest(strict)).toBe(rest(loose));
    expect(strict).toContain("frame-ancestors 'none'");
    expect(strict).toContain("form-action 'self' https://checkout.paystack.com");
    expect(strict).toContain("frame-src https://www.youtube-nocookie.com https://player.vimeo.com");
    expect(strict).toContain("img-src 'self' blob: data: https://x.supabase.co");
    expect(strict).toContain("object-src 'none'");
    expect(strict).toContain("upgrade-insecure-requests");
  });

  it("only development allows eval, and each request gets its own nonce", () => {
    expect(directive(buildCsp({ ...input, nonce, dev: true }), "script-src")).toContain("'unsafe-eval'");
    expect(newNonce()).not.toBe(newNonce());
    expect(atob(nonce).length).toBeGreaterThanOrEqual(36);
  });

  it("the proxy builds the nonce policy and next.config the static one from the same module", () => {
    expect(readFileSync("src/proxy.ts", "utf8")).toMatch(/cspPolicyFor\(plainList \? "\/browse-charities" : request\.nextUrl\.pathname\)/);
    expect(readFileSync("next.config.ts", "utf8")).toMatch(/buildCsp\(/);
  });
});

describe("the report-only policy for pages on trial (06/12/2026)", () => {
  const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
  const nonce = newNonce();
  const report = buildCsp({ ...input, nonce, reportOnly: true });

  it("is the nonce policy without upgrade-insecure-requests, which browsers ignore in a report-only policy", () => {
    expect(directive(report, "script-src")).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com`);
    expect(report).not.toContain("upgrade-insecure-requests");
    expect(report).not.toContain("'unsafe-inline' https://challenges");
    expect(report.replace("; upgrade-insecure-requests", "")).toBe(buildCsp({ ...input, nonce }).replace("; upgrade-insecure-requests", ""));
  });
});

describe("the proxy's policy headers, per page (06/12/2026)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const scriptSrc = (csp: string | null) => (csp ?? "").split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src ")) ?? "";
  async function headersFor(path: string) {
    const res = await proxy(new NextRequest(`http://localhost:3000${path}`));
    return { enforced: res.headers.get("content-security-policy"), report: res.headers.get("content-security-policy-report-only") };
  }

  it.each(["/login", "/account", "/admin", "/charity-admin/abc", "/c/northcliff/donate", "/donate/return"])("%s: an enforced nonce policy, no inline scripts, nothing merely reported", async (path) => {
    const h = await headersFor(path);
    expect(scriptSrc(h.enforced)).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic' /);
    expect(scriptSrc(h.enforced)).not.toContain("'unsafe-inline'");
    expect(scriptSrc(h.enforced)).not.toContain("'unsafe-eval'");
    expect(h.report).toBeNull();
  });

  it.each(["/c/northcliff", "/charities?q=meals", "/demo/dashboard"])("%s: the nonce policy reported, no inline scripts in it", async (path) => {
    const h = await headersFor(path);
    // The enforced (static) policy comes from next.config.ts, after the proxy.
    expect(h.enforced).toBeNull();
    expect(scriptSrc(h.report)).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic' /);
    expect(scriptSrc(h.report)).not.toContain("'unsafe-inline'");
    expect(scriptSrc(h.report)).not.toContain("'unsafe-eval'");
  });

  it("with CSP_PUBLIC_PAGES=enforce those pages get it enforced instead", async () => {
    vi.stubEnv("CSP_PUBLIC_PAGES", "enforce");
    const h = await headersFor("/c/northcliff");
    expect(scriptSrc(h.enforced)).toContain("'strict-dynamic'");
    expect(scriptSrc(h.enforced)).not.toContain("'unsafe-inline'");
    expect(h.enforced).toContain("upgrade-insecure-requests");
    expect(h.report).toBeNull();
  });

  it.each(["/", "/faq", "/charities", "/sitemap.xml"])("%s (built ahead of time): nothing from the proxy, so only next.config.ts's static policy", async (path) => {
    const h = await headersFor(path);
    expect(h.enforced).toBeNull();
    expect(h.report).toBeNull();
  });

  it("a policy or nonce sent by the browser is removed before Next.js looks for the nonce", async () => {
    const seen: Headers[] = [];
    const forged = "script-src 'nonce-chosen-by-the-visitor'";
    for (const path of ["/", "/c/northcliff", "/login"]) {
      const req = new NextRequest(`http://localhost:3000${path}`, {
        headers: { "Content-Security-Policy": forged, "Content-Security-Policy-Report-Only": forged, "x-nonce": "chosen-by-the-visitor" },
      });
      const res = await proxy(req);
      seen.push(req.headers);
      for (const h of ["content-security-policy", "content-security-policy-report-only"]) {
        expect(res.headers.get(h) ?? "", `${path} ${h}`).not.toContain("chosen-by-the-visitor");
      }
    }
    // Built ahead (/): nothing of the visitor's left. The others: only the proxy's own.
    expect(seen[0].get("content-security-policy")).toBeNull();
    expect(seen[0].get("content-security-policy-report-only")).toBeNull();
    expect(seen[0].get("x-nonce")).toBeNull();
    expect(seen[1].get("content-security-policy")).toBeNull();
    expect(seen[1].get("content-security-policy-report-only")).toContain("'strict-dynamic'");
    expect(seen[2].get("content-security-policy")).toContain("'strict-dynamic'");
    for (const h of seen) expect(h.get("x-nonce") ?? "").not.toContain("chosen");
  });

  it("on a holding address, Coming soon is shown before the policy code: the static policy only", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("COMING_SOON_HOSTS", "givezy.co.za");
    vi.stubEnv("SITE_URL", "https://test.givezy.co.za");
    const res = await proxy(new NextRequest("https://givezy.co.za/"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/coming-soon");
    expect(res.headers.get("content-security-policy")).toBeNull();
    expect(res.headers.get("content-security-policy-report-only")).toBeNull();
  });

  it("Coming soon, built ahead since 08/12/2026, is kept out of search results everywhere but its own address", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("COMING_SOON_HOSTS", "givezy.co.za");
    vi.stubEnv("SITE_URL", "https://test.givezy.co.za");
    // Its own address: listable, no header (the page itself says index, nofollow).
    expect((await proxy(new NextRequest("https://givezy.co.za/"))).headers.get("x-robots-tag")).toBeNull();
    // Another holding address on the same build (fails closed): shown, but hidden from search engines.
    const other = await proxy(new NextRequest("https://charity-open-hand.vercel.app/"));
    expect(other.headers.get("x-middleware-rewrite")).toContain("/coming-soon");
    expect(other.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    // The test site's own /coming-soon, signed in or not: hidden too. Other test-site pages get no such header.
    expect((await proxy(new NextRequest("https://test.givezy.co.za/coming-soon"))).headers.get("x-robots-tag")).toBe("noindex, nofollow");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    const signedIn = new NextRequest("https://test.givezy.co.za/coming-soon", { headers: { cookie: "sb-x-auth-token=abc" } });
    expect((await proxy(signedIn)).headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect((await proxy(new NextRequest("https://test.givezy.co.za/faq"))).headers.get("x-robots-tag")).toBeNull();
  });

  it("each request gets its own nonce", async () => {
    const [a, b] = [await headersFor("/c/northcliff"), await headersFor("/c/northcliff")];
    expect(scriptSrc(a.report)).not.toBe(scriptSrc(b.report));
  });
});

describe("sign-in cookies are httpOnly (23/11/2026)", () => {
  it("carry httpOnly and SameSite=Lax always, and Secure on the live site only", () => {
    expect(authCookieOptions(true)).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    expect(authCookieOptions(false).secure).toBe(false);
    expect(authCookieOptions(false).httpOnly).toBe(true);
    expect(cookiesAreSecure({ NODE_ENV: "production", SITE_URL: "https://givezy.co.za" })).toBe(true);
    expect(cookiesAreSecure({ NODE_ENV: "production", SITE_URL: "http://127.0.0.1:3000" })).toBe(false);
    expect(cookiesAreSecure({ NODE_ENV: "development", SITE_URL: "https://x" })).toBe(false);
  });

  it("the server client and the proxy both pass them to Supabase, and no browser client exists", () => {
    expect(readFileSync("src/lib/supabase/server.ts", "utf8")).toMatch(/cookieOptions: authCookieOptions\(\)/);
    expect(readFileSync("src/proxy.ts", "utf8")).toMatch(/cookieOptions: authCookieOptions\(\)/);
    for (const f of ["src/lib/supabase/server.ts", "src/proxy.ts", "src/lib/supabase/admin.ts", "src/lib/supabase/public.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/createBrowserClient/);
    }
  });

  it("the header reads only the marker, never a sign-in cookie", () => {
    const nav = readFileSync("src/components/header-nav.tsx", "utf8");
    expect(nav).toMatch(/signedInMarker\(document\.cookie\)/);
    expect(nav).not.toMatch(/sb-|auth-token/);
  });

  it("knows Supabase's sign-in cookie, split or whole, and not the code-verifier", () => {
    expect(isAuthCookie("sb-abc-auth-token")).toBe(true);
    expect(isAuthCookie("sb-abc-auth-token.1")).toBe(true);
    expect(isAuthCookie("sb-abc-auth-token-code-verifier")).toBe(false);
  });

  it("the marker is set with a sign-in, removed with its clearing, and left alone otherwise", () => {
    const saved = markerForWrite([{ name: "sb-abc-auth-token", value: "base64-x" }], true)!;
    expect(saved.name).toBe(SIGNED_IN_MARKER);
    expect(saved.value).toMatch(/^[0-9a-f]{12}$/);
    expect(saved.value).not.toContain("base64");
    expect(saved.options).toMatchObject({ httpOnly: false, sameSite: "lax", secure: true, path: "/" });
    expect(saved.options.maxAge).toBeGreaterThan(0);
    expect(markerForWrite([{ name: "sb-abc-auth-token", value: "base64-y" }], true)!.value).not.toBe(saved.value);
    const cleared = markerForWrite([{ name: "sb-abc-auth-token.0", value: "" }, { name: "sb-abc-auth-token.1", value: "" }])!;
    expect(cleared.value).toBe("");
    expect(cleared.options.maxAge).toBe(0);
    expect(markerForWrite([{ name: "sb-abc-auth-token-code-verifier", value: "v" }])).toBeNull();
    expect(markerForWrite([])).toBeNull();
  });

  it("someone signed in before gets a marker, a marker with no sign-in goes, and a matching pair is left alone", () => {
    expect(markerFix([{ name: "sb-abc-auth-token", value: "x" }])?.value).toMatch(/^[0-9a-f]{12}$/);
    expect(markerFix([{ name: SIGNED_IN_MARKER, value: "abc" }])?.options.maxAge).toBe(0);
    expect(markerFix([{ name: "sb-abc-auth-token", value: "x" }, { name: SIGNED_IN_MARKER, value: "abc" }])).toBeNull();
    expect(markerFix([{ name: "sb-abc-auth-token", value: "" }, { name: SIGNED_IN_MARKER, value: "abc" }])?.options.maxAge).toBe(0);
    expect(markerFix([])).toBeNull();
  });

  it("the header reads the marker from document.cookie", () => {
    expect(signedInMarker("a=1; gz-in=abc123; b=2")).toBe("abc123");
    expect(signedInMarker("gz-in=")).toBeNull();
    expect(signedInMarker("a=1; sb-abc-auth-token=secret")).toBeNull();
    expect(signedInMarker("xgz-in=abc")).toBeNull();
  });
});
