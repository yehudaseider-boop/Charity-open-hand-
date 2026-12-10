/**
 * What the end-to-end checks share: where the test site is, a robot account on the TEST database, a fresh sign-in
 * code for it (straight from Supabase, so no email is sent), and a browser.
 *
 * Settings (GitHub Actions secrets and variables, or your shell):
 *   E2E_SITE                    the test website (default https://test.givezy.co.za)
 *   E2E_SUPABASE_URL            the TEST Supabase project's address
 *   E2E_SUPABASE_PUBLISHABLE_KEY the TEST project's public key
 *   E2E_SUPABASE_SECRET_KEY     the TEST project's secret key (only for the robot's sign-in codes)
 *   E2E_APP_URL                 where the phone app's web build is served (the app checks skip without it)
 *   CHROMIUM_PATH               a Chromium to use, if Playwright's own isn't installed
 * Never point these at the live project: the robot creates its own account and agrees to the Terms.
 */
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { chromium, type Browser, type Page } from "playwright-core";
import { totpCode } from "./totp";

export const SITE = (process.env.E2E_SITE ?? "https://test.givezy.co.za").replace(/\/+$/, "");
export const SUPABASE_URL = process.env.E2E_SUPABASE_URL ?? "";
export const PUBLISHABLE_KEY = process.env.E2E_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.E2E_SUPABASE_SECRET_KEY ?? "";
export const APP_URL = (process.env.E2E_APP_URL ?? "").replace(/\/+$/, "");
/** The robot's own address. Nothing is ever emailed to it: codes come straight from Supabase. */
export const ROBOT_EMAIL = process.env.E2E_ROBOT_EMAIL ?? "e2e-robot@givezy.co.za";
/**
 * A second robot that applies as a charity (19/11/2026): it owns one draft application on TEST, reused every run and
 * never submitted. Kept apart from ROBOT_EMAIL, which is a Viewer of the demo charity.
 */
export const APPLY_ROBOT_EMAIL = process.env.E2E_APPLY_ROBOT_EMAIL ?? "e2e-apply@givezy.co.za";
/** The robot's draft charity's name: plainly a test, so nobody in Admin mistakes it for a real application. */
export const APPLY_ROBOT_CHARITY = "Robot test charity (not real, do not approve)";
/** The test site's demo charity. */
export const CHARITY_SLUG = process.env.E2E_CHARITY ?? "demo-charity";

/** Sign-in checks need the TEST project's keys; without them they are skipped, with a note. */
export const canSignIn = Boolean(SUPABASE_URL && PUBLISHABLE_KEY && SECRET_KEY);
if (!canSignIn) console.warn("[e2e] E2E_SUPABASE_URL, E2E_SUPABASE_PUBLISHABLE_KEY or E2E_SUPABASE_SECRET_KEY missing: sign-in checks skipped.");
/**
 * The TEST project, or the local database on this machine: the robot makes its own account there and agrees to the
 * Terms. Anything else is refused. The local one (10/12/2026, `npm run test:e2e:local`) lets the robot run against a
 * local build before every commit, so a change it trips over is found then, not at the night's run.
 */
export const TEST_PROJECT_URL = "https://bodfyjskiwrwxhagtkxt.supabase.co";
export const LOCAL_DATABASE = /^http:\/\/(127\.0\.0\.1|localhost):54321$/;
export const isLocalRun = LOCAL_DATABASE.test(SUPABASE_URL.replace(/\/+$/, ""));
if (SUPABASE_URL && SUPABASE_URL.replace(/\/+$/, "") !== TEST_PROJECT_URL && !isLocalRun) {
  throw new Error(`[e2e] Only the TEST project (${TEST_PROJECT_URL}) or the local database is allowed, never another one.`);
}
/** Sign-in cookies are marked secure on the https test site; a local build is plain http. */
const SECURE_COOKIES = SITE.startsWith("https:");

/**
 * The robot's own setup calls (making its account, fetching a code) give up on one try after 15 seconds instead of
 * hanging. 03/12/2026 one of them failed ("fetch failed") and another hung until its 2-minute limit, while every
 * other check that run reached the TEST database: a blip on the way there, not the site under test.
 */
const SETUP_CALL_MS = 15_000;
let admin: SupabaseClient | null = null;
function adminClient(): SupabaseClient {
  admin ??= createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (url, init) => {
        const limit = AbortSignal.timeout(SETUP_CALL_MS);
        return fetch(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
      },
    },
  });
  return admin;
}

/** A setup call that never reached Supabase (no answer, cut off, timed out), as opposed to Supabase saying no. */
export function isNetworkBlip(error: { name?: string; message?: string; status?: number } | null): boolean {
  if (!error) return false;
  return error.name === "AuthRetryableFetchError" || /fetch failed|timed? ?out|aborted|ECONNRESET|ETIMEDOUT|socket/i.test(error.message ?? "");
}

/**
 * Runs one of the robot's setup calls up to 3 times when it never reached Supabase, waiting 2 then 4 seconds between.
 * Only the setup is tried again: what the checks themselves test is never retried here.
 */
export async function setupCall<T extends { error: { name?: string; message?: string } | null }>(call: () => Promise<T>): Promise<T> {
  let result = await call();
  for (let wait = 2_000; isNetworkBlip(result.error) && wait <= 4_000; wait *= 2) {
    console.warn(`[e2e] Supabase didn't answer a setup call (${result.error?.message}); trying again in ${wait / 1000} s.`);
    await new Promise((r) => setTimeout(r, wait));
    result = await call();
  }
  return result;
}

/** The robot's account exists (made once, already confirmed). */
export async function ensureRobot(email = ROBOT_EMAIL): Promise<void> {
  const { error } = await setupCall(() => adminClient().auth.admin.createUser({ email, email_confirm: true }));
  if (error && !/already|registered|exists/i.test(error.message)) throw new Error(`Could not make the robot's account: ${error.message}`);
}

/** A fresh one-time sign-in code for the robot, exactly what the email would hold (nothing is emailed). */
export async function freshSignIn(email = ROBOT_EMAIL): Promise<{ code: string }> {
  const { data, error } = await setupCall(() => adminClient().auth.admin.generateLink({ type: "magiclink", email }));
  if (error || !data?.properties?.email_otp) throw new Error(`Supabase gave no sign-in code: ${error?.message ?? "empty answer"}`);
  return { code: data.properties.email_otp };
}

export type SiteCookie = { name: string; value: string; domain: string; path: string; httpOnly: boolean; secure: boolean; sameSite: "Lax" };

/**
 * Signs the robot in with a fresh code, the way the website's own code form does (verifyOtp), and hands back the
 * website's sign-in cookies, written by the same library the website uses. The browser then opens the site already
 * signed in. The website itself gains no extra way in (a review of 18/11/2026 removed a link-style one).
 */
export async function signedInCookies(code?: string): Promise<{ cookies: SiteCookie[]; error: string | null }> {
  const token = code ?? (await freshSignIn()).code;
  const written: { name: string; value: string }[] = [];
  const client = createServerClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    cookies: { getAll: () => [], setAll: (list) => void written.push(...list.map(({ name, value }) => ({ name, value }))) },
  });
  const { error } = await client.auth.verifyOtp({ email: ROBOT_EMAIL, token, type: "email" });
  const domain = new URL(SITE).hostname;
  return {
    error: error?.message ?? null,
    cookies: written.map(({ name, value }) => ({ name, value, domain, path: "/", httpOnly: false, secure: SECURE_COOKIES, sameSite: "Lax" })),
  };
}

export async function openBrowser(): Promise<Browser> {
  return chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
}

/**
 * Signed-in pages send a person to /agree once for each new version of the Terms (src/lib/policy.ts). The robot
 * agrees there and waits until it has left the page. 10/12/2026: the Terms changed on 09/12 and the nightly
 * checks failed, one test because it read the address before the page had moved on, the size test because it
 * never agreed at all.
 */
export async function passAgreeStep(page: Page): Promise<void> {
  if (new URL(page.url()).pathname !== "/agree") return;
  await page.locator('input[name="agree"]').check();
  await page.locator('input[name="age"]').check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((u) => u.pathname !== "/agree", { timeout: 20_000 });
  await page.waitForLoadState("networkidle");
}

/** Text that means a page failed to load what it should, on any page (our "couldn't load" and error screens). */
// "Something went wrong" only as our error screens write it (a heading or the start of a message), never mid-sentence:
// 10/12/2026 the new Terms ("If something went wrong (you were charged twice…") failed the /terms check.
export const BROKEN = /[Cc]ouldn.t load|Something went wrong|[Aa]pplication error|[Uu]nhandled|[Tt]his page could not be found/;

/** The demo charity's id on the TEST project. */
export async function charityId(slug = CHARITY_SLUG): Promise<string> {
  const { data, error } = await setupCall(async () => await adminClient().from("charities").select("id").eq("slug", slug).maybeSingle());
  if (error || !data) throw new Error(`No charity "${slug}" on the test project: ${error?.message ?? "not found"}`);
  return data.id as string;
}

/**
 * Signed in as the robot with the second step done (the charity dashboard needs it), and the website's cookies for
 * that sign-in. The robot is a Viewer of the demo charity on TEST only (it can look, not change anything, and sees no
 * contact details). Each run removes the robot's old authenticator and adds a fresh one, so no secret has to be kept.
 */
export async function charityViewerCookies(email = ROBOT_EMAIL): Promise<{ cookies: SiteCookie[]; error: string | null; userId?: string }> {
  const { code } = await freshSignIn(email);
  let written: { name: string; value: string }[] = [];
  const client = createServerClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    cookies: { getAll: () => written, setAll: (list) => void (written = [...written.filter((w) => !list.some((l) => l.name === w.name)), ...list.map(({ name, value }) => ({ name, value }))]) },
  });
  const signIn = await client.auth.verifyOtp({ email, token: code, type: "email" });
  if (signIn.error || !signIn.data.user) return { cookies: [], error: signIn.error?.message ?? "no user" };
  const userId = signIn.data.user.id;
  // On TEST the robot was made a Viewer of the demo charity once, by hand. Locally it is made one on each run (the
  // dashboard robot only: the apply robot must stay a stranger to it).
  if (isLocalRun && email === ROBOT_EMAIL) {
    const charity = await charityId();
    const { error } = await adminClient().from("charity_admins").upsert({ charity_id: charity, user_id: userId, role: "viewer" }, { onConflict: "charity_id,user_id" });
    if (error) return { cookies: [], error: `local Viewer: ${error.message}` };
  }
  // Old authenticators from earlier runs: their secrets are gone, so remove them.
  const old = await setupCall(() => adminClient().auth.admin.mfa.listFactors({ userId }));
  for (const f of old.data?.factors ?? []) await adminClient().auth.admin.mfa.deleteFactor({ id: f.id, userId });
  const enrolled = await client.auth.mfa.enroll({ factorType: "totp", friendlyName: `robot-${Date.now()}` });
  if (enrolled.error || !enrolled.data) return { cookies: [], error: `enrol: ${enrolled.error?.message}` };
  const verified = await client.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code: totpCode(enrolled.data.totp.secret) });
  if (verified.error) return { cookies: [], error: `second step: ${verified.error.message}` };
  const domain = new URL(SITE).hostname;
  return { error: null, userId, cookies: written.map(({ name, value }) => ({ name, value, domain, path: "/", httpOnly: false, secure: SECURE_COOKIES, sameSite: "Lax" })) };
}

/** After the dashboard checks: the robot's authenticator is removed, so its plain sign-in tests stay as before. */
export async function removeRobotAuthenticators(email = ROBOT_EMAIL): Promise<void> {
  const { data } = await setupCall(() => adminClient().auth.admin.listUsers({ page: 1, perPage: 200 }));
  const robot = data?.users.find((u) => u.email === email);
  if (!robot) return;
  const old = await setupCall(() => adminClient().auth.admin.mfa.listFactors({ userId: robot.id }));
  for (const f of old.data?.factors ?? []) await adminClient().auth.admin.mfa.deleteFactor({ id: f.id, userId: robot.id });
}

/** The draft charity the apply robot owns from an earlier run, if any (reused, so drafts never pile up). */
export async function applyRobotDraft(userId: string): Promise<string | null> {
  const { data, error } = await setupCall(
    async () =>
      await adminClient()
        .from("charity_admins")
        .select("charity_id, charities!inner(status)")
        .eq("user_id", userId)
        .eq("role", "owner"),
  );
  if (error) throw new Error(`Could not look up the apply robot's draft: ${error.message}`);
  const rows = (data ?? []) as unknown as { charity_id: string; charities: { status: string } }[];
  return rows.find((r) => r.charities.status === "draft")?.charity_id ?? null;
}
