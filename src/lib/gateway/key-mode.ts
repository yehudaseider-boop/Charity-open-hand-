/**
 * Live or test credentials on the live or test site (code review 02/12/2026). Each gateway's credentials say which kind
 * they are: Paystack's secret key starts sk_live_ or sk_test_; Stitch's client id starts "test-" for a test client
 * (docs.stitch.money, test mode: "test or live is decided by the client id", see docs/stitch-docs-review.md; Stitch
 * uses one API address for both). Used by the adapters before anything is sent, and by the Settings check page.
 * Dependency-free. Never returns or repeats a credential.
 */

export type SiteKind = "live" | "test" | "unknown";

/** The live site, the test site, or not known yet (SITE_URL not set). The Settings check page decides it the same way. */
export function siteKind(env: Record<string, string | undefined>): SiteKind {
  try {
    const host = new URL(env.SITE_URL ?? "").hostname;
    return host.startsWith("test.") || host.endsWith(".vercel.app") || host === "localhost" || host === "127.0.0.1" ? "test" : "live";
  } catch {
    return "unknown";
  }
}

/** What kind of credential this is, or null when it doesn't say. */
export function credentialMode(gateway: string, credential: string): "live" | "test" | null {
  if (gateway === "paystack") return credential.startsWith("sk_live_") ? "live" : credential.startsWith("sk_test_") ? "test" : null;
  if (gateway === "stitch") return credential ? (credential.startsWith("test-") ? "test" : "live") : null;
  return null;
}

/**
 * The problem, in plain words, when the credential is the wrong kind for this site; null when it is fine. A site that
 * can't be placed (SITE_URL not set, as on a developer's own computer) is let through: the Settings page flags SITE_URL.
 */
export function keyModeProblem(gateway: string, credential: string, site: SiteKind): string | null {
  const mode = credentialMode(gateway, credential);
  if (site === "unknown" || mode === null || mode === site) return null;
  const what = gateway === "paystack" ? "key" : "client";
  return mode === "test"
    ? `The test ${what} on the live site: no real gift would be paid. Nothing was sent to the payment provider.`
    : `The live ${what} on the test site: tests would charge real cards. Nothing was sent to the payment provider.`;
}
