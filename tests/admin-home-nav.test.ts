/**
 * One product, not a pile of screens (real-person pass 02/12/2026): the Admin home cards and the admin menu name the
 * same pages the same way, and each card says what its page does, in the page's own words.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin" }));
vi.mock("@/components/use-current-tab-in-view", () => ({ useCurrentTabInView: () => null }));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/charity/status-counts", () => ({ countCharitiesByStatus: async () => new Map() }));

const { AdminNav } = await import("@/components/admin-nav");
const { default: AdminHome } = await import("@/app/admin/page");

/** [href, words] for each link in a piece of markup. */
const links = (html: string) => [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, " ")] as const);

describe("the Admin home and the admin menu", () => {
  it("every page on a home card is in the menu, under the card's own title", async () => {
    const home = links(renderToStaticMarkup(await AdminHome()));
    const menu = new Map(links(renderToStaticMarkup(AdminNav())).map(([href, words]) => [href, words.trim()]));
    const cards = home.filter(([href]) => href.startsWith("/admin/") && !href.includes("?"));
    expect(cards.map(([href]) => href)).toContain("/admin/charity-requests");
    for (const [href, words] of cards) {
      expect(menu.has(href), `${href} is in the menu`).toBe(true);
      expect(words, `${href}'s card`).toContain(menu.get(href)!);
    }
  });

  it("the Cause of the week card says what the page does: a charity at the top of Discover in the app", async () => {
    const html = renderToStaticMarkup(await AdminHome());
    expect(html).not.toContain("Choose the cause shown first on the home page");
    expect(html).toContain("One charity a week at the top of Discover in the app");
  });
});
