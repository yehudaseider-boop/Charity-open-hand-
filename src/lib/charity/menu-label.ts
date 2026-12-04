import { DONOR_JOURNEY_PAGES } from "./donor-journey-tabs";

/**
 * Pages of the dashboard that aren't in its menu: opened from the Overview's buttons. Their names are the pages' own
 * titles. Pure.
 */
export const OFF_MENU_PAGES = [
  { href: "/poster", label: "QR poster" },
  { href: "/website-button", label: "Website button" },
] as const;

/**
 * What the phone's "Menu:" button calls the page you're on, where the menu's own item names it differently or not at
 * all (review 04/12/2026: "Menu: Keep in touch" over a page titled "Thank donors", and "Menu: Dashboard pages" on the
 * QR poster). A Keep in touch page is named by its own title first, then the area. Null for the menu's own pages.
 * `path` is the part after the dashboard's base (/charity-admin/<id> or the demo's).
 */
export function menuPageLabel(path: string): string | null {
  const within = (href: string) => path === href || path.startsWith(`${href}/`);
  const area = DONOR_JOURNEY_PAGES.find((p) => within(p.href));
  if (area) return `${area.label} (Keep in touch)`;
  return OFF_MENU_PAGES.find((p) => within(p.href))?.label ?? null;
}
