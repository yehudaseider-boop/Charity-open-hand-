/**
 * Email goes through one adapter, like payments, so the provider can change.
 * EMAIL_TRANSPORT chooses it: "console" (default; logs that an email would
 * have been sent, with no personal details) or "resend".
 */

import { textEmailHtml, type EmailCharacter } from "./html";

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /**
   * Words someone outside Givezy wrote that sit inside one of our own emails (a charity's note in the donor's
   * confirmation). `inText` is exactly how they stand in `text`; the HTML version shows `heading` and `body`
   * in their place, in their own box, escaped, with no links. Never sent to the provider as a field.
   */
  quoted?: { heading: string; body: string; inText: string };
  /**
   * A picture the HTML version shows above the words (a charity's photo on a journey email, 23/11/2026), with its
   * description as the alt text. Never sent to the provider as a field.
   */
  picture?: { url: string; alt: string };
  /** The HTML version's headline, when it isn't the subject (the donor's confirmation says "Thank you", 09/12/2026). Never sent to the provider as a field. */
  headline?: string;
  /** A small Givezy heart the HTML version shows above the headline (./html EmailCharacter). Never sent to the provider as a field. */
  character?: EmailCharacter;
  /** Where a reply goes (for example the charity, on a thank-you sent in its name). */
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  /**
   * Extra mail headers, only for charities' emails to donors: the one-click stop (List-Unsubscribe and
   * List-Unsubscribe-Post, see ./headers). Never set on sign-in codes, receipts or confirmations.
   */
  headers?: Record<string, string>;
  /** Gives up on the send when it fires (a time limit). Never sent to the provider. A send cut off this way may still have gone. */
  signal?: AbortSignal;
};

/** "sent" means a real email left; "skipped" means nothing was sent (console transport, erased or disallowed address). */
export type SendOutcome = "sent" | "skipped";

export interface EmailTransport {
  readonly name: string;
  send(message: EmailMessage): Promise<SendOutcome>;
}

export class EmailError extends Error {
  /** The email service's HTTP status, when it answered with a refusal. */
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/**
 * The email service said "not now" (too many emails too fast, or its own outage), not "never": nothing was sent, and
 * the same email can go later. A bulk send stops and leaves the rest for "Send the rest" (review 16/11/2026: before,
 * such a refusal used up the donor's email for good).
 */
export function isTemporaryRefusal(e: unknown): boolean {
  return e instanceof EmailError && e.status !== undefined && (e.status === 429 || e.status >= 500);
}

/**
 * The email may have left even though the send failed: the request was on its way to the provider when the
 * connection dropped or the time limit fired. Only the transport throws this, and only around the provider call
 * itself. Every other failure (a database read before the send, a missing setting, the provider saying no) is
 * sure not to have sent anything, so it can be tried again (review 12/11/2026).
 */
export class EmailMaybeSent extends Error {}

/** "sarah@example.co.za" -> "s•••@example.co.za" (for logs). */
export function maskEmail(address: string): string {
  const [local, domain] = address.split("@");
  return domain ? `${local.slice(0, 1)}•••@${domain}` : "•••";
}

export const consoleTransport: EmailTransport = {
  name: "console",
  async send(m) {
    console.info(`[email] would send "${m.subject}" to ${maskEmail(m.to)}${m.attachments?.length ? ` with ${m.attachments.length} attachment(s)` : ""}${m.headers ? ` with headers ${Object.keys(m.headers).join(", ")}` : ""}`);
    return "skipped";
  },
};

/**
 * Resend (https://resend.com). NOT YET RUN AGAINST RESEND: this session's
 * network blocks it. Written to Resend's published API (POST /emails with a
 * Bearer key; attachments as base64; extra headers as a "headers" object). Check in Resend's test mode before use.
 */
/** How long one send to the email service may take when the caller sets no limit of its own. */
export const DEFAULT_SEND_LIMIT_MS = 15_000;

export function resendTransport(env: { RESEND_API_KEY?: string; EMAIL_FROM?: string }): EmailTransport {
  const key = env.RESEND_API_KEY;
  const from = env.EMAIL_FROM;
  if (!key || !from) throw new EmailError("EMAIL_TRANSPORT=resend needs RESEND_API_KEY and EMAIL_FROM.");
  return {
    name: "resend",
    async send(m) {
      // Already given up before anything left: nothing was sent, so this is an ordinary failure.
      if (m.signal?.aborted) throw new Error("The email was not sent: its time limit had already passed.");
      // A caller that gives no time limit gets one (review 29/10/2026, built 11/12/2026): a hung email service must
      // never hold a page, an admin action or a job until the platform kills it.
      const signal = m.signal ?? AbortSignal.timeout(DEFAULT_SEND_LIMIT_MS);
      let res: Response;
      try {
        res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          signal,
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from,
            to: [m.to],
            // A subject is one line, whatever a charity typed into its name.
            subject: m.subject.replace(/[\r\n]+/g, " "),
            text: m.text,
            ...(m.html ? { html: m.html } : {}),
            ...(m.replyTo ? { reply_to: m.replyTo } : {}),
            ...(m.headers && Object.keys(m.headers).length ? { headers: cleanHeaders(m.headers) } : {}),
            ...(m.attachments?.length
              ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: a.content.toString("base64") })) }
              : {}),
          }),
        });
      } catch (e) {
        // The request may have reached Resend before the connection dropped or the time limit fired.
        throw new EmailMaybeSent(`The send to Resend was cut off: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!res.ok) throw new EmailError(`Resend refused the email (${res.status}).`, res.status);
      return "sent";
    },
  };
}

/** A header is one line: a line break in a name or value could add headers of its own. */
function cleanHeaders(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.replace(/[^A-Za-z0-9-]/g, ""), v.replace(/[\r\n]+/g, " ")]));
}

/** Every email leaves with an HTML version in the Givezy look, laid out from its own text, unless it brings its own. */
function withHtml(inner: EmailTransport, siteUrl: string | undefined): EmailTransport {
  return {
    name: inner.name,
    async send(m) {
      if (m.html) return inner.send(m);
      const html = textEmailHtml({ subject: m.subject, headline: m.headline, text: m.text, siteUrl, quoted: m.quoted, picture: m.picture, character: m.character });
      // The headline is the HTML version's h1; a mail app that shows only the text (or a watch) still opens with it
      // (review 09/12/2026: "Thank you" was missing from the text version).
      return inner.send({ ...m, html, ...(m.headline ? { text: `${m.headline}\n\n${m.text}` } : {}) });
    },
  };
}

/** An address left behind by an erasure (see erase_donor_data). Nothing is ever sent to it. */
export function isErasedAddress(address: string): boolean {
  return address.trim().toLowerCase().endsWith("@erased.invalid");
}

function skippingErased(inner: EmailTransport): EmailTransport {
  return {
    name: inner.name,
    async send(m) {
      if (isErasedAddress(m.to)) return "skipped";
      return inner.send(m);
    },
  };
}

/**
 * EMAIL_ALLOWLIST (comma-separated addresses or domains, e.g. "givezy.co.za, yehuda@example.com"):
 * when set, email goes only to those; anything else is logged and skipped. For the test site, so a
 * test checkout can never email a real donor. Leave unset on the live site.
 */
export function allowedAddress(address: string, allowlist: string | undefined): boolean {
  const rules = (allowlist ?? "").split(",").map((r) => r.trim().toLowerCase()).filter(Boolean);
  if (rules.length === 0) return true;
  const to = address.trim().toLowerCase();
  const domain = to.split("@")[1] ?? "";
  return rules.some((r) => (r.includes("@") ? r === to : r === domain));
}

function onlyAllowed(inner: EmailTransport, allowlist: string | undefined): EmailTransport {
  return {
    name: inner.name,
    async send(m) {
      if (!allowedAddress(m.to, allowlist)) {
        console.info(`[email] not on EMAIL_ALLOWLIST, skipped "${m.subject}" to ${maskEmail(m.to)}`);
        return "skipped";
      }
      return inner.send(m);
    },
  };
}

export function getEmailTransport(env: Record<string, string | undefined> = process.env): EmailTransport {
  const name = env.EMAIL_TRANSPORT ?? "console";
  const inner = name === "console" ? consoleTransport : name === "resend" ? resendTransport(env) : null;
  if (!inner) throw new EmailError(`Unknown EMAIL_TRANSPORT "${name}".`);
  return skippingErased(onlyAllowed(withHtml(inner, env.SITE_URL), env.EMAIL_ALLOWLIST));
}
