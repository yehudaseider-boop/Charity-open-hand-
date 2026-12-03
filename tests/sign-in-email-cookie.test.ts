/**
 * The address typed to sign in rides in a short-lived cookie (lib/sign-in-email.ts). Code review 02/12/2026: it was
 * cleared only by a right code, so on a shared device the next person saw it for up to an hour after someone signed in
 * with the emailed link or signed out. Both now clear it. And a long valid address (up to 254 characters) is kept whole,
 * so it still gets the code box.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
let linkWorks = true;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: linkWorks ? null : new Error("expired") }),
      signOut: async () => ({ error: null }),
    },
  }),
}));
vi.mock("@/lib/donors/link", () => ({ linkDonorsForSession: async () => 0, linkDonorsToUser: async () => {} }));

process.env.SITE_URL = "https://givezy.test";
const { TYPED_EMAIL_COOKIE, keepTypedEmail, typedEmail } = await import("@/lib/sign-in-email");
const { GET: callback } = await import("@/app/auth/callback/route");
const { POST: signout } = await import("@/app/auth/signout/route");

beforeEach(() => {
  jar.clear();
  linkWorks = true;
  jar.set(TYPED_EMAIL_COOKIE, "dana@example.com");
});

describe("the typed sign-in address is forgotten", () => {
  it("when someone signs in with the emailed link", async () => {
    const res = await callback(new NextRequest("https://givezy.test/auth/callback?code=abc&next=/account"));
    expect(res.status).toBe(307);
    expect(jar.has(TYPED_EMAIL_COOKIE)).toBe(false);
  });

  it("but kept when the link didn't work (they are sent back to Sign in to try again)", async () => {
    linkWorks = false;
    await callback(new NextRequest("https://givezy.test/auth/callback?code=abc"));
    expect(jar.get(TYPED_EMAIL_COOKIE)).toBe("dana@example.com");
  });

  it("when someone signs out", async () => {
    const res = await signout(new NextRequest("https://givezy.test/auth/signout", { method: "POST", headers: { host: "givezy.test", origin: "https://givezy.test" } }));
    expect(res.status).toBe(303);
    expect(jar.has(TYPED_EMAIL_COOKIE)).toBe(false);
  });
});

describe("a long valid address", () => {
  it("is kept whole up to 254 characters, by the action and the page alike", async () => {
    const long = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.za`;
    expect(long.length).toBe(254);
    await keepTypedEmail(long);
    expect(await typedEmail()).toBe(long);
    expect(readFileSync("src/app/login/actions.ts", "utf8")).not.toMatch(/keepTypedEmail\(email\.slice\(0, 200\)\)/);
    expect(readFileSync("src/app/login/page.tsx", "utf8")).not.toMatch(/typed\.slice\(0, 200\)/);
  });
});

describe("opening Sign in afresh (review 03/12/2026)", () => {
  it("shows an empty box, never the last person's address; after a problem the address typed is kept", async () => {
    vi.doMock("@/lib/auth", () => ({ getViewer: async () => null }));
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: LoginPage } = await import("@/app/login/page");
    const page = async (sp: Record<string, string>) => renderToStaticMarkup(await LoginPage({ params: Promise.resolve({}), searchParams: Promise.resolve(sp) } as never));
    expect(await page({})).not.toContain("dana@example.com");
    expect(await page({ next: "/account" })).not.toContain("dana@example.com");
    expect(await page({ error: "busy" })).toContain('value="dana@example.com"');
    expect(await page({ error: "link" })).toContain('value="dana@example.com"');
  });
});
