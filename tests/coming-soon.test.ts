import { describe, expect, it } from "vitest";
import { comingSoonAction, comingSoonHosts, isComingSoonHost, staysOnComingSoonHost } from "@/lib/coming-soon";

const on = "givezy.co.za";
const act = (url: string, method = "GET", setting: string | undefined | null = on, deployed = true, open = { signUp: true, policies: true }) => comingSoonAction(new URL(url), method, setting === null ? undefined : setting, deployed, open);
const closed = (url: string, method = "GET") => comingSoonAction(new URL(url), method, on, true);

describe("comingSoonHosts", () => {
  it("reads a comma-separated list as bare lower-case host names", () => {
    expect(comingSoonHosts(" Givezy.co.za , https://WWW.Example.com:443/x ,, localhost:3000 ")).toEqual(["givezy.co.za", "www.example.com", "localhost"]);
  });
  it("is empty when unset or blank", () => {
    expect(comingSoonHosts(undefined)).toEqual([]);
    expect(comingSoonHosts("  ,  ")).toEqual([]);
  });
});

describe("isComingSoonHost", () => {
  it("matches the listed host and its www, any case, with or without a trailing dot", () => {
    expect(isComingSoonHost("givezy.co.za", on)).toBe(true);
    expect(isComingSoonHost("GIVEZY.co.za", on)).toBe(true);
    expect(isComingSoonHost("www.givezy.co.za", on)).toBe(true);
    expect(isComingSoonHost("givezy.co.za.", on)).toBe(true);
  });
  it("does not match other addresses, including look-alikes", () => {
    expect(isComingSoonHost("test.givezy.co.za", on)).toBe(false);
    expect(isComingSoonHost("charity-open-hand.vercel.app", on)).toBe(false);
    expect(isComingSoonHost("evilgivezy.co.za", on)).toBe(false);
    expect(isComingSoonHost("givezy.co.za.evil.com", on)).toBe(false);
  });
  it("is off when the setting is empty", () => {
    expect(isComingSoonHost("givezy.co.za", undefined)).toBe(false);
    expect(isComingSoonHost("givezy.co.za", "")).toBe(false);
  });
});

describe("comingSoonAction", () => {
  it("serves the front page, whatever is after it, with the address unchanged", () => {
    expect(act("https://givezy.co.za/")).toBe("serve");
    expect(act("https://givezy.co.za/?utm_source=x#give")).toBe("serve");
    expect(act("https://givezy.co.za/", "HEAD")).toBe("serve");
    expect(act("https://www.givezy.co.za/")).toBe("serve");
    expect(act("https://GIVEZY.co.za:443/")).toBe("serve");
  });

  it("sends every other page back to the front page", () => {
    for (const p of ["/charities", "/for-donors", "/for-charities", "/c/some-charity", "/c/some-charity/donate", "/admin", "/faq", "/demonstration", "/sitemap.xml", "/llms.txt", "/coming-soon", "/thanks/abc", "/applyx", "/login-help"]) {
      expect(act(`https://givezy.co.za${p}`), p).toBe("redirect-home");
    }
    expect(act("https://givezy.co.za/charities", "HEAD")).toBe("redirect-home");
  });

  it("refuses the app's calls with a 404, never a redirect", () => {
    for (const m of ["GET", "POST", "HEAD"]) {
      expect(act("https://givezy.co.za/api/app/quote", m)).toBe("not-found");
      expect(act("https://givezy.co.za/api/app/checkout", m)).toBe("not-found");
    }
    // Since 02/12/2026 the payment provider's messages, the jobs and the health check get through (holding-page.test.ts).
    expect(act("https://givezy.co.za/api/webhooks/payments", "POST")).toBe("pass-through");
    expect(act("https://givezy.co.za/api")).toBe("not-found");
  });

  it("refuses anything that is not a page visit (a form post, a server action)", () => {
    expect(act("https://givezy.co.za/", "POST")).toBe("not-found");
    expect(act("https://givezy.co.za/charities", "POST")).toBe("not-found");
    expect(act("https://givezy.co.za/for-donors", "PUT")).toBe("not-found");
    expect(act("https://givezy.co.za/", "OPTIONS")).toBe("not-found");
  });

  it("keeps the charity sign-up path open, for any method, and nothing around it", () => {
    for (const p of ["/apply", "/apply?invite=abc", "/login", "/login/sent", "/auth/callback", "/charity-admin", "/charity-admin/abc/settings", "/mfa", "/agree", "/documents/abc", "/privacy", "/terms", "/launch-list/stop", "/demo/dashboard", "/demo/dashboard/donations"]) {
      for (const m of ["GET", "HEAD", "POST"]) expect(act(`https://givezy.co.za${p}`, m), `${m} ${p}`).toBe("pass-through");
    }
    expect(act("https://givezy.co.za/api/viewer")).toBe("pass-through");
    expect(act("https://givezy.co.za/api/viewer", "POST")).toBe("not-found");
    // A proof document for a gift recorded by hand, opened from the dashboard (review 04/12/2026): it was sent to the
    // front page. The route checks the person may see it itself. Only that path, not one that starts the same.
    expect(act("https://givezy.co.za/proofs/0b6f3c1e-2f4a-4c55-9d7e-1a2b3c4d5e6f")).toBe("pass-through");
    expect(act("https://givezy.co.za/proofsheet")).toBe("redirect-home");
    expect(closed("https://givezy.co.za/proofs/0b6f3c1e-2f4a-4c55-9d7e-1a2b3c4d5e6f")).toBe("redirect-home");
    expect(act("https://givezy.co.za/api/app/quote")).toBe("not-found");
    expect(act("https://givezy.co.za/applications")).toBe("redirect-home");
  });

  it("opens nothing but its one page while sign-up and the launch list are off", () => {
    for (const p of ["/apply", "/login", "/auth/callback", "/charity-admin", "/demo/dashboard", "/privacy", "/terms", "/launch-list/stop", "/charities"]) {
      expect(closed(`https://givezy.co.za${p}`), p).toBe("redirect-home");
    }
    expect(closed("https://givezy.co.za/api/viewer")).toBe("not-found");
    expect(closed("https://givezy.co.za/apply", "POST")).toBe("not-found");
    expect(closed("https://givezy.co.za/")).toBe("serve");
    expect(closed("https://givezy.co.za/logo.png")).toBe("pass-through");
  });

  it("keeps the 'delete your account' information page open to read, whatever else is closed (Google Play, 25/11/2026)", () => {
    expect(closed("https://givezy.co.za/delete-account")).toBe("pass-through");
    expect(closed("https://www.givezy.co.za/delete-account", "HEAD")).toBe("pass-through");
    // Information only: it takes no posts, and nothing under it is open.
    expect(closed("https://givezy.co.za/delete-account", "POST")).toBe("not-found");
    expect(closed("https://givezy.co.za/delete-account/more")).toBe("redirect-home");
    // The signed-in deletion pages and the app's call stay closed on this address.
    expect(closed("https://givezy.co.za/account/data/delete")).toBe("redirect-home");
    expect(closed("https://givezy.co.za/api/app/delete-account")).toBe("not-found");
  });

  it("opens only the policies for the launch list", () => {
    const listOnly = (p: string) => comingSoonAction(new URL(`https://givezy.co.za${p}`), "GET", on, true, { signUp: false, policies: true });
    expect(listOnly("/privacy")).toBe("pass-through");
    expect(listOnly("/terms")).toBe("pass-through");
    expect(listOnly("/launch-list/stop")).toBe("pass-through");
    expect(listOnly("/apply")).toBe("redirect-home");
    expect(listOnly("/demo/dashboard")).toBe("redirect-home");
  });

  it("still serves the technical files", () => {
    for (const p of ["/robots.txt", "/_next/static/chunks/a.js", "/_next/image", "/opengraph-image", "/opengraph-image-1abc", "/coming-soon/opengraph-image", "/coming-soon/opengraph-image-1abc", "/logo.png", "/brand/splash.png", "/icon.png", "/apple-icon.png", "/favicon.ico", "/brand/x.svg", "/petals/hello.webp"]) {
      expect(act(`https://givezy.co.za${p}`), p).toBe("pass-through");
    }
    // But only for a plain read.
    expect(act("https://givezy.co.za/robots.txt", "POST")).toBe("not-found");
  });

  it("does not treat a page that merely looks like a file as one", () => {
    expect(act("https://givezy.co.za/charities.png.html")).toBe("redirect-home");
    expect(act("https://givezy.co.za/opengraph-imagex")).toBe("redirect-home");
  });

  it("changes nothing on any other address", () => {
    for (const host of ["test.givezy.co.za", "charity-open-hand.vercel.app", "localhost"]) {
      for (const p of ["/", "/charities", "/api/app/quote", "/coming-soon"]) {
        expect(act(`https://${host}${p}`), `${host}${p}`).toBe("pass-through");
        expect(act(`https://${host}${p}`, "POST"), `${host}${p} POST`).toBe("pass-through");
      }
    }
  });

  it("changes nothing when the setting is empty or the site is not deployed", () => {
    expect(act("https://givezy.co.za/charities", "GET", null)).toBe("pass-through");
    expect(act("https://givezy.co.za/charities", "GET", "")).toBe("pass-through");
    expect(act("https://givezy.co.za/charities", "GET", on, false)).toBe("pass-through");
    expect(act("https://givezy.co.za/api/x", "POST", on, false)).toBe("pass-through");
  });

  it("works with more than one listed address", () => {
    const s = "givezy.co.za, givezy.africa";
    expect(act("https://givezy.africa/charities", "GET", s)).toBe("redirect-home");
    expect(act("https://givezy.co.za/", "GET", s)).toBe("serve");
    expect(act("https://test.givezy.co.za/login", "GET", s)).toBe("pass-through");
  });
});

describe("review fixes of 19/11/2026", () => {
  const list = { signUp: false, policies: true, launchList: true };
  it("lets the launch list's form post reach the page while the list is open, and nothing else", () => {
    expect(comingSoonAction(new URL("https://givezy.co.za/"), "POST", on, true, list, true)).toBe("serve");
    // Not a server action, or the list is closed: refused as before.
    expect(comingSoonAction(new URL("https://givezy.co.za/"), "POST", on, true, list, false)).toBe("not-found");
    expect(comingSoonAction(new URL("https://givezy.co.za/"), "POST", on, true, { signUp: false, policies: false }, true)).toBe("not-found");
    // Only the front page: a server action anywhere else is still refused.
    expect(comingSoonAction(new URL("https://givezy.co.za/charities"), "POST", on, true, list, true)).toBe("not-found");
    expect(comingSoonAction(new URL("https://givezy.co.za/api/app/checkout"), "POST", on, true, list, true)).toBe("not-found");
  });

  it("treats a deep address ending in .png as a page, so it goes home", () => {
    expect(closed("https://givezy.co.za/demo/dashboard/x.png")).toBe("redirect-home");
    expect(closed("https://givezy.co.za/donors.svg/x.png")).toBe("redirect-home");
    expect(closed("https://givezy.co.za/charity-admin/abc/x.webp")).toBe("redirect-home");
    // Real picture files still load.
    expect(closed("https://givezy.co.za/icon.png")).toBe("pass-through");
    expect(closed("https://givezy.co.za/apple-icon.png")).toBe("pass-through");
    expect(closed("https://givezy.co.za/brand/logo-400.png")).toBe("pass-through");
    expect(closed("https://givezy.co.za/home/email-v5.webp")).toBe("pass-through");
    expect(closed("https://givezy.co.za/characters/petal-welcome.webp")).toBe("pass-through");
    expect(closed("https://givezy.co.za/causes/health.webp")).toBe("pass-through");
    expect(closed("https://givezy.co.za/email/heart-receipt.png")).toBe("pass-through");
  });

  it("keeps visitors on the coming-soon address, never moving them on to SITE_URL", () => {
    expect(staysOnComingSoonHost(new URL("https://givezy.co.za/privacy"), on, true)).toBe(true);
    expect(staysOnComingSoonHost(new URL("https://www.givezy.co.za/terms"), on, true)).toBe(true);
    expect(staysOnComingSoonHost(new URL("https://test.givezy.co.za/privacy"), on, true)).toBe(false);
    expect(staysOnComingSoonHost(new URL("https://givezy.co.za/privacy"), on, false)).toBe(false);
    expect(staysOnComingSoonHost(new URL("https://givezy.co.za/privacy"), undefined, true)).toBe(false);
  });
});

describe("a server action passed on to another page (security check 08/12/2026, finding 10)", () => {
  // When a request carries an action that belongs to another page, Next.js sends a second request to that page, to
  // the server's own address (seen in a local run on 08/12/2026: the second request came back through the proxy with
  // the server's address, not the visitor's). Every address but the test site's own holds until launch, so that second
  // request gets the holding rules and a page that is closed there refuses it: the action never runs.
  const holding = { hosts: undefined, siteUrl: "https://test.givezy.co.za", launched: undefined };
  const open = { signUp: true, policies: true, launchList: true };
  for (const host of ["localhost", "127.0.0.1", "givezy.co.za", "charity-open-hand-abc123.vercel.app"]) {
    it(`refuses the passed-on request at ${host} for a page the holding address keeps closed`, () => {
      expect(comingSoonAction(new URL(`https://${host}/charities/request`), "POST", holding, true, open, true)).toBe("not-found");
      expect(comingSoonAction(new URL(`https://${host}/account/data`), "POST", holding, true, open, true)).toBe("not-found");
    });
  }
  it("only the test site's own address runs it, where the whole site is open anyway", () => {
    expect(comingSoonAction(new URL("https://test.givezy.co.za/charities/request"), "POST", holding, true, open, true)).toBe("pass-through");
  });
});
