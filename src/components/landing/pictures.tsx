import Image from "next/image";
import { Icon, type IconName } from "@/components/marketing";
import { platformConfig } from "@/config/platform";
import { nextDayOfMonth, taxYearFor } from "@/lib/dates";
import { NextGiftDate } from "./next-gift-date";
import { ThisTaxYear } from "./this-tax-year";

/**
 * Sample pictures for the public pages (home, For donors, For charities), drawn in the Givezy look. Every one is a
 * labelled sample: made-up figures and no real charity names. Decoration for sighted visitors, with a short caption
 * for screen readers.
 */

function SampleTag() {
  return <span className="shrink-0 rounded-full bg-honey-soft px-2.5 py-1 text-[12px] font-semibold text-brand">Sample</span>;
}

/** A phone frame, for app pictures. */
function Phone({ children, caption, className = "" }: { children: React.ReactNode; caption: string; className?: string }) {
  return (
    <figure className={`relative mx-auto w-full max-w-[22rem] ${className}`}>
      <div className="rounded-[2.5rem] border-[10px] border-navy bg-white p-5 shadow-[0_40px_80px_rgba(14,27,61,0.18)]">{children}</div>
      <figcaption className="sr-only">{caption}</figcaption>
    </figure>
  );
}

/** A white card on a soft splash, for website pictures. */
function Panel({ children, caption, className = "" }: { children: React.ReactNode; caption: string; className?: string }) {
  return (
    <figure className={`relative mx-auto w-full max-w-[26rem] ${className}`}>
      <div className="rounded-[1.75rem] border-[1.5px] border-border bg-white p-6 shadow-[0_40px_80px_rgba(14,27,61,0.12)]">{children}</div>
      <figcaption className="sr-only">{caption}</figcaption>
    </figure>
  );
}

/**
 * The giver's picture: the Givezy app's own Home screen, a real picture of the app with its sample data (27/11/2026,
 * Yehuda: the drawn phone still looked like the old app). Taken at three times phone size (1170 × 2112) from the app's
 * browser preview, so it is sharp on a phone. 390 × 704 (a 16:9 phone) shows the two top cards whole above the tab bar,
 * never a card cut in half (30/11/2026). Retake it when the app's Home changes: export the app for the web, open Home
 * (welcome already seen), screenshot at 390 × 704 with deviceScaleFactor 3, save as WebP with a new version number.
 * Served as it is (`unoptimized`), like the other landing screens (gift-story.tsx): sharp, and no paid image resizing.
 * v3 (07/12/2026, Yehuda): retaken without the old drawn people, which the app's Home no longer shows.
 * Served at 900 × 1625 (08/12/2026, speed check): it never shows wider than 284 on screen, so 900 is still more than three
 * times sharp, and 62 KB instead of 92 KB. Make it from the 1170-wide take (app-home-v3.webp): 900 wide, WebP quality 85.
 */
/** `first`: the picture at the top of the page (For donors), loaded straight away so it shows within 2.5 seconds on a
 *  phone (speed check, 08/12/2026); lower down (the home page) it waits until it is nearly on screen. */
export function PhonePicture({ first = false }: { first?: boolean }) {
  return (
    <div className="relative">
      <span aria-hidden className="absolute -left-4 top-10 -z-10 h-40 w-40 rounded-full bg-peach sm:-left-8" />
      <span aria-hidden className="absolute -right-2 bottom-6 -z-10 h-24 w-24 rounded-full bg-honey sm:-right-6" />
      <figure className="relative mx-auto w-full max-w-[20rem]">
        {/* A thin white edge inside the frame, so the rounded corners never cut into the app's bottom bar. */}
        <div className="overflow-hidden rounded-[2.75rem] border-[10px] border-navy bg-white p-2 shadow-[0_40px_80px_rgba(14,27,61,0.18)]">
          <Image
            src="/home/app-home-v3-900.webp"
            alt="The Givezy app's Home screen, with sample data: give again to a charity you gave to, and a giving goal ring for the tax year."
            width={900}
            height={1625}
            unoptimized
            loading={first ? "eager" : "lazy"}
            fetchPriority={first ? "high" : "auto"}
            className="block h-auto w-full rounded-[1.75rem]"
          />
        </div>
        <figcaption className="mt-3 flex justify-center"><SampleTag /></figcaption>
      </figure>
    </div>
  );
}

const needs: { icon: IconName; text: string }[] = [
  { icon: "heart", text: "3 new donors to thank" },
  { icon: "receipt", text: "2 donors need to add s18A details" },
  { icon: "repeat", text: "1 monthly card was declined" },
];

/** The charity's picture: a sample "Needs you this week" card from the dashboard. */
export function DashboardPicture() {
  return (
    <div className="relative">
      <span aria-hidden className="absolute -right-2 -top-8 -z-10 h-36 w-36 rounded-full bg-brand sm:-right-8" />
      <span aria-hidden className="absolute -bottom-6 left-6 -z-10 h-20 w-20 rounded-full bg-peach" />
      <Panel caption="A sample of the charity dashboard on Givezy." className="max-w-[28rem]">
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-[1.25rem] font-bold">Needs you this week</p>
          <SampleTag />
        </div>
        <ul className="mt-4 flex flex-col gap-2.5">
          {needs.map((n) => (
            <li key={n.text} className="flex items-center gap-3 rounded-[1rem] bg-honey-soft px-4 py-3">
              <Icon name={n.icon} className="shrink-0 stroke-brand" size={20} />
              <span className="min-w-0 flex-1 text-[15px] font-semibold">{n.text}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex items-center justify-between gap-3 rounded-[1rem] border-[1.5px] border-border px-4 py-3">
          <span className="text-[14px] text-muted">s18A receipts for <ThisTaxYear built={taxYearFor(new Date()) - 1} ago={1} /></span>
          <span className="text-[14px] font-bold text-success">Ready to approve</span>
        </div>
      </Panel>
    </div>
  );
}

/** A monthly gift in the donor's account, with Pause and Cancel ("Cancel" everywhere for ending one, Yehuda 26/11/2026). */
export function MonthlyPicture() {
  return (
    <div className="relative">
      <span aria-hidden className="absolute -left-4 -top-6 -z-10 h-32 w-32 rounded-full bg-honey sm:-left-10" />
      <Panel caption="A sample monthly donation in a donor's account, with Pause and Cancel.">
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-[1.25rem] font-bold">Monthly donation</p>
          <SampleTag />
        </div>
        <div className="mt-4 flex items-center gap-3">
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand font-display text-[1rem] font-bold text-white">SK</span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[15px] font-semibold">A soup kitchen</span>
            <span className="text-[13px] text-muted">Every month on the 3rd</span>
          </span>
          <span className="font-display text-[1.375rem] font-extrabold">R180</span>
        </div>
        <p className="mt-4 flex items-center gap-2 rounded-[1rem] bg-success-soft px-4 py-2.5 text-[14px] font-semibold text-success">
          <Icon name="check" className="stroke-success" size={18} />
          <span>Running. Next gift <NextGiftDate day={3} built={nextDayOfMonth(new Date(), 3)} /></span>
        </p>
        <div aria-hidden className="mt-4 grid grid-cols-2 gap-2.5">
          <span className="flex min-h-11 items-center justify-center rounded-[1.125rem] border-2 border-border text-[15px] font-bold">Pause</span>
          <span className="flex min-h-11 items-center justify-center rounded-[1.125rem] border-2 border-border text-[15px] font-bold">Cancel</span>
        </div>
      </Panel>
    </div>
  );
}

/** A gift given in someone's name, or anonymously. */
export function TributePicture() {
  return (
    <div className="relative">
      <span aria-hidden className="absolute -right-2 -top-6 -z-10 h-28 w-28 rounded-full bg-peach sm:-right-8" />
      <Panel caption="A sample of giving in someone's name, or anonymously.">
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-[1.25rem] font-bold">Who is it for?</p>
          <SampleTag />
        </div>
        <div aria-hidden className="mt-4 flex flex-wrap gap-2">
          <span className="rounded-full bg-brand px-4 py-2 text-[14px] font-bold text-white">In memory of</span>
          <span className="rounded-full border-2 border-border px-4 py-1.5 text-[14px] font-bold">In honour of</span>
        </div>
        <p className="mt-4 rounded-[1rem] border-[1.5px] border-brand bg-white px-4 py-3 text-[15px] font-semibold">A name you choose</p>
        <p className="mt-4 flex items-center gap-3 text-[15px]">
          <span aria-hidden className="relative h-6 w-11 shrink-0 rounded-full bg-brand"><span className="absolute right-0.5 top-0.5 h-5 w-5 rounded-full bg-white" /></span>
          Give anonymously
        </p>
        <p className="mt-2 text-[13px] text-muted">Your name won&apos;t show on public pages or live totals.</p>
      </Panel>
    </div>
  );
}

/** An s18A receipt, as a donor sees it in their account. */
export function ReceiptPicture() {
  return (
    <div className="relative">
      <span aria-hidden className="absolute -left-4 bottom-4 -z-10 h-36 w-36 rounded-full bg-honey sm:-left-10" />
      <span aria-hidden className="absolute -right-2 -top-4 -z-10 h-14 w-14 rounded-full bg-coral sm:-right-6" />
      <Panel caption="A sample s18A receipt in a donor's account.">
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-[1.25rem] font-bold">s18A receipt</p>
          <SampleTag />
        </div>
        <p className="mt-1 text-[13px] text-muted">Tax year <ThisTaxYear built={taxYearFor(new Date()) - 1} ago={1} as="span" /></p>
        <ul className="mt-4 flex flex-col text-[14px]">
          <li className="flex justify-between border-b border-border py-2"><span>A school charity</span><span className="font-bold">R1 250</span></li>
          <li className="flex justify-between border-b border-border py-2"><span>A food parcel charity</span><span className="font-bold">R2 160</span></li>
        </ul>
        <p className="mt-4 flex items-center gap-2 text-[14px] font-semibold">
          <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-success-soft"><Icon name="check" className="stroke-success" size={16} /></span>
          One receipt from each charity, once a year
        </p>
        <span aria-hidden className="mt-4 flex min-h-11 items-center justify-center gap-2 rounded-[1.125rem] bg-brand text-[15px] font-bold text-white">
          <Icon name="download" className="stroke-white" size={18} />
          Download
        </span>
      </Panel>
    </div>
  );
}

/** The payment provider's secure page, as a donor sees the hand-over. */
export function SecurePagePicture() {
  return (
    <div className="relative">
      <Panel caption="A sample of the payment provider's secure card page.">
        <div className="flex items-center gap-2 rounded-full bg-honey-soft px-4 py-2 text-[13px] text-muted">
          <Icon name="lock" className="shrink-0 stroke-success" size={16} />
          {/* Short enough to fit a 375px phone whole (design review 08/12/2026: it was cut off). */}
          <span className="truncate">Secure payment page</span>
        </div>
        <div aria-hidden className="mt-5 flex flex-col gap-2.5">
          <span className="h-11 rounded-[1rem] border-[1.5px] border-border" />
          <span className="grid grid-cols-2 gap-2.5"><span className="h-11 rounded-[1rem] border-[1.5px] border-border" /><span className="h-11 rounded-[1rem] border-[1.5px] border-border" /></span>
        </div>
        <p className="mt-5 text-[14px] leading-relaxed text-muted">Your card is typed here, not on {platformConfig.appName}. We only hear back that the gift went through.</p>
      </Panel>
    </div>
  );
}

/** A charity's badges: checked, and whether it issues s18A receipts. */
export function CheckedPicture() {
  return (
    <div className="relative">
      <span aria-hidden className="absolute -left-2 -top-6 -z-10 h-28 w-28 rounded-full bg-brand sm:-left-8" />
      <span aria-hidden className="absolute -bottom-4 right-8 -z-10 h-16 w-16 rounded-full bg-peach" />
      <Panel caption="A sample charity card with its Verified and s18A badges.">
        {/* The cover holds the kitchen's cause object (design review 08/12/2026: it was an empty peach block). */}
        <div aria-hidden className="flex h-24 items-center justify-end overflow-hidden rounded-[1.25rem] bg-peach pr-4">
          <Image src="/causes/food-and-welfare.webp" alt="" width={600} height={600} sizes="96px" className="h-24 w-24 object-contain" />
        </div>
        <div className="-mt-7 ml-4 flex h-14 w-14 items-center justify-center rounded-2xl border-4 border-white bg-brand font-display text-[1rem] font-bold text-white">CK</div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="font-display text-[1.25rem] font-bold">A community kitchen</p>
          <SampleTag />
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[13px] font-semibold">
          <span className="rounded-full bg-brand-soft px-3 py-1 text-brand">Verified</span>
          <span className="flex items-center gap-1 rounded-full border-[1.5px] border-sage px-3 py-1 text-success">
            <Icon name="check" className="stroke-success" size={14} />
            s18A receipts
          </span>
        </div>
      </Panel>
    </div>
  );
}

/** The app's goal ring for the tax year. */
export function GoalPicture() {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative">
      <span aria-hidden className="absolute -right-2 top-10 -z-10 h-40 w-40 rounded-full bg-honey sm:-right-10" />
      <span aria-hidden className="absolute -left-2 bottom-10 -z-10 h-16 w-16 rounded-full bg-coral sm:-left-6" />
      <Phone caption="A sample giving goal in the Givezy app.">
        <div className="flex items-center justify-between">
          <p className="font-display text-[1.25rem] font-bold">Your goal</p>
          <SampleTag />
        </div>
        <div className="mt-4 flex flex-col items-center gap-2">
          <svg aria-hidden viewBox="0 0 128 128" width="150" height="150">
            <circle cx="64" cy="64" r={r} fill="none" stroke="var(--border)" strokeWidth="14" />
            <circle cx="64" cy="64" r={r} fill="none" stroke="var(--coral)" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${c * 0.62} ${c}`} transform="rotate(-90 64 64)" />
          </svg>
          <p className="font-display text-[1.75rem] font-extrabold leading-none">R3 100</p>
          <p className="text-[13px] text-muted">of R5 000 this tax year</p>
        </div>
        <ul className="mt-4 flex flex-wrap justify-center gap-2 text-[13px] font-semibold">
          <li className="rounded-full bg-honey-soft px-3 py-1.5">Food and welfare</li>
          <li className="rounded-full bg-honey-soft px-3 py-1.5">Education</li>
        </ul>
      </Phone>
    </div>
  );
}

/** A charity's update with a thank-you, as a donor sees it. */
export function UpdatePicture() {
  return (
    <div className="relative">
      <span aria-hidden className="absolute -left-2 -top-6 -z-10 h-24 w-24 rounded-full bg-peach sm:-left-8" />
      <Panel caption="A sample update from a charity, with a video and a campaign goal.">
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-[1.25rem] font-bold">News from your charities</p>
          <SampleTag />
        </div>
        <div aria-hidden className="relative mt-4 flex h-32 items-center justify-center rounded-[1.25rem] bg-brand">
          <span className="absolute -right-4 -top-4 h-16 w-16 rounded-full border-[8px] border-white/20" />
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white">
            <svg viewBox="0 0 24 24" width="20" height="20" className="fill-brand"><path d="M8 5v14l11-7z" /></svg>
          </span>
        </div>
        <p className="mt-3 text-[15px] font-semibold">The new classroom is open</p>
        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-border" aria-hidden><div className="h-2.5 w-[68%] rounded-full bg-sage" /></div>
        <p className="mt-2 flex justify-between text-[13px]"><span className="font-bold">R34 000</span><span className="text-muted">of R50 000</span></p>
      </Panel>
    </div>
  );
}

/** The charity's getting-started list. */
export function ChecklistPicture() {
  const steps = [
    { text: "Add your logo and a cover photo", done: true },
    { text: "Tell donors what you do", done: true },
    { text: "Write your thank-you note", done: false },
    { text: "Bank details saved and checked", done: false },
  ];
  return (
    <div className="relative">
      <span aria-hidden className="absolute -right-2 -top-6 -z-10 h-28 w-28 rounded-full bg-honey sm:-right-8" />
      <Panel caption="A sample of the getting started list in the charity dashboard.">
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-[1.25rem] font-bold">Getting started</p>
          <SampleTag />
        </div>
        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-border" aria-hidden><div className="h-2.5 w-1/2 rounded-full bg-brand" /></div>
        <ul className="mt-4 flex flex-col gap-2.5">
          {steps.map((s) => (
            <li key={s.text} className="flex items-center gap-3 text-[15px]">
              <span aria-hidden className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${s.done ? "bg-success-soft" : "border-2 border-border"}`}>
                {s.done ? <Icon name="check" className="stroke-success" size={16} /> : null}
              </span>
              <span className={s.done ? "text-muted line-through" : "font-semibold"}>{s.text}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
