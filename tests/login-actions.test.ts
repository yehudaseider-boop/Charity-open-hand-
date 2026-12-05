/**
 * Sign-in on the website (security review, 12/11/2026):
 * - a stranger asking for links or typing wrong codes for someone's email cannot lock that person out from their own
 *   connection (limits per email together with the address, plus higher ceilings per email and per address);
 * - only wrong codes count, never a right one;
 * - a bad email typed on the apply page goes back to the apply page with the plain message and both fields kept;
 * - "Check your email" names an address only with our own short-lived proof.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let ip = "198.51.100.1";
/** The browser's cookies, as the actions set them (the typed address rides here, never in the page address). */
const jar = new Map<string, { value: string; options?: Record<string, unknown> }>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)!.value } : undefined),
    set: (name: string, value: string, options?: Record<string, unknown>) => void jar.set(name, { value, options }),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/client-ip", () => ({ clientIp: () => ip }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { url }); } }));

/** An in-memory limits table, counting the same way as lib/rate-limit.ts. */
const events: { bucket: string; key: string; id?: string }[] = [];
let nextId = 0;
const count = (bucket: string, key: string) => events.filter((e) => e.bucket === bucket && e.key === key).length;
vi.mock("@/lib/rate-limit", () => ({
  hashedKey: (kind: string, v: string) => `${kind}#${v.trim().toLowerCase()}`,
  ipKeys: (a: string) => (a ? [`ip#${a}`] : []),
  hitRateLimit: async (bucket: string, keys: string[], limit: number) => {
    for (const key of keys) events.push({ bucket, key });
    return keys.some((key) => count(bucket, key) > limit);
  },
  rateLimitReached: async (bucket: string, keys: string[], limit: number) => keys.some((key) => count(bucket, key) >= limit),
  takeAttempt: async (bucket: string, keys: string[], limit: number) => {
    const ids: string[] = [];
    for (const key of keys) {
      const id = `e${++nextId}`;
      events.push({ bucket, key, id });
      ids.push(id);
    }
    return { limited: keys.some((key) => count(bucket, key) > limit), ids };
  },
  forgetAttempts: async (ids: string[]) => {
    for (const id of ids) {
      const i = events.findIndex((e) => e.id === id);
      if (i >= 0) events.splice(i, 1);
    }
  },
}));

const sentTo: string[] = [];
let codeIsRight = false;
/** What Supabase answers instead (24/11/2026): busy, down, or an address it won't send to. */
let supabaseError: { status?: number; code?: string } | null = null;
const codesChecked: string[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      signInWithOtp: async ({ email }: { email: string }) => (supabaseError ? { error: supabaseError } : (sentTo.push(email), { error: null })),
      verifyOtp: async ({ token }: { token: string }) => {
        codesChecked.push(token);
        if (supabaseError) return { data: { user: null }, error: supabaseError };
        return codeIsRight ? { data: { user: { id: "u1", email: "dana@example.com" } }, error: null } : { data: { user: null }, error: new Error("bad") };
      },
    },
  }),
}));
vi.mock("@/lib/donors/link", () => ({ linkDonorsToUser: async () => {}, linkDonorsForSession: async () => 0 }));

const { sendLoginLink, verifyLoginCode } = await import("@/app/login/actions");
const { sentProofMatches, sentProof, signInMessages } = await import("@/lib/sign-in");
const { TYPED_EMAIL_COOKIE, typedEmail } = await import("@/lib/sign-in-email");

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
async function whereTo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { url: string }).url;
  }
  throw new Error("no redirect");
}
const askLink = (email: string, extra: Record<string, string> = {}) => whereTo(sendLoginLink(form({ email, next: "/account", ...extra })));
const tryCode = (email: string, code = "123456", s?: string) => whereTo(verifyLoginCode(form({ email, code, next: "/account", s: s ?? sentProof(email) ?? "" })));

beforeEach(() => {
  jar.clear();
  events.length = 0;
  sentTo.length = 0;
  codeIsRight = false;
  supabaseError = null;
  codesChecked.length = 0;
  ip = "198.51.100.1";
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");
});

describe("asking for a sign-in link", () => {
  it("a stranger asking many times for someone's email does not stop that person on their own connection", async () => {
    ip = "203.0.113.66";
    for (let i = 0; i < 10; i++) await askLink("dana@example.com");
    expect(await askLink("dana@example.com")).toContain("error=busy");
    ip = "198.51.100.1";
    const url = await askLink("dana@example.com");
    expect(url).toMatch(/^\/login\?sent=1/);
  });

  it("each email still has a ceiling of its own, across many addresses", async () => {
    for (let i = 0; i < 30; i++) {
      ip = `203.0.113.${i}`;
      expect(await askLink("dana@example.com")).toMatch(/sent=1/);
    }
    ip = "203.0.113.200";
    expect(await askLink("dana@example.com")).toContain("error=busy");
  });

  it("sends to the 'Check your email' page with a proof for that address, the address itself in a short-lived cookie", async () => {
    const url = new URL(await askLink("dana@example.com"), "https://x.test");
    expect(url.searchParams.has("email")).toBe(false);
    expect(url.toString()).not.toContain("dana");
    expect(await typedEmail()).toBe("dana@example.com");
    expect(jar.get(TYPED_EMAIL_COOKIE)?.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
    expect(sentProofMatches("dana@example.com", url.searchParams.get("s"))).toBe(true);
    expect(sentProofMatches("someone@example.com", url.searchParams.get("s"))).toBe(false);
  });

  it("a long valid address (over 200 characters) is kept whole, so its proof matches and the code box shows (code review 02/12/2026)", async () => {
    const long = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.example.co.za`;
    expect(long.length).toBeGreaterThan(200);
    const url = new URL(await askLink(long), "https://x.test");
    expect(url.searchParams.get("sent")).toBe("1");
    expect(await typedEmail()).toBe(long);
    expect(sentProofMatches(await typedEmail(), url.searchParams.get("s"))).toBe(true);
  });
});

describe("typing the code", () => {
  it("only wrong codes count, and a stranger's wrong codes from elsewhere don't lock the owner out", async () => {
    ip = "203.0.113.66";
    for (let i = 0; i < 10; i++) expect(await tryCode("dana@example.com")).toContain("error=code");
    expect(await tryCode("dana@example.com")).toContain("error=tries");
    ip = "198.51.100.1";
    codeIsRight = true;
    expect(await tryCode("dana@example.com")).toBe("/account");
  });

  it("right codes are never counted", async () => {
    codeIsRight = true;
    for (let i = 0; i < 15; i++) expect(await tryCode("dana@example.com")).toBe("/account");
    expect(events).toEqual([]);
  });

  it("counts a try before checking the code, so guesses sent all at once can't slip past the limit", async () => {
    ip = "203.0.113.77";
    const results = await Promise.all(Array.from({ length: 14 }, () => tryCode("dana@example.com")));
    expect(results.filter((u) => u.includes("error=tries")).length).toBeGreaterThanOrEqual(4);
  });

  it("each email has a higher ceiling of its own for wrong codes", async () => {
    for (let i = 0; i < 50; i++) {
      ip = `203.0.113.${i}`;
      await tryCode("dana@example.com");
    }
    ip = "203.0.113.250";
    expect(await tryCode("dana@example.com")).toContain("error=tries");
  });

  it("a wrong code goes back to the code box for the same address, keeping the page's proof", async () => {
    const proof = sentProof("dana@example.com")!;
    const url = new URL(await tryCode("dana@example.com", "123456", proof), "https://x.test");
    expect(url.searchParams.get("error")).toBe("code");
    expect(url.searchParams.get("s")).toBe(proof);
  });

  it("never hands out a proof for an address it didn't send to", async () => {
    const url = new URL(await tryCode("someone@example.com", "123456", "made-up"), "https://x.test");
    expect(url.searchParams.get("error")).toBe("code");
    expect(url.searchParams.has("email")).toBe(false);
    expect(url.searchParams.has("s")).toBe(false);
    const bad = new URL(await tryCode("someone@example.com", "not-a-code", sentProof("dana@example.com")!), "https://x.test");
    expect(bad.searchParams.has("s")).toBe(false);
  });
});

describe("trying to break sign-in (24/11/2026)", () => {
  it("takes a code pasted with a dash, a hidden mark or full-width digits, as the app does", async () => {
    codeIsRight = true;
    for (const typed of ["1234-5678", "1234 5678", "​12345678", "１２３４５６７８"]) {
      expect(await tryCode("dana@example.com", typed)).toBe("/account");
    }
    expect(codesChecked).toEqual(["12345678", "12345678", "12345678", "12345678"]);
  });

  it("still turns down letters and too few digits without asking Supabase", async () => {
    for (const typed of ["1234567a", "12345", ""]) expect(await tryCode("dana@example.com", typed)).toContain("error=code");
    expect(codesChecked).toEqual([]);
  });

  it("Supabase busy or down is said plainly, not 'that code didn't work', and isn't counted as a wrong code", async () => {
    supabaseError = { status: 429, code: "over_request_rate_limit" };
    expect(await tryCode("dana@example.com", "12345678")).toContain("error=code-busy");
    supabaseError = { status: 500, code: "unexpected_failure" };
    expect(await tryCode("dana@example.com", "12345678")).toContain("error=code-down");
    expect(events.filter((e) => e.bucket.startsWith("login-code"))).toEqual([]);
    expect(signInMessages["code-busy"]).toMatch(/couldn't check yours/);
    expect(signInMessages["code-down"]).toMatch(/Nothing is wrong with it/);
    // The box comes back empty (the code is never put in the address), so the words ask for the code again.
    expect(signInMessages["code-busy"]).toMatch(/type the newest code again/);
    expect(signInMessages["code-down"]).toMatch(/type the same code again/);
  });

  it("an address Supabase won't send to asks to check the address, not to try again in a minute", async () => {
    supabaseError = { status: 400, code: "email_address_invalid" };
    expect(await askLink("dana@example..com")).toContain("error=email");
    supabaseError = { status: 429, code: "over_email_send_rate_limit" };
    expect(await askLink("dana@example.com")).toContain("error=send");
  });
});

describe("the apply page's form", () => {
  it("an empty email box says so, not 'valid' (review 04/12/2026)", async () => {
    expect(await askLink("")).toContain("error=email-empty");
    expect(await askLink("   ")).toContain("error=email-empty");
    expect(await askLink("dana")).toContain("error=email&");
  });

  it("a bad email goes back to the apply page with the message and both fields kept", async () => {
    const url = new URL(await askLink("a@b", { apply_name: "Soup Kitchen", next: "/apply" }), "https://x.test");
    expect(url.pathname).toBe("/apply");
    expect(url.searchParams.get("error")).toBe("email");
    expect(url.searchParams.has("email")).toBe(false);
    expect(await typedEmail()).toBe("a@b");
    expect(url.searchParams.get("name")).toBe("Soup Kitchen");
    expect(sentTo).toEqual([]);
  });

  it("keeps an invitation on the way back", async () => {
    const url = new URL(await askLink("a@b", { apply_name: "Soup Kitchen", next: "/apply?invite=abc" }), "https://x.test");
    expect(url.searchParams.get("invite")).toBe("abc");
  });

  it("a bad email from Sign in itself stays on Sign in, the address kept out of the page address (review 02/12/2026)", async () => {
    const url = await askLink("a@b");
    expect(url).toMatch(/^\/login\?error=email/);
    expect(url).not.toMatch(/email=|a%40b|a@b/);
    expect(await typedEmail()).toBe("a@b");
  });

  it("no sign-in redirect ever carries the address", async () => {
    supabaseError = { status: 429 };
    expect(await askLink("dana@example.com")).not.toMatch(/dana/);
    supabaseError = null;
    expect(await askLink("dana@example.com")).not.toMatch(/dana/);
    expect(await tryCode("dana@example.com", "123456")).not.toMatch(/dana/);
  });

  it("a right code forgets the typed address", async () => {
    await askLink("dana@example.com");
    codeIsRight = true;
    expect(await tryCode("dana@example.com")).toBe("/account");
    expect(await typedEmail()).toBe("");
  });

  it("has one wording for every message, the give form's for an email (review 04/12/2026)", () => {
    expect(signInMessages.email).toBe("Enter a valid email address.");
    expect(signInMessages["email-empty"]).toBe("Enter your email address.");
    expect(signInMessages.tries).not.toMatch(/!/);
  });
});

describe("the proof behind 'We sent a link to …'", () => {
  it("runs out when the emailed code does, after 10 minutes (review 05/12/2026: it was an hour)", () => {
    const now = Date.now();
    const proof = sentProof("dana@example.com", now)!;
    expect(sentProofMatches("Dana@Example.com", proof, now + 9 * 60_000)).toBe(true);
    expect(sentProofMatches("dana@example.com", proof, now + 11 * 60_000)).toBe(false);
  });

  it("refuses a made-up or missing proof", () => {
    expect(sentProofMatches("dana@example.com", undefined)).toBe(false);
    expect(sentProofMatches("dana@example.com", "9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toBe(false);
  });
});
