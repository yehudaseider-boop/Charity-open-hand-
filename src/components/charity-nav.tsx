"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { donorJourneysHref, inDonorJourneys } from "@/lib/charity/donor-journey-tabs";
import { menuPageLabel } from "@/lib/charity/menu-label";

/** The menu's one item for the "Keep in touch" area (named "Donor journeys" until 02/12/2026: the menu, the page and a tab
 * shared that name); it opens the first of the area's pages this person can use. */
const DONOR_JOURNEYS = "#donor-journeys";

/** The dashboard's pages, grouped the way a charity thinks about them. */
const groups = [
  {
    title: "Giving",
    tabs: [
      { href: "", label: "Overview", exact: true },
      { href: "/donations", label: "Donations" },
      { href: "/monthly", label: "Monthly donations" },
      { href: "/campaigns", label: "Campaigns" },
      { href: "/receipts", label: "s18A receipts" },
      { href: "/report", label: "Annual report" },
    ],
  },
  {
    title: "People",
    tabs: [
      { href: "/donors", label: "Donors" },
      // Keeping donors, thanking, journeys and emails under one item, with tabs on each page (23/11/2026).
      { href: DONOR_JOURNEYS, label: "Keep in touch" },
      { href: "/team", label: "Team" },
      { href: "/activity", label: "Activity" },
    ],
  },
  {
    title: "Your page",
    tabs: [
      { href: "/profile", label: "Public profile" },
      { href: "/updates", label: "Photos and updates" },
    ],
  },
  {
    title: "Set-up",
    tabs: [{ href: "/application", label: "Application" }],
  },
];

/**
 * The dashboard's pages: a grouped list down the side on a laptop; on a phone and tablet, a "Menu" button that opens
 * the same grouped list (02/12/2026, unslop review: a sideways row of 14 buttons had to be swiped to find a page).
 * The page you're on is marked (aria-current) the same way in both.
 */
export function CharityNav({ id, base: baseOverride, hidden = [] }: { id: string; base?: string; hidden?: string[] }) {
  const pathname = usePathname();
  // Open on the page it was opened on: moving to another page closes it, with no effect needed.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const base = baseOverride ?? `/charity-admin/${id}`;
  const isActive = (t: { href: string; exact?: boolean }) => {
    if (t.href === DONOR_JOURNEYS) return pathname.startsWith(`${base}/`) && inDonorJourneys(pathname.slice(base.length));
    const href = `${base}${t.href}`;
    return t.exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  };
  // The area's item opens its first page this person can use, and is left out when they can use none of them.
  const areaHref = donorJourneysHref(hidden);
  const shown = (tabs: { href: string; label: string; exact?: boolean }[]) =>
    tabs.flatMap((t) => (t.href === DONOR_JOURNEYS ? (areaHref ? [{ ...t, to: areaHref }] : []) : hidden.includes(t.href) ? [] : [{ ...t, to: t.href }]));
  // The page's own name where the menu's item names it differently or not at all (review 04/12/2026).
  const ownPath = pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : "";
  const currentLabel = menuPageLabel(ownPath) ?? shown(groups.flatMap((g) => g.tabs)).find(isActive)?.label ?? "Dashboard pages";
  return (
    <nav aria-label="Charity dashboard" className="print:hidden">
      {/* Phone and tablet: the page you're on, and a Menu button that opens the grouped list. */}
      <div className="lg:hidden">
        <button
          type="button"
          onClick={() => setOpenOn(open ? null : pathname)}
          aria-expanded={open}
          aria-controls="charity-menu"
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-control border-2 border-outline bg-surface px-4 text-left text-[15px] font-semibold text-navy hover:border-brand"
        >
          <span className="min-w-0 truncate"><span className="text-muted">Menu: </span>{currentLabel}</span>
          <svg viewBox="0 0 24 24" aria-hidden className={`h-5 w-5 shrink-0 fill-none stroke-current transition-transform ${open ? "rotate-180" : ""}`} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        <div id="charity-menu" hidden={!open} className="mt-2 space-y-4 rounded-card border-2 border-border bg-surface p-3">
          {groups.map((g) => (
            <div key={g.title} className="space-y-1">
              <p className="px-3 text-xs font-semibold text-muted">{g.title}</p>
              <ul className="space-y-0.5">
                {shown(g.tabs).map((t) => {
                  const active = isActive(t);
                  return (
                    <li key={t.label}>
                      <Link
                        href={`${base}${t.to}`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => setOpenOn(null)}
                        className={`flex min-h-11 items-center rounded-control px-3 text-[15px] font-semibold transition ${active ? "bg-brand text-white" : "text-navy hover:bg-honey-soft"}`}
                      >
                        {t.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
      {/* Laptop: grouped, down the side. */}
      <div className="hidden space-y-4 lg:block">
        {groups.map((g) => (
          <div key={g.title} className="space-y-1">
            <p className="px-3 text-xs font-semibold text-muted">{g.title}</p>
            <ul className="space-y-0.5">
              {shown(g.tabs).map((t) => {
                const active = isActive(t);
                return (
                  <li key={t.label}>
                    <Link
                      href={`${base}${t.to}`}
                      aria-current={active ? "page" : undefined}
                      className={`block rounded-control px-3 py-1.5 text-[15px] font-semibold transition ${active ? "bg-brand text-white" : "text-navy hover:bg-honey-soft"}`}
                    >
                      {t.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
