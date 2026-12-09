import { policyVersionLabel } from "@/lib/policy";
import type { Metadata } from "next";
import Link from "next/link";
import { DraftNotice, LegalRows, Section, SupportContact } from "@/components/legal";
import { legalConfig, show } from "@/config/legal";
import { platformConfig } from "@/config/platform";
import { providerNameForPolicy } from "@/lib/gateway/active";
import { assistantOn } from "@/config/assistant";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What Givezy collects, why, who sees it, how long we keep it, and your rights under POPIA.",
};

/**
 * POPIA notice (section 18). The wording is the "Givezy Privacy Policy, Terms and account deletion" doc of 09/12/2026,
 * checked against the code that day. DRAFT until Yosef signs it off (legalConfig.reviewedByLegal).
 */
export default function PrivacyPage() {
  const name = platformConfig.appName;
  const age = platformConfig.donor.minimumAge;
  const provider = providerNameForPolicy();
  // Givy sends a charity's questions and figures to Anthropic: named only while it is switched on (review 09/12/2026).
  const givy = assistantOn();
  const email = show(legalConfig.privacyEmail);
  return (
    <article className="space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl text-indigo">Privacy policy</h1>
        <p className="text-xs text-muted">Version of {policyVersionLabel(legalConfig.policyVersion)}</p>
        <DraftNotice />
      </div>

      <Section title="Who we are">
        <p>
          {name} is run by <strong>{show(legalConfig.companyName)}</strong>, registration number {show(legalConfig.registrationNumber)},{" "}
          {show(legalConfig.address)}, South Africa (&quot;{name}&quot;, &quot;we&quot;, &quot;us&quot;). This policy covers the {name} app, the
          website givezy.co.za and the emails we send.
        </p>
        <p>
          Under the Protection of Personal Information Act (POPIA) we are the responsible party for the personal information described
          here. You can reach our Information Officer at <SupportContact />.
        </p>
      </Section>

      <Section title="The short version">
        <ul className="list-disc space-y-1 pl-5">
          <li>We collect what we need to get your gift to the charity, send your confirmation and your s18A receipt, and run your account.</li>
          <li>We never see or store your card number. Our payment provider takes payment on its own secure page.</li>
          <li>We don&apos;t sell your information, show you ads, track you across other apps or websites, or use analytics tools.</li>
          <li>The charity you give to sees the details it needs to record your gift. It never sees your private labels.</li>
          <li>
            You can download your information, correct it or delete your account at any time, in the app or at{" "}
            <Link href="/delete-account" className="text-brand underline">givezy.co.za/delete-account</Link>.
          </li>
          <li>{name} is for people aged {age} and over.</li>
        </ul>
      </Section>

      <Section title="What we collect">
        <p><strong>When you give</strong></p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Your name (or your organisation&apos;s or trust&apos;s name and a contact person), email address, and, if you choose, your phone number, a
            message to the charity, and the name of someone you give in honour or memory of.
          </li>
          <li>The gift itself: amount, date, charity, whether it&apos;s monthly, and whether you asked to stay anonymous.</li>
          <li>
            If you ask for an s18A receipt: your SA ID number or your organisation&apos;s registration number, your income tax number, and your
            address. We work out your date of birth from your ID number, only for the charity&apos;s report to SARS.
          </li>
          <li>
            If you give monthly, or save a card for next time: a reference from our payment provider, the card type, its last four digits
            and its expiry date. Never the full card number or CVV.
          </li>
        </ul>
        <p><strong>When you have an account</strong></p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Your email address, used to sign you in with a one-time code.</li>
          <li>Your giving history, saved charities, and any giving you log yourself.</li>
          <li>Private labels you add to your gifts for your own records (for example &quot;Work giving&quot; or &quot;Family&quot;).</li>
          <li>Charity and {name} staff also set up an authenticator app for a second sign-in step.</li>
        </ul>
        <p><strong>When someone applies to list a charity</strong></p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            The charity&apos;s registration, PBO and s18A details, its bank account, supporting documents, the name, email and phone number of
            the person applying, and the email address of each team member.
          </li>
        </ul>
        <p><strong>Technical information</strong></p>
        <ul className="list-disc space-y-1 pl-5">
          <li>A sign-in cookie on the website, and a secure sign-in token stored on your phone, to keep you signed in.</li>
          <li>
            A scrambled form of your IP address, kept for about a day, to stop fraud and repeated attacks. When you sign in, give or send
            us a form on our website, a security check run by Cloudflare also sees your IP address and browser details, to tell people from automated
            attacks.
          </li>
          <li>
            Giving goals and reminders you set in the app stay on your phone and aren&apos;t sent to us. The app asks to send you notifications
            only if you turn on a reminder.
          </li>
        </ul>
        <p>We don&apos;t use advertising or tracking cookies, analytics tools, or your phone&apos;s location, contacts, camera or photos.</p>
        <p>
          <strong>What you have to give us.</strong> Your name and email are needed to give and to have an account: without them we can&apos;t
          process a gift. Your phone number, message and labels are optional. The s18A details are needed only if you want an s18A
          receipt, because the Income Tax Act (section 18A) and SARS&apos;s rules require them on the receipt.
        </p>
      </Section>

      <Section title="Where we get it">
        <p>Mostly from you. We also get information from:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><strong>Our payment provider</strong>, confirming that your payment went through, or was refunded.</li>
          <li>
            <strong>Charities</strong>, when a charity records a gift you gave it outside {name} (for example by EFT), or adds its own
            supporters&apos; contact details to its donor list on {name}, so that all its gifts and receipts are in one place. For a gift it
            records, a charity may also enter the ID and tax numbers your s18A receipt needs.
          </li>
        </ul>
      </Section>

      <Section title="Why we use it">
        <LegalRows
          rows={[
            { title: "Take your gift to the charity and send your confirmation", body: "To carry out what you asked for." },
            { title: "Issue s18A receipts on the charity's behalf and keep tax records", body: "Tax law requires it." },
            { title: "Run your account: history, labels, monthly donations, saved card", body: "To carry out what you asked for, and your consent for labels." },
            { title: "Pass on thank-yous, news and appeals from charities you gave to", body: "The charity's relationship with you as its donor. You can stop them at any time." },
            { title: "Check charities before they're listed", body: "Our legitimate interest in keeping donors safe, and the law." },
            { title: "Prevent fraud, misuse and security attacks", body: "Our legitimate interest, and the law." },
            { title: "Answer your questions and requests", body: "To carry out what you asked for." },
          ]}
        />
        <p>We don&apos;t use your information for anything else without telling you first, and asking your consent where the law requires it.</p>
      </Section>

      <Section title="Information about your beliefs">
        <p>
          A private label you put on a gift could show your religious or philosophical beliefs, which POPIA treats as special personal
          information. Labels are optional. We keep them only because you choose to add them, for your own records, with your consent.
          Only you can see them: not the charity, not other donors, and not {name} staff in the normal course of running the service.
          Deleting a label, or your account, removes it.
        </p>
      </Section>

      <Section title="Who we share it with">
        <LegalRows
          rows={[
            {
              title: "The charity you give to",
              body: "Your name, contact details and address, the gift, your message, anyone you gave in honour or memory of, and whether you asked for an s18A receipt.",
              note: "So it can record and thank you for your gift.",
            },
            { title: `${provider} (our payment provider)`, body: "What it needs to take your payment and any refund.", note: "To process payments." },
            { title: "Supabase (database hosting, Frankfurt, Germany)", body: `Everything stored in ${name}.`, note: "To store it securely." },
            { title: "Vercel (website and app servers, Frankfurt, Germany)", body: "Information passing through the website and app.", note: "To run the service." },
            { title: "Resend (email, Ireland)", body: "Your email address and the email we send you.", note: "To send confirmations, receipts and sign-in codes." },
            { title: "Expo (app updates)", body: "Basic technical details of your phone, and its IP address, when the app checks for an update.", note: "To keep the app up to date." },
            { title: "Cloudflare (security check)", body: "Your IP address and browser details when you sign in, give or send us a form on our website.", note: "To stop automated attacks and fraud." },
            ...(givy
              ? [{ title: "Anthropic (Givy, the helper in charity dashboards, United States)", body: "Questions a charity's team asks Givy, and the charity's own figures from Givezy, which can include donors' details.", note: "To answer the charity team's questions." }]
              : []),
            { title: "YouTube or Vimeo (charity videos)", body: "Your IP address and browser details, only if you press play on a charity's video.", note: "To play the video." },
            { title: "SARS, and others where the law requires it", body: "What the law requires.", note: "To comply with the law." },
          ]}
        />
        <p>
          <strong>What the charity doesn&apos;t see:</strong> your private labels, your saved card, or your ID or tax number on {name}. The one
          exception is the law: a charity that gives s18A receipts must report each receipt to SARS with the donor&apos;s name, ID or
          registration number and address, so the charity&apos;s owner, admin and finance team can download those details for that purpose
          only. Choosing &quot;anonymous&quot; hides your name from public pages, not from the charity.
        </p>
        <p>
          Every service provider above may use your information only to provide its service to us, under a written agreement that
          requires it to protect your information at least as well as this policy does.
        </p>
        <p>If {name} is ever sold or merged, your information would pass to the new owner, who would have to keep to this policy. We&apos;d tell you first.</p>
      </Section>

      <Section title="Information stored outside South Africa">
        <p>
          Our database and servers are in Germany, and our email provider in Ireland. Both are covered by the European Union&apos;s data
          protection law (GDPR), which gives protection substantially similar to POPIA, and our agreements with these providers require
          them to protect your information. Cloudflare&apos;s security check, Expo&apos;s app updates{givy ? ", Givy in charity dashboards" : ""} and, only if you play a
          charity&apos;s video, YouTube or Vimeo may handle your IP address and basic device details in other countries, including the United States, under
          agreements that require them to protect it. These safeguards meet section 72 of POPIA.
        </p>
      </Section>

      <Section title="What we never do">
        <ul className="list-disc space-y-1 pl-5">
          <li>Sell, rent or trade your information.</li>
          <li>Show ads, or share your information with advertisers or data brokers.</li>
          <li>Track you across other companies&apos; apps or websites.</li>
          <li>Send you {name}&apos;s own marketing. We only email you about your gifts, your account, and messages from charities you gave to.</li>
        </ul>
      </Section>

      <Section title="Messages from charities">
        <p>
          A charity you gave to can send you thank-yous, news and appeals through {name}, at most one a week from each charity. Every
          message has a link to stop them. You can also say no when you give, or stop a charity&apos;s messages from any of its messages in
          the app. Stopping them doesn&apos;t affect your gift confirmations or receipts.
        </p>
      </Section>

      <Section title="How we protect it">
        <ul className="list-disc space-y-1 pl-5">
          <li>Everything travels encrypted (HTTPS).</li>
          <li>ID numbers, tax numbers and bank account numbers are encrypted in our database.</li>
          <li>Card details are entered on the payment provider&apos;s page and never reach us.</li>
          <li>Only people who need it can see it. Charity and {name} staff need a second sign-in step, and each charity sees only its own donors.</li>
          <li>If your information is ever accessed without permission, we&apos;ll tell you and the Information Regulator as soon as reasonably possible, as POPIA requires.</li>
        </ul>
      </Section>

      <Section title="How long we keep it">
        <LegalRows
          rows={[
            { title: "Your account, labels and saved card", body: "Until you delete your account." },
            { title: "Gift and s18A receipt records", body: "As long as tax law requires: at least five years from the end of the tax year they belong to, or longer if SARS is auditing them." },
            { title: "Scrambled IP addresses", body: "About a day." },
            { title: "Charity application documents", body: "While the charity is listed, then as long as the law requires." },
            { title: "Backups", body: "Overwritten within 30 days." },
          ]}
        />
        <p>When we no longer need information, we delete it or remove anything that identifies you.</p>
      </Section>

      <Section title="Your rights">
        <p>You can:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            ask what information we hold about you, and get a copy (signed-in donors can download it from{" "}
            <Link href="/account/data" className="text-brand underline">Your information</Link> in their account);
          </li>
          <li>ask us to correct it, or delete it;</li>
          <li>object to how we use it, or withdraw your consent (this doesn&apos;t affect what we did before);</li>
          <li>stop messages from charities at any time;</li>
          <li>
            complain to the <strong>Information Regulator</strong> (inforegulator.org.za) if you&apos;re unhappy with how we handled your
            information. We&apos;d appreciate the chance to fix it first.
          </li>
        </ul>
        <p>
          To use any of these rights, use <Link href="/account/data" className="text-brand underline">Your information</Link> in your account,
          or email {email}. We may ask you to confirm who you are, and we&apos;ll reply within 30 days.
        </p>
      </Section>

      <Section title="Deleting your account">
        <p>
          In the app (Account, then Delete my account), deleting your account happens straight away. Without the app, ask from Your
          information on the website, or email or WhatsApp us, following the steps at{" "}
          <Link href="/delete-account" className="text-brand underline">givezy.co.za/delete-account</Link>. We aim to reply within 5 working
          days, and finish within 30 days. Any monthly donations are cancelled and your saved card is removed. We keep only the gift and s18A
          receipt records tax law requires, for as long as it requires them, and use them for nothing else.
        </p>
      </Section>

      <Section title="Age">
        <p>
          You must be {age} or older to give or to open an account. We don&apos;t knowingly collect information about children. If you think a
          child has given us their details, email us and we&apos;ll delete them.
        </p>
      </Section>

      <Section title="Changes to this policy">
        <p>
          If we change this policy, we&apos;ll update the version date at the top. If the change is important, we&apos;ll tell you by email or in
          the app, and ask you to agree again the next time you use your account.
        </p>
      </Section>

      <Section title="Contact us">
        <p>{show(legalConfig.companyName)}, {show(legalConfig.address)}</p>
        <p><SupportContact /></p>
      </Section>
    </article>
  );
}
