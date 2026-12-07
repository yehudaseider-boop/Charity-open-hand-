/**
 * The Settings check on the admin pages: is each setting on the host present and in the right shape? It
 * never returns a value, only a tick or a problem in plain words, so the page can be shown to anyone who
 * can see the admin pages. Pure: give it the environment.
 */
import { gatewaySettings } from "@/lib/gateway/settings";
import { comingSoonHosts, isComingSoonHost, siteLaunched } from "@/lib/coming-soon";

export type SettingCheck = { name: string; status: "ok" | "fix" | "later"; says: string };

type Env = Record<string, string | undefined>;

/** The live site, the test site, or not known yet (SITE_URL not set). Shared with the payment adapters, which refuse the wrong kind of key. */
export { siteKind } from "@/lib/gateway/key-mode";
import { siteKind } from "@/lib/gateway/key-mode";

const email = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

export function settingsCheck(env: Env): SettingCheck[] {
  const site = siteKind(env);
  const out: SettingCheck[] = [];
  const add = (name: string, status: SettingCheck["status"], says: string) => out.push({ name, status, says });

  // Database
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!url) add("NEXT_PUBLIC_SUPABASE_URL", "fix", "Missing. Nothing works without it.");
  else if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) add("NEXT_PUBLIC_SUPABASE_URL", "fix", "Should look like https://<project>.supabase.co, from Supabase, Project Settings, API.");
  else add("NEXT_PUBLIC_SUPABASE_URL", "ok", "Set.");
  const pub = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const secret = env.SUPABASE_SECRET_KEY ?? "";
  add("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", pub ? "ok" : "fix", pub ? "Set." : "Missing. Nothing works without it.");
  if (!secret) add("SUPABASE_SECRET_KEY", "fix", "Missing. Payments, receipts and the admin pages need it.");
  else if (secret === pub) add("SUPABASE_SECRET_KEY", "fix", "The same as the publishable key. Paste the secret key here.");
  else if (secret.startsWith("sb_publishable_")) add("SUPABASE_SECRET_KEY", "fix", "This is the publishable key. Paste the secret key (sb_secret_) here.");
  else add("SUPABASE_SECRET_KEY", "ok", "Set.");

  // Encryption
  const enc = env.ENCRYPTION_KEY ?? "";
  if (!enc) add("ENCRYPTION_KEY", "fix", "Missing. Bank, ID and tax numbers can't be saved or read, and the limits by internet address and email (sign-in codes, forms, checkout) are switched off.");
  else if (Buffer.from(enc, "base64").length !== 32) add("ENCRYPTION_KEY", "fix", "Wrong length: it must be 32 random bytes in base64 (44 characters ending in =).");
  else add("ENCRYPTION_KEY", "ok", "Set. Keep the backup copy safe: without it, saved bank, ID and tax numbers can't be read.");

  // The site's address
  const site_url = env.SITE_URL ?? "";
  if (!site_url) add("SITE_URL", "fix", "Missing. Set it once the domain works, for example https://test.givezy.co.za. Sign-in links and payments need it.");
  else if (!/^https:\/\/[a-z0-9.-]+$/.test(site_url)) add("SITE_URL", "fix", "Should be https:// and the address only, with no slash or path at the end.");
  else add("SITE_URL", "ok", site === "test" ? "The test site." : "The live site.");

  // The holding page (02/12/2026, src/lib/coming-soon.ts): on the hosted site every address but the test site's own
  // shows it until SITE_LAUNCHED=yes. Only exactly "yes" opens the site, so anything else is reported.
  const launched = env.SITE_LAUNCHED ?? "";
  if (launched && !siteLaunched(launched)) add("SITE_LAUNCHED", "fix", "Only yes opens the site. Anything else keeps the holding page on every address but the test site's own. Use yes on launch day, or remove it.");
  else if (siteLaunched(launched) && site === "live") add("SITE_LAUNCHED", "ok", "On: the site is open on every address.");
  else if (siteLaunched(launched)) add("SITE_LAUNCHED", "later", "On, on the test site: every address this project answers on (givezy.co.za too, if it is connected here, and the vercel.app address) now opens the full test site. Remove it unless the site has launched.");
  else if (site === "test") add("SITE_LAUNCHED", "ok", "Off: only the test site's own address shows the full site; every other address of this project (givezy.co.za, the vercel.app address) shows the holding page.");
  else add("SITE_LAUNCHED", "later", "Off: every address shows the holding page. Set SITE_LAUNCHED=yes on launch day (docs/go-live-checklist.md).");
  const soonHosts = comingSoonHosts(env.COMING_SOON_HOSTS);
  let ownHost = "";
  try {
    ownHost = new URL(site_url).hostname;
  } catch {
    // SITE_URL is reported above.
  }
  if (soonHosts.length === 0) add("COMING_SOON_HOSTS", "ok", siteLaunched(launched) ? "Not set: no address shows the holding page." : "Not set. Not needed before launch: every address but the test site's own already shows the holding page.");
  else if (soonHosts.some((h) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h))) add("COMING_SOON_HOSTS", "fix", "Should be address names only, separated by commas, for example givezy.co.za.");
  // Before launch the live address holds anyway, so listing it then is harmless; on the test site or after launch it
  // would hide the full site everywhere.
  else if (ownHost && isComingSoonHost(ownHost, env.COMING_SOON_HOSTS) && (site === "test" || siteLaunched(launched))) add("COMING_SOON_HOSTS", "fix", "Lists this site's own address (SITE_URL), so no address shows the full site and sign-in links land on the holding page. Remove it from the list.");
  else if (siteLaunched(launched)) add("COMING_SOON_HOSTS", "later", "Still set after launch: the addresses listed keep the holding page. Remove it on launch day.");
  else add("COMING_SOON_HOSTS", "ok", `Set (${soonHosts.length === 1 ? "one address" : `${soonHosts.length} addresses`}): the holding page, as on every address but the test site's own.`);

  // Host details
  if (env.VERCEL) {
    const ip = (env.CLIENT_IP_HEADER ?? "").toLowerCase();
    add("CLIENT_IP_HEADER", ip === "x-real-ip" ? "ok" : "fix", ip === "x-real-ip" ? "Set." : "Should be x-real-ip on Vercel, so the limits on repeated tries count each person separately.");
    if (env.CHROME_PATH) add("CHROME_PATH", "fix", "Leave empty on Vercel: it is for running the site on your own computer. Receipt PDFs fail with it set.");
  }
  const cron = env.CRON_SECRET ?? "";
  if (!cron) add("CRON_SECRET", "fix", "Missing. The daily job (monthly donations, payment checks) refuses to run without it.");
  else if (cron.length < 32) add("CRON_SECRET", "fix", "Too short. Use a long random string, at least 32 characters.");
  else add("CRON_SECRET", "ok", "Set.");

  // Payments
  out.push(...gatewaySettings(env, site));

  // Email
  const transport = env.EMAIL_TRANSPORT || "console";
  if (transport === "console") add("EMAIL_TRANSPORT", "later", "Not set up yet: confirmation and receipt emails are only written to the log, not sent.");
  else if (transport !== "resend") add("EMAIL_TRANSPORT", "fix", "Not an email service we know. Use resend.");
  else {
    add("EMAIL_TRANSPORT", "ok", "Resend.");
    add("RESEND_API_KEY", env.RESEND_API_KEY ? "ok" : "fix", env.RESEND_API_KEY ? "Set." : "Missing. No email can be sent.");
    const from = env.EMAIL_FROM ?? "";
    const addr = /<([^>]+)>\s*$/.exec(from)?.[1] ?? from.trim();
    add("EMAIL_FROM", email(addr) ? "ok" : "fix", email(addr) ? "Set." : "Should be like Givezy <hello@givezy.co.za>, on the domain set up in Resend.");
  }
  const allow = (env.EMAIL_ALLOWLIST ?? "").trim();
  if (site === "live" && allow) add("EMAIL_ALLOWLIST", "fix", "Set on the live site: donors outside the list would never get their emails. Remove it.");
  else if (site !== "live" && !allow && transport === "resend") add("EMAIL_ALLOWLIST", "fix", "Must be set on the test site, so a test never emails a real donor.");
  else if (allow) add("EMAIL_ALLOWLIST", "ok", "Set: only listed addresses get email.");
  const admin = env.ADMIN_NOTIFY_EMAIL ?? "";
  add("ADMIN_NOTIFY_EMAIL", email(admin) ? "ok" : "fix", email(admin) ? "Set." : admin ? "Doesn't look like an email address." : "Missing. Chargebacks, new applications and the daily \"needs a person\" email have nowhere to go.");

  // Cloudflare's bot check on sign-in, giving and the request forms (23/11/2026): on only with both keys. The secret
  // is shown as present or missing, nothing more.
  const siteKey = (env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
  const botSecret = Boolean((env.TURNSTILE_SECRET_KEY ?? "").trim());
  // Cloudflare's test keys start 1x, 2x or 3x and pass (or fail) everyone: fine on a developer's machine, never on a real site.
  const testKey = /^[123]x0{20}/.test(siteKey);
  if (!siteKey && !botSecret) add("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "later", "Off: no bot check on sign-in, giving and the request forms. Set this and TURNSTILE_SECRET_KEY to switch it on (docs/go-live-checklist.md).");
  else if (!siteKey) add("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "fix", "Missing, so the bot check is off although its secret is set. Copy the site key from Cloudflare, Turnstile, Givezy.");
  else if (testKey && site !== "test") add("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "fix", "This is one of Cloudflare's test keys, which let everyone through. Use the Givezy widget's own site key.");
  else add("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "ok", botSecret ? "Set: the bot check is on." : "Set.");
  if (siteKey || botSecret) add("TURNSTILE_SECRET_KEY", botSecret ? "ok" : "fix", botSecret ? "Set." : "Missing, so the bot check is off although its site key is set. Copy the secret key from Cloudflare, Turnstile, Givezy.");

  // Switches that stay off for launch
  // The daily job's check-in: optional, but without it nothing tells you the daily job stopped running.
  add("HEARTBEAT_DAILY_URL", env.HEARTBEAT_DAILY_URL?.startsWith("https://") ? "ok" : "later", env.HEARTBEAT_DAILY_URL?.startsWith("https://") ? "Set: the daily job checks in when it has run." : "Not set: nothing tells you if the daily job stops running. Add a heartbeat address from your monitoring service (docs/go-live-checklist.md).");
  // The nightly build and the cleanup of old copies on the hosting (02/12/2026, lib/ops/vercel-housekeeping.ts).
  const hook = env.DEPLOY_HOOK_URL ?? "";
  if (!hook) add("DEPLOY_HOOK_URL", "later", "Not set: the test site only rebuilds when a push says [deploy]. Make a deploy hook for the branch in the hosting's Settings, Git, Deploy Hooks, and paste its address here.");
  else if (!hook.startsWith("https://api.vercel.com/")) add("DEPLOY_HOOK_URL", "fix", "Should be the deploy hook's address, starting https://api.vercel.com/.");
  else add("DEPLOY_HOOK_URL", "ok", "Set: the test site rebuilds every night when code changed.");
  // The clean-up needs all three (review 03/12/2026: VERCEL_PROJECT_ID was left out, so "Set" could show while it was off).
  const cleanupOn = Boolean(env.VERCEL_API_TOKEN) && Boolean(env.VERCEL_TEAM_ID) && Boolean(env.VERCEL_PROJECT_ID);
  const cleanupMissing = (["VERCEL_API_TOKEN", "VERCEL_TEAM_ID", "VERCEL_PROJECT_ID"] as const).filter((k) => !env[k]);
  add(
    "VERCEL_API_TOKEN",
    cleanupOn ? "ok" : "later",
    cleanupOn
      ? "Set: every night old copies are deleted, keeping the newest 3."
      : `Not set (${cleanupMissing.join(", ")} missing): old copies of the site are kept and stored at a cost. To delete all but the newest 3 every night, add all three by hand in the hosting's Settings, Environment Variables: VERCEL_API_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID. The hosting does not set any of them itself.`,
  );
  // The scheduled jobs' weekly pause until launch (06/12/2026, lib/ops/rest-window.ts). Only exactly "off" ends it.
  const restWindow = (env.JOBS_REST_WINDOW ?? "").trim().toLowerCase();
  if (restWindow === "off") add("JOBS_REST_WINDOW", "ok", "Off: the scheduled jobs run every day of the week.");
  else if (restWindow && restWindow !== "on") add("JOBS_REST_WINDOW", "fix", "Only off turns the weekly pause off. Anything else keeps it on. Use off at launch, or remove it.");
  else add("JOBS_REST_WINDOW", "later", "On: the scheduled jobs (monthly donations, the daily check and email, the nightly build) pause each week from Friday 17:00 to Saturday 20:00, Johannesburg time, and catch up straight after. Set JOBS_REST_WINDOW=off at launch (docs/go-live-checklist.md).");
  // The pause switch: if it is on, nobody can give. It must never be left on by mistake.
  add("GIVING_PAUSED", env.GIVING_PAUSED === "yes" ? "fix" : "ok", env.GIVING_PAUSED === "yes" ? "ON: giving is paused everywhere and nobody can give. Remove it in Vercel (Settings, Environment Variables) and redeploy to open giving again." : "Off: giving is open.");
  add("APP_GIVING", env.APP_GIVING === "yes" ? "later" : "ok", env.APP_GIVING === "yes" ? "On: the app can take gifts. Keep it off until Apple and Google confirm in writing." : "Off: the app sends people to the website to give.");
  add("SAVED_CARDS", env.SAVED_CARDS === "yes" ? "later" : "ok", env.SAVED_CARDS === "yes" ? "On. Off for launch until the consent wording is agreed." : "Off.");
  const receipts = env.RECEIPTS_ENABLED === "yes" && env.RECEIPT_WORDING_CONFIRMED === "yes";
  add("RECEIPTS_ENABLED", receipts ? "ok" : "later", receipts ? "On: s18A receipts are issued." : "Off: s18A receipts stay drafts until Yosef approves the wording.");
  return out;
}
