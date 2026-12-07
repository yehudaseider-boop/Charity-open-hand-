/**
 * "Update your card" when a second payment page was refused because one is already open (review 07/12/2026): the button
 * to the page already open takes its address from our own records (read on the server), never from the address bar;
 * it isn't offered from the phone app for a page that includes a contribution to Givezy (04/12/2026), nor once the page
 * is no longer handed out; and a way to reach a person is always there. The lookups are stand-ins.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Open = { url: string | null; totalCents: number; contributionCents: number; until: Date } | null;
const state = vi.hoisted(() => ({ open: null as Open, asked: [] as string[] }));

vi.mock("@/lib/auth", () => ({ getViewer: async () => null }));
vi.mock("@/app/monthly/new-card/actions", () => ({ payWithNewCard: async () => {} }));
vi.mock("@/lib/donations/new-card", async () => ({
  ...(await vi.importActual<object>("@/lib/donations/new-card")),
  newCardLinkValid: () => true,
  ownsMonthly: async () => false,
  loadNewCardOffer: async () => ({
    ok: true, recurringId: "r1", charityName: "A Charity", charitySlug: "a-charity", amountCents: 20_000, contributionCents: 1_000, cardChargeCents: 630,
    totalCents: 21_630, monthlyTotalCents: 21_630, cardLast4: "4081", stopped: false, period: "2026-11", nextChargeAt: new Date("2026-12-15T06:00:00Z"),
  }),
  openNewCardPage: async (m: string) => (state.asked.push(m), state.open),
}));

const { default: NewCardPage } = await import("@/app/monthly/new-card/page");

const RID = "6f52c335-dd9e-4ee2-8843-7eee93fceb76";
const render = async (sp: Record<string, string>) =>
  renderToStaticMarkup(await NewCardPage({ searchParams: Promise.resolve({ m: RID, e: "1", s: "x", x: "page_open", ...sp }), params: Promise.resolve({}) } as never));

beforeEach(() => {
  state.open = { url: "https://pay.test/our-page", totalCents: 21_630, contributionCents: 1_000, until: new Date(Date.now() + 3_600_000) };
  state.asked.length = 0;
});

describe("the page already open, offered again", () => {
  it("takes the button's address from our own records, never from the address bar", async () => {
    const html = await render({ url: "https://evil.test/x", p: "https://evil.test/y", redirectUrl: "https://evil.test/z", u: "1" });
    expect(state.asked).toEqual([RID]);
    expect(html).toContain('href="https://pay.test/our-page"');
    expect(html).toContain("Open the payment page you started");
    expect(html).not.toContain("evil.test");
    expect(html).toContain("for R216.30");
    expect(html).toContain("To reach a person:");
  });

  it("with nothing found on our side, no button at all, whatever the address says; the way to a person stays", async () => {
    state.open = null;
    const html = await render({ url: "https://evil.test/x" });
    expect(html).not.toContain("Open the payment page you started");
    expect(html).not.toContain("evil.test");
    expect(html).toContain("If you can&#x27;t find it, contact us and a person will help.");
    expect(html).toContain("To reach a person:");
  });

  it("from the phone app, never a page that includes a contribution to Givezy", async () => {
    const html = await render({ from: "app" });
    expect(html).not.toContain("Open the payment page you started");
    expect(html).not.toContain("pay.test/our-page");
    expect(html).toContain("If you can&#x27;t find it, contact us and a person will help.");
    state.open = { ...state.open!, contributionCents: 0, totalCents: 20_600 };
    expect(await render({ from: "app" })).toContain('href="https://pay.test/our-page"');
  });

  it("a page in its last minutes (no address handed out) has no button", async () => {
    state.open = { ...state.open!, url: null };
    const html = await render({});
    expect(html).not.toContain("Open the payment page you started");
    expect(html).toContain("To reach a person:");
  });

  it("looks nothing up unless a second page was refused", async () => {
    await render({ x: "busy" });
    expect(state.asked).toEqual([]);
  });
});
