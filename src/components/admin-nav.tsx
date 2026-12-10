"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCurrentTabInView } from "@/components/use-current-tab-in-view";

/** The admin area's pages, grouped the way the work comes: review, content, people. */
const groups = [
  {
    title: "Review",
    tabs: [
      { href: "/admin", label: "Overview", exact: true },
      { href: "/admin/charities", label: "Charities" },
      { href: "/admin/payments", label: "Payments" },
      { href: "/admin/receipts", label: "s18A receipts" },
      { href: "/admin/emails", label: "Emails with a web address" },
    ],
  },
  { title: "Content", tabs: [{ href: "/admin/featured", label: "Cause of the week" }, { href: "/admin/causes", label: "Causes" }] },
  // Charity requests: on the Admin home since 15/11/2026, missing here until 02/12/2026.
  {
    title: "People",
    tabs: [
      { href: "/admin/requests", label: "Privacy requests" },
      { href: "/admin/charity-requests", label: "Charity requests" },
    ],
  },
  { title: "Setup", tabs: [{ href: "/admin/settings", label: "Settings check" }, { href: "/admin/errors", label: "Errors" }] },
];

/**
 * The admin pages: a grouped list down the side on a laptop, one scrolling row on a phone, the same
 * way the charity dashboard does it. The page you're on is marked (aria-current) in both.
 */
export function AdminNav() {
  const pathname = usePathname();
  const row = useCurrentTabInView<HTMLUListElement>(pathname);
  const isActive = (t: { href: string; exact?: boolean }) => (t.exact ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`));
  return (
    <nav aria-label="Admin" className="print:hidden">
      {/* Phone and tablet: one row that scrolls sideways inside itself. A soft fade at the right edge says there is
          more, so a tab cut off there reads as "scroll", not as broken (design review 08/12/2026); the row ends with room
          to spare, so the last tab clears the fade. */}
      <div className="relative -mx-4 lg:hidden">
        <ul ref={row} className="flex gap-2 overflow-x-auto pb-1 pl-4 pr-12">
          {groups.flatMap((g) => g.tabs).map((t) => {
            const active = isActive(t);
            return (
              <li key={t.href} className="shrink-0">
                <Link
                  href={t.href}
                  aria-current={active ? "page" : undefined}
                  className={`inline-block rounded-full border-2 px-4 py-2 text-sm font-semibold transition ${active ? "border-brand bg-brand text-white" : "border-outline bg-surface text-navy hover:border-brand"}`}
                >
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-bg to-transparent" />
      </div>
      {/* Laptop: grouped, down the side. */}
      <div className="hidden space-y-6 lg:block">
        {groups.map((g) => (
          <div key={g.title} className="space-y-1.5">
            <p className="px-3 text-xs font-bold text-muted">{g.title}</p>
            <ul className="space-y-0.5">
              {g.tabs.map((t) => {
                const active = isActive(t);
                return (
                  <li key={t.href}>
                    <Link
                      href={t.href}
                      aria-current={active ? "page" : undefined}
                      className={`block rounded-control px-3 py-2 text-[15px] font-semibold transition ${active ? "bg-brand text-white" : "text-navy hover:bg-honey-soft"}`}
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
