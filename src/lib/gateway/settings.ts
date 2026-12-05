/**
 * The payment settings, checked for the admin Settings check page. Dependency-free and inside the gateway
 * folder, because it is the one place that knows what each gateway's settings look like. Never returns a value.
 */
import type { SettingCheck } from "@/lib/ops/settings-check";
import { keyModeProblem } from "./key-mode";

type Env = Record<string, string | undefined>;

/**
 * The fewest bytes a webhook signing key may have before Settings says "Set" (code review 27/11/2026): 16 bytes (128
 * bits) is our own floor for a key nobody can guess, not a figure from Stitch's docs (they don't give a length).
 */
const MIN_SIGNING_KEY_BYTES = 16;

/** How many bytes a base64 key holds; 0 when it isn't base64. Worked out from the text, so this file needs no Node API. */
function signingKeyBytes(b64: string): number {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 === 1) return 0;
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor(((b64.length - padding) * 3) / 4);
}

/**
 * Whether a Stitch webhook signing secret is whole and long enough to trust (review 05/12/2026): "whsec_" and at least
 * MIN_SIGNING_KEY_BYTES of key. The webhook refuses every message while it isn't, as Settings says "fix" for it: a key
 * short enough to guess would let anyone send a "paid" message that passes the check. Read through stitchSigningSecret,
 * as the webhook signs with, so a secret pasted with a trailing newline or space passes both the same way.
 */
export function stitchSigningSecretUsable(secret: string): boolean {
  const s = stitchSigningSecret(secret);
  return s.startsWith("whsec_") && signingKeyBytes(s.slice("whsec_".length)) >= MIN_SIGNING_KEY_BYTES;
}

/** The signing secret as checked and as signed with: spaces and newlines around it (easy to paste in) dropped. */
export function stitchSigningSecret(secret: string | undefined): string {
  return (secret ?? "").trim();
}

export function gatewaySettings(env: Env, site: "live" | "test" | "unknown"): SettingCheck[] {
  const gateway = env.PAYMENT_GATEWAY ?? "test";
  const out: SettingCheck[] = [];
  if (gateway === "test") {
    out.push(
      site === "live"
        ? { name: "PAYMENT_GATEWAY", status: "fix", says: "Set to the test gateway on the live site. The site refuses to take payments until it is set to stitch (or paystack until Stitch has passed its tests)." }
        : { name: "PAYMENT_GATEWAY", status: "later", says: "The test gateway: no real card, no money moves. Switch to stitch once Stitch has passed its tests (paystack until then)." },
    );
    out.push(env.TEST_GATEWAY_SECRET ? { name: "TEST_GATEWAY_SECRET", status: "ok", says: "Set." } : { name: "TEST_GATEWAY_SECRET", status: "fix", says: "Missing. The test payment page can't work without it." });
    out.push(env.ALLOW_TEST_GATEWAY === "yes" ? { name: "ALLOW_TEST_GATEWAY", status: "ok", says: "Set to yes." } : { name: "ALLOW_TEST_GATEWAY", status: "fix", says: "Must be yes while the test gateway is in use, or every gift stops with an error." });
    return out;
  }
  if (gateway === "stitch") {
    out.push({ name: "PAYMENT_GATEWAY", status: "ok", says: "The payment provider (Stitch)." });
    for (const [name, what] of [["STITCH_CLIENT_ID", "Stitch's client id"], ["STITCH_CLIENT_SECRET", "Stitch's client secret"]] as const) {
      if (!env[name]) {
        out.push({ name, status: "fix", says: `Missing. No gift can start without ${what}.` });
        continue;
      }
      // The client id says test or live (test ids start with "test-"); the wrong kind is also refused at payment time.
      const wrongKind = name === "STITCH_CLIENT_ID" ? keyModeProblem("stitch", env[name], site) : null;
      if (wrongKind) out.push({ name, status: "fix", says: `${wrongKind.replace(" Nothing was sent to the payment provider.", "")} Every gift is refused until it is changed.` });
      else out.push({ name, status: "ok", says: name === "STITCH_CLIENT_ID" ? (env[name].startsWith("test-") ? "A test client." : "A live client.") : "Set." });
    }
    const secret = stitchSigningSecret(env.STITCH_WEBHOOK_SECRET);
    if (!secret) out.push({ name: "STITCH_WEBHOOK_SECRET", status: "fix", says: "Missing. Payment messages from Stitch can't be checked, so no gift would ever be marked paid by them." });
    else if (!secret.startsWith("whsec_")) out.push({ name: "STITCH_WEBHOOK_SECRET", status: "fix", says: "Doesn't look like Stitch's signing secret. It starts with whsec_." });
    else if (signingKeyBytes(secret.slice("whsec_".length)) < MIN_SIGNING_KEY_BYTES) {
      out.push({ name: "STITCH_WEBHOOK_SECRET", status: "fix", says: "Too short to be safe, or not the whole secret. Paste the full signing secret from Stitch's webhook settings." });
    } else out.push({ name: "STITCH_WEBHOOK_SECRET", status: "ok", says: "Set." });
    out.push({ name: "STITCH_SPLITS", status: env.STITCH_SPLITS === "yes" ? "ok" : "later", says: env.STITCH_SPLITS === "yes" ? "On: each gift is split to the charity's own Stitch account." : "Off: Stitch takes no gifts, because it only takes them as a split to a charity." });
    out.push({
      name: "STITCH_SAVED_CARDS",
      status: env.STITCH_SAVED_CARDS === "yes" ? "ok" : "later",
      says: env.STITCH_SAVED_CARDS === "yes" ? "On: monthly donations and saved cards go through Stitch." : "Off: Stitch takes once-off gifts only; monthly donations and saved cards say they aren't available yet.",
    });
    for (const name of ["TEST_GATEWAY_SECRET", "ALLOW_TEST_GATEWAY"]) {
      if (env[name]) out.push({ name, status: "fix", says: "Only for the test gateway. Remove it now that payments go to Stitch." });
    }
    // Paystack stays set as the fallback until Stitch has passed its checks (decisions.md, 18/11/2026).
    for (const name of ["PAYSTACK_SECRET_KEY", "PAYSTACK_SPLITS"]) {
      if (env[name]) out.push({ name, status: "later", says: "Paystack is still set, as the fallback until Stitch has passed its checks. Remove it once Paystack is switched off for good." });
    }
    return out;
  }
  if (gateway !== "paystack") return [{ name: "PAYMENT_GATEWAY", status: "fix", says: "Not a gateway we know. Use test, paystack or stitch." }];

  out.push({ name: "PAYMENT_GATEWAY", status: "ok", says: "The payment provider." });
  const key = env.PAYSTACK_SECRET_KEY ?? "";
  if (!key) out.push({ name: "PAYSTACK_SECRET_KEY", status: "fix", says: "Missing. No gift can start without it." });
  else if (key.startsWith("pk_")) out.push({ name: "PAYSTACK_SECRET_KEY", status: "fix", says: "This is the public key (pk_). Paste the secret key (sk_) instead." });
  else if (!/^sk_(test|live)_/.test(key)) out.push({ name: "PAYSTACK_SECRET_KEY", status: "fix", says: "Doesn't look like a secret key. It starts with sk_test_ or sk_live_." });
  // The same rule the adapter applies before every payment (keyModeProblem): the wrong kind is refused there too.
  else if (site === "test" && key.startsWith("sk_live_")) out.push({ name: "PAYSTACK_SECRET_KEY", status: "fix", says: "The live key on the test site: tests would charge real cards, so every gift is refused. Use the test key (sk_test_)." });
  else if (site === "live" && key.startsWith("sk_test_")) out.push({ name: "PAYSTACK_SECRET_KEY", status: "fix", says: "The test key on the live site: no real gift would be paid, so every gift is refused. Use the live key (sk_live_)." });
  else out.push({ name: "PAYSTACK_SECRET_KEY", status: "ok", says: key.startsWith("sk_live_") ? "The live key." : "The test key." });
  out.push({ name: "PAYSTACK_SPLITS", status: env.PAYSTACK_SPLITS === "yes" ? "ok" : "later", says: env.PAYSTACK_SPLITS === "yes" ? "On: each gift is split to the charity's own account." : "Off: gifts are not split to charities' accounts." });
  for (const name of ["TEST_GATEWAY_SECRET", "ALLOW_TEST_GATEWAY"]) {
    if (env[name]) out.push({ name, status: "fix", says: "Only for the test gateway. Remove it now that payments go to the provider." });
  }
  return out;
}
