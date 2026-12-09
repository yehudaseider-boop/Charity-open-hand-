import { policyVersionLabel } from "@/lib/policy";
import type { Metadata } from "next";
import Link from "next/link";
import { DraftNotice, Section, SupportContact } from "@/components/legal";
import { legalConfig, show } from "@/config/legal";
import { platformConfig } from "@/config/platform";
import { formatRand } from "@/lib/money";

export const metadata: Metadata = {
  title: "Terms",
  description: "The terms for giving through Givezy, monthly donations, refunds, s18A receipts and listing a charity.",
};

/**
 * Terms of use for donors and charities. The wording is the "Givezy Privacy Policy, Terms and account deletion" doc of
 * 09/12/2026, checked against the code that day. Parts in bold are the ones the Consumer Protection Act (s49) asks us to
 * point out. DRAFT until Yosef signs it off (legalConfig.reviewedByLegal).
 */
export default function TermsPage() {
  const name = platformConfig.appName;
  const age = platformConfig.donor.minimumAge;
  return (
    <article className="space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl text-indigo">Terms of use</h1>
        <p className="text-xs text-muted">Version of {policyVersionLabel(legalConfig.policyVersion)}</p>
        <DraftNotice />
      </div>

      <Section title="About these terms">
        <p>
          These terms apply when you use the {name} app or givezy.co.za. By giving, opening an account or listing a charity, you agree to
          them and to our <Link href="/privacy" className="text-brand underline">Privacy policy</Link>. If you don&apos;t agree, please don&apos;t
          use {name}.
        </p>
        <p>
          <strong>Please read the parts in bold carefully.</strong> They limit our responsibility or place risk on you, and the Consumer
          Protection Act asks us to point them out.
        </p>
      </Section>

      <Section title="Who we are">
        <ul className="list-disc space-y-1 pl-5">
          <li><strong>{show(legalConfig.companyName)}</strong>, a private company registered in South Africa, registration number {show(legalConfig.registrationNumber)}</li>
          <li>Registered and physical address, and address for legal service of documents: {show(legalConfig.address)}, South Africa</li>
          <li><SupportContact /> · Website: givezy.co.za</li>
          {legalConfig.directors.length ? <li>Directors: {legalConfig.directors.join(" and ")}</li> : null}
          <li>{name} doesn&apos;t belong to any self-regulatory body or follow an industry code of conduct.</li>
        </ul>
      </Section>

      <Section title={`What ${name} is`}>
        <p>
          {name} connects donors with registered South African charities. {name} is a company, not a charity, and we don&apos;t hold your
          gift: our payment provider pays it into the charity&apos;s own account, less the provider&apos;s card charge unless you choose to cover it.
        </p>
      </Section>

      <Section title="Your account">
        <ul className="list-disc space-y-1 pl-5">
          <li>You can give without an account. To give, or to have an account, you must be {age} or older.</li>
          <li>The details you give must be true and up to date. If you give on behalf of an organisation, you confirm you&apos;re allowed to.</li>
          <li>You sign in with a one-time code sent to your email. Keep your email account secure, and tell us at once if you think someone else has used your {name} account.</li>
          <li>You can delete your account at any time (see the <Link href="/privacy" className="text-brand underline">Privacy policy</Link>).</li>
        </ul>
      </Section>

      <Section title="Giving">
        <ul className="list-disc space-y-1 pl-5">
          <li>You choose the charity and the amount. The minimum gift is {formatRand(platformConfig.minDonationCents)}.</li>
          <li>
            You pay on our payment provider&apos;s own secure page. {name} never sees or stores your card number, and the app never asks
            for your card details.
          </li>
          <li>Before you pay, you see the full amount, including the card charge if you choose to cover it. {name} adds no fee of its own to your gift.</li>
          {platformConfig.contributionsOpen ? (
            <li>You may add a separate contribution to {name} (minimum {formatRand(platformConfig.minContributionCents)}). It is optional, is not a gift to the charity, and does not appear on any s18A receipt.</li>
          ) : null}
          <li>
            You can pay with the methods shown on the payment page. Once your payment is confirmed, the gift belongs to the charity. We email
            you a confirmation, and every gift stays in your giving history for as long as you keep your account (a gift made without
            signing in joins it when you sign in with the same email).
          </li>
        </ul>
      </Section>

      <Section title="Monthly donations">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            A monthly donation is charged at 08:00 to the card you gave with, or the new card you put in, on the same day of the month as
            your first gift (or the month&apos;s last day, if the month is shorter), until you stop it.
          </li>
          <li>
            You can pause, resume or cancel a monthly donation at any time in the app or on the website, and put in a new card on the
            website. Pause or cancel it before 08:00 on the charge day to avoid that month&apos;s charge.
          </li>
          <li>If your bank turns a charge down, we try again a day later and then three days after that. If your bank turns down all three tries, we stop that monthly donation and let you know.</li>
          <li>If a charity stops taking donations, we pause your monthly donation to it and let you know.</li>
          <li>Deleting your account stops all your monthly donations.</li>
        </ul>
      </Section>

      <Section title="Mistakes and refunds">
        <ul className="list-disc space-y-1 pl-5">
          <li>Gifts to charities are generally final.</li>
          <li>
            If something went wrong (you were charged twice, the amount was wrong, or you didn&apos;t make the gift), contact us within 30 days
            at {show(legalConfig.supportEmail)}. We&apos;ll look into it with the charity and the payment provider, and where the gift was a
            mistake we&apos;ll arrange for it to be refunded to the card you used.
          </li>
          <li>If your card was used without your permission, also contact your bank.</li>
        </ul>
      </Section>

      <Section title="s18A receipts">
        <p>
          If a charity is approved by SARS under section 18A and has signed a receipting mandate with us, you get one s18A receipt a year
          from that charity, sent through {name} after the tax year ends, for gifts where you asked for one and gave the details SARS
          requires (including your income tax number). It covers only your gifts to that charity.{" "}
          <strong>Whether you can claim a deduction, and how much, is between you and SARS. We don&apos;t give tax advice.</strong>
        </p>
      </Section>

      <Section title={`Charities on ${name}`}>
        <p>
          We check each charity&apos;s registration documents and bank details before it&apos;s listed.{" "}
          <strong>We don&apos;t guarantee how a charity uses your gift: that&apos;s the charity&apos;s responsibility.</strong> If you have a concern
          about a charity, tell us and we&apos;ll look into it. Charities that list on {name} agree to these terms, and those that give s18A
          receipts also sign a receipting mandate with us.
        </p>
        <p><strong>If you list a charity</strong>, you confirm that:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>you are allowed to act for it, and its information and documents are true;</li>
          <li>it will use gifts for the purposes it describes, and tell us at once if its registration, PBO or s18A status changes;</li>
          <li>it will use donors&apos; information only to record gifts, thank donors and send them its news, keep it secure as POPIA requires, and never sell or share it;</li>
          <li>it is responsible for any donor information it downloads from its dashboard.</li>
        </ul>
        <p>We may suspend or remove a charity that breaks these terms.</p>
      </Section>

      <Section title={`Using ${name} fairly`}>
        <p>You may not:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>use {name} for fraud, money laundering, or with money or cards that aren&apos;t yours to use;</li>
          <li>pretend to be someone else, or a charity you don&apos;t represent;</li>
          <li>copy, scrape or resell {name}&apos;s content or data, or try to get around its security;</li>
          <li>use {name} in any way that breaks the law or harms others.</li>
        </ul>
        <p>We may suspend or close an account that breaks these terms. Where we reasonably can, we&apos;ll tell you why first.</p>
      </Section>

      <Section title="The app and our content">
        <p>
          {show(legalConfig.companyName)} owns the {name} name, logo, characters, app and website. We give you a personal, non-transferable
          licence to use the app on devices you own or control, only to use {name} as these terms allow. Charities own their own names,
          logos and stories.
        </p>
      </Section>

      <Section title="Availability">
        <p>We work to keep {name} running smoothly, but it may sometimes be unavailable for maintenance or for reasons outside our control.</p>
      </Section>

      <Section title="Our responsibility to you">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>
              To the extent the law allows, {name} is not responsible for: how a charity uses a gift; a charity&apos;s statements or s18A
              status; delays or failures caused by banks, the payment provider, or events outside our reasonable control; or indirect loss.
            </strong>
          </li>
          <li><strong>Where we are responsible, our total liability to you is limited to the amount of the gift in question.</strong></li>
          <li>
            Nothing in these terms limits our responsibility for gross negligence or fraud, or takes away your rights under the Consumer
            Protection Act, the Electronic Communications and Transactions Act or any other law that can&apos;t be excluded.
          </li>
        </ul>
      </Section>

      <Section title="Apple and Google">
        <p>If you downloaded the app from the Apple App Store or Google Play:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            These terms are between you and {name} only, not Apple or Google. {name}, not Apple or Google, is responsible for the app and its
            content, its maintenance and support, and any claim about it (including product liability, legal compliance, consumer
            protection, privacy or intellectual property claims).
          </li>
          <li>Apple and Google have no duty to provide maintenance or support for the app.</li>
          <li>
            If the app fails to meet any warranty that applies, you may tell Apple, and Apple may refund the price you paid for the app (the
            app is free). To the extent the law allows, Apple has no other warranty obligation about the app.
          </li>
          <li>You confirm you are not in a country under a US government embargo, and not on any US government list of prohibited or restricted parties.</li>
          <li>You must also follow the terms of the store and of your mobile network.</li>
          <li>Apple and its subsidiaries are third-party beneficiaries of these terms and may enforce them against you.</li>
        </ul>
      </Section>

      <Section title="Complaints">
        <p>
          If something isn&apos;t right, contact us at <SupportContact />. We&apos;ll reply within 5 working days. If we can&apos;t resolve it, you may
          contact the Consumer Goods and Services Ombud or the National Consumer Commission.
        </p>
      </Section>

      <Section title="Changes to these terms">
        <p>
          We may update these terms. We&apos;ll change the version date at the top, and for important changes we&apos;ll tell you by email or in
          the app and ask you to agree again the next time you use your account.
        </p>
      </Section>

      <Section title="Law">
        <p>South African law applies to these terms, and South African courts may hear any dispute about them.</p>
      </Section>
    </article>
  );
}
