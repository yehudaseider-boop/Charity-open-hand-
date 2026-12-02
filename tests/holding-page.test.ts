/**
 * The holding page fails closed (review 02/12/2026). On the hosted production site every address shows the holding
 * (coming-soon) page until SITE_LAUNCHED=yes, except the test site's own address (SITE_URL, a test. or vercel.app
 * address), which keeps the full site with no new setting. COMING_SOON_HOSTS still works, before and after launch.
 * The whole deployment is covered (pages, /api, form posts, /app-preview), except what must stay reachable: the health
 * check, the payment provider's messages and the daily jobs.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import * as staticInfo from "next/dist/build/analysis/get-page-static-info";
import { comingSoonAction, holdingChromeRoute, isHoldingHost, staysOnComingSoonHost, type HoldingSettings } from "@/lib/coming-soon";

vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: async () => ({ data: null, error: null }) } }) }));
const { proxy, config } = await import("@/proxy");

const today: HoldingSettings = { hosts: "givezy.co.za", siteUrl: "https://test.givezy.co.za", launched: undefined };
const vercel = "charity-open-hand.vercel.app";

describe("which addresses show the holding page", () => {
  it("before launch: every address but the test site's own, with no new setting", () => {
    expect(isHoldingHost("givezy.co.za", today)).toBe(true);
    expect(isHoldingHost("www.givezy.co.za", today)).toBe(true);
    expect(isHoldingHost(vercel, today)).toBe(true);
    expect(isHoldingHost("charity-open-hand-git-main-givezy.vercel.app", today)).toBe(true);
    expect(isHoldingHost("test.givezy.co.za", today)).toBe(false);
    expect(isHoldingHost("TEST.givezy.co.za.", today)).toBe(false);
  });

  it("keeps givezy.co.za on the holding page even if COMING_SOON_HOSTS is lost", () => {
    expect(isHoldingHost("givezy.co.za", { ...today, hosts: undefined })).toBe(true);
    expect(isHoldingHost("givezy.co.za", { ...today, hosts: "" })).toBe(true);
    expect(isHoldingHost("test.givezy.co.za", { ...today, hosts: undefined })).toBe(false);
  });

  it("never shows the full site on a public address before launch, even if SITE_URL already points at it", () => {
    const early = { hosts: undefined, siteUrl: "https://givezy.co.za", launched: undefined };
    expect(isHoldingHost("givezy.co.za", early)).toBe(true);
    expect(isHoldingHost("test.givezy.co.za", early)).toBe(true);
  });

  it("holds everything when SITE_URL is missing or odd", () => {
    for (const siteUrl of [undefined, "", "not an address", "http://test.givezy.co.za"]) {
      expect(isHoldingHost("test.givezy.co.za", { ...today, siteUrl }), String(siteUrl)).toBe(true);
    }
  });

  it("a test site listed in COMING_SOON_HOSTS holds too", () => {
    expect(isHoldingHost("test.givezy.co.za", { ...today, hosts: "givezy.co.za, test.givezy.co.za" })).toBe(true);
  });

  it("after launch (SITE_LAUNCHED=yes) only COMING_SOON_HOSTS hold, as before", () => {
    const live = { hosts: undefined, siteUrl: "https://givezy.co.za", launched: "yes" };
    expect(isHoldingHost("givezy.co.za", live)).toBe(false);
    expect(isHoldingHost(vercel, live)).toBe(false);
    expect(isHoldingHost("givezy.co.za", { ...live, hosts: "givezy.co.za" })).toBe(true);
    // Only exactly "yes" launches: anything else stays closed.
    for (const launched of ["true", "1", "YES ", "no", ""]) expect(isHoldingHost("givezy.co.za", { ...live, launched }), launched).toBe(true);
  });
});

describe("what a holding address answers", () => {
  const act = (url: string, method = "GET", serverAction = false) => comingSoonAction(new URL(url), method, today, true, { signUp: false, policies: true, launchList: false }, serverAction);

  it("covers the vercel.app address like givezy.co.za: pages, the API and form posts", () => {
    expect(act(`https://${vercel}/`)).toBe("serve");
    expect(act(`https://${vercel}/charities`)).toBe("redirect-home");
    expect(act(`https://${vercel}/api/app/quote`)).toBe("not-found");
    expect(act(`https://${vercel}/api/app/checkout`, "POST")).toBe("not-found");
    expect(act(`https://${vercel}/api/viewer`)).toBe("not-found");
    expect(act(`https://${vercel}/c/some-charity/donate`, "POST", true)).toBe("not-found");
    expect(act(`https://${vercel}/`, "POST", true)).toBe("not-found");
  });

  it("lets through the health check, the payment provider's messages and the daily jobs, on every holding address", () => {
    for (const host of [vercel, "givezy.co.za"]) {
      expect(act(`https://${host}/api/health`)).toBe("pass-through");
      expect(act(`https://${host}/api/health`, "HEAD")).toBe("pass-through");
      expect(act(`https://${host}/api/webhooks/paystack`, "POST")).toBe("pass-through");
      expect(act(`https://${host}/api/webhooks/stitch`, "POST")).toBe("pass-through");
      for (const job of ["daily", "monthly-giving", "payouts"]) {
        expect(act(`https://${host}/api/jobs/${job}`)).toBe("pass-through");
        expect(act(`https://${host}/api/jobs/${job}`, "POST")).toBe("pass-through");
      }
      // Nothing that only looks like them.
      expect(act(`https://${host}/api/health`, "POST")).toBe("not-found");
      expect(act(`https://${host}/api/healthz`)).toBe("not-found");
      expect(act(`https://${host}/api/webhooksx/paystack`, "POST")).toBe("not-found");
      expect(act(`https://${host}/api/jobsx`)).toBe("not-found");
    }
  });

  it("leaves the test site alone", () => {
    for (const p of ["/", "/charities", "/api/app/quote"]) expect(act(`https://test.givezy.co.za${p}`), p).toBe("pass-through");
    expect(act("https://test.givezy.co.za/c/x/donate", "POST", true)).toBe("pass-through");
  });

  it("keeps the open pages on the holding address instead of moving them to SITE_URL", () => {
    expect(staysOnComingSoonHost(new URL(`https://${vercel}/privacy`), today, true)).toBe(true);
    expect(staysOnComingSoonHost(new URL("https://test.givezy.co.za/privacy"), today, true)).toBe(false);
    expect(staysOnComingSoonHost(new URL(`https://${vercel}/privacy`), today, false)).toBe(false);
  });
});

describe("the policies' header on a holding address", () => {
  it("shows the policies and the deletion page in the holding page's frame", () => {
    expect(holdingChromeRoute("/privacy", "GET")).toBe("/holding/privacy");
    expect(holdingChromeRoute("/terms", "HEAD")).toBe("/holding/terms");
    expect(holdingChromeRoute("/delete-account", "GET")).toBe("/holding/delete-account");
    expect(holdingChromeRoute("/privacy/x", "GET")).toBeNull();
    expect(holdingChromeRoute("/privacy", "POST")).toBeNull();
    expect(holdingChromeRoute("/charities", "GET")).toBeNull();
  });
});

describe("the proxy on the hosted production site", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SITE_URL", "https://test.givezy.co.za");
    vi.stubEnv("COMING_SOON_HOSTS", "givezy.co.za");
    vi.stubEnv("SITE_LAUNCHED", "");
    vi.stubEnv("CHARITY_SIGNUP", "");
    vi.stubEnv("LAUNCH_LIST", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk");
  });
  afterEach(() => vi.unstubAllEnvs());

  const rewrite = (r: Response) => {
    const to = r.headers.get("x-middleware-rewrite");
    return to ? new URL(to).pathname : null;
  };

  it("keeps the test site the full site, exactly as today", async () => {
    const r = await proxy(new NextRequest("https://test.givezy.co.za/charities?q=food"));
    expect(r.headers.get("location")).toBeNull();
    expect(r.status).toBe(200);
    expect(rewrite(r)).toBeNull();
    expect(rewrite(await proxy(new NextRequest("https://test.givezy.co.za/privacy")))).toBeNull();
  });

  it("puts the vercel.app address on the holding page, with no setting", async () => {
    expect(rewrite(await proxy(new NextRequest(`https://${vercel}/`)))).toBe("/coming-soon");
    const page = await proxy(new NextRequest(`https://${vercel}/charities`));
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toBe(`https://${vercel}/`);
    expect((await proxy(new NextRequest(`https://${vercel}/api/app/ready`))).status).toBe(404);
    expect((await proxy(new NextRequest(`https://${vercel}/c/x/donate`, { method: "POST", headers: { "next-action": "abc" } }))).status).toBe(404);
    expect((await proxy(new NextRequest(`https://${vercel}/api/health`))).status).toBe(200);
  });

  it("holds givezy.co.za even when COMING_SOON_HOSTS is gone", async () => {
    vi.stubEnv("COMING_SOON_HOSTS", "");
    expect(rewrite(await proxy(new NextRequest("https://givezy.co.za/")))).toBe("/coming-soon");
    expect((await proxy(new NextRequest("https://givezy.co.za/charities"))).headers.get("location")).toBe("https://givezy.co.za/");
  });

  it("opens the full site everywhere only once SITE_LAUNCHED=yes", async () => {
    vi.stubEnv("SITE_LAUNCHED", "yes");
    vi.stubEnv("COMING_SOON_HOSTS", "");
    vi.stubEnv("SITE_URL", "https://givezy.co.za");
    const r = await proxy(new NextRequest("https://givezy.co.za/charities"));
    expect(r.status).toBe(200);
    // The plain list goes to its cached twin, as on the test site; never the holding page.
    expect(rewrite(r)).toBe("/browse-charities");
    expect(rewrite(await proxy(new NextRequest("https://givezy.co.za/")))).toBeNull();
  });

  it("puts the app preview behind the holding page", async () => {
    for (const p of ["/app-preview", "/app-preview/", "/app-preview/index.html", "/app-preview/app/", "/app-preview/app/give/hillside"]) {
      const r = await proxy(new NextRequest(`https://givezy.co.za${p}`));
      expect(r.status, p).toBe(307);
      expect(r.headers.get("location"), p).toBe("https://givezy.co.za/");
    }
    // Still there on the test site.
    const t = await proxy(new NextRequest("https://test.givezy.co.za/app-preview/"));
    expect(t.status).toBe(200);
  });

  it("runs for the app preview's addresses at all (the matcher no longer skips them)", () => {
    // Next's own matcher compiler (exported at run time, not in its type declarations).
    const { getMiddlewareMatchers } = staticInfo as unknown as { getMiddlewareMatchers: (m: unknown, c: object) => { regexp: string }[] };
    const matchers = getMiddlewareMatchers(config.matcher, {});
    const runs = (p: string) => matchers.some((m) => new RegExp(m.regexp).test(p));
    for (const p of ["/app-preview", "/app-preview/", "/app-preview/index.html", "/app-preview/app/", "/app-preview/app/_expo/static/js/web/a.js"]) {
      expect(runs(p), p).toBe(true);
    }
    expect(runs("/_next/static/chunks/a.js")).toBe(false);
  });

  it("gives the policies and the deletion page the holding page's header on a holding address, not on the test site", async () => {
    for (const p of ["/privacy", "/terms", "/delete-account"]) {
      expect(rewrite(await proxy(new NextRequest(`https://givezy.co.za${p}`))), p).toBe(`/holding${p}`);
      expect(rewrite(await proxy(new NextRequest(`https://${vercel}${p}`))), p).toBe(`/holding${p}`);
      expect(rewrite(await proxy(new NextRequest(`https://test.givezy.co.za${p}`))), p).toBeNull();
    }
    // The frame's own addresses are not a way in on a holding address.
    expect((await proxy(new NextRequest("https://givezy.co.za/holding/privacy"))).headers.get("location")).toBe("https://givezy.co.za/");
  });
});

describe("the holding page's frame for the policies (source)", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

  it.each([
    ["privacy", "@/app/privacy/page"],
    ["terms", "@/app/terms/page"],
    ["delete-account", "@/app/delete-account/page"],
  ])("/holding/%s shows the same page with the holding mark", (page, from) => {
    const src = read(`src/app/holding/${page}/page.tsx`);
    expect(src).toContain(`from "${from}"`);
    expect(src).toContain('<ChromeMark kind="holding" />');
  });

  it("hides the full header and footer and shows the holding ones on screen", () => {
    const css = read("src/app/globals.css");
    expect(css).toMatch(/body:has\(\[data-chrome="holding"\]\) \.chrome-full/);
    expect(css).toMatch(/body:has\(\[data-chrome="holding"\]\) \.chrome-holding/);
    expect(css).toMatch(/\.chrome-holding[,\s{]/);
  });

  it("links only to the front page, the policies and a person, never to pages a holding address keeps closed", () => {
    const blocks = [read("src/components/site-header.tsx"), read("src/components/page-footer.tsx")].map((s) => {
      const m = /<(?:header|footer) className="chrome-holding[\s\S]*?<\/(?:header|footer)>/.exec(s);
      expect(m).not.toBeNull();
      return m![0];
    });
    for (const block of blocks) {
      const hrefs = [...block.matchAll(/href=(?:"([^"]*)"|\{([^}]*)\})/g)].map((h) => h[1] ?? h[2]);
      expect(hrefs.length).toBeGreaterThan(0);
      for (const h of hrefs) expect(["/", "/privacy", "/terms", "whatsApp", "`mailto:${email"], h).toContain(h);
    }
  });
});
