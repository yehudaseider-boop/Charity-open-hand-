// @vitest-environment jsdom
/**
 * A real-person pass over Admin, Payments (02/12/2026):
 * - a button pressed offline ("Dispute won: release the hold") threw the whole admin page to the error screen; it now
 *   stays on the page and says nothing was changed;
 * - "N things need a look below" counted rows already handled;
 * - after "Close: nothing owed" the row said "is now failed" right after saying it isn't counted as a declined card.
 * The database and the server actions are stand-ins.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requirePlatformAdmin: async () => ({ userId: "admin1" }) }));
vi.mock("@/lib/donations/giving-guard", () => ({ givingGuardSummary: async () => ({ blocked: [], alarms: [] }) }));

const ctl = vi.hoisted(() => ({ sent: [] as string[], fail: true }));
vi.mock("@/app/admin/payments/actions", () => {
  const make = (name: string) => async () => {
    ctl.sent.push(name);
    if (ctl.fail) throw new TypeError("Failed to fetch");
  };
  return {
    acceptSplit: make("acceptSplit"),
    clearHold: make("clearHold"),
    closeRefundedEarly: make("closeRefundedEarly"),
    closeSplit: make("closeSplit"),
    markDonation: make("markDonation"),
    releaseHold: make("releaseHold"),
    recordPartRefund: async () => ({ ok: true }),
  };
});

/** Rows by table, filtered by the .eq and .in calls a query makes (enough to tell the page's reads apart). */
let tables: Record<string, Record<string, unknown>[]>;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      const q: Record<string, unknown> = {};
      for (const m of ["select", "is", "not", "gte", "order", "limit", "range", "neq"]) q[m] = () => q;
      q.eq = (col: string, val: unknown) => (filters.push((r) => r[col] === val), q);
      q.in = (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), q);
      q.then = (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null });
      return q;
    },
  }),
}));

const { default: PaymentsPage } = await import("@/app/admin/payments/page");
const page = async () => PaymentsPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) } as never);

const PAID = "6f1c2a52-0b1d-4e5f-9a8b-123456789abc";
const CLOSED = "6ffee88e-0b1d-4e5f-9a8b-123456789abc";
const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

let root: Root;
let host: HTMLDivElement;
let online = true;
beforeEach(() => {
  tables = {};
  ctl.sent.length = 0;
  ctl.fail = true;
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("a Payments button pressed offline (02/12/2026)", () => {
  it("stays on the page and says nothing was changed, and can be pressed again", async () => {
    tables = {
      audit_log: [{ id: "a1", action: "donation.dispute_opened", created_at: ago(60), entity_type: "donation", entity_id: PAID, details: {} }],
      donations: [{ id: PAID, status: "paid", amount_cents: 10000, refunded_cents: 0 }],
    };
    await act(async () => root.render(await page()));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Dispute won: release the hold")!;
    expect(button).toBeTruthy();
    online = false;
    await act(async () => button.click());
    expect(ctl.sent).toEqual(["releaseHold"]);
    const form = button.closest("form")!;
    expect(form.querySelector('[role="alert"]')?.textContent).toBe("You're offline, so nothing was changed. Press it again when you're back online.");
    // The page is still there, with the button ready again.
    expect(host.textContent).toContain("Held for a person");
    expect(button.disabled).toBe(false);
    online = true;
    ctl.fail = false;
    await act(async () => button.click());
    expect(ctl.sent).toEqual(["releaseHold", "releaseHold"]);
  });

  it("still asks first, and sends nothing on No", async () => {
    tables = {
      audit_log: [{ id: "a1", action: "donation.dispute_opened", created_at: ago(60), entity_type: "donation", entity_id: PAID, details: {} }],
      donations: [{ id: PAID, status: "paid", amount_cents: 10000, refunded_cents: 0 }],
    };
    await act(async () => root.render(await page()));
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Mark refunded")!;
    await act(async () => button.click());
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toContain("Mark this donation refunded?");
    expect(ctl.sent).toEqual([]);
  });
});

describe("the count at the top and a closed row (02/12/2026)", () => {
  const closedRow = {
    audit_log: [
      { id: "a2", action: "donation.refund_review", created_at: ago(90), entity_type: "donation", entity_id: CLOSED, details: {} },
      { id: "a3", action: "donation.closed_refunded_before_confirm", created_at: ago(30), entity_type: "donation", entity_id: CLOSED, details: {} },
    ],
    donations: [{ id: CLOSED, status: "failed", amount_cents: 10000, refunded_cents: 0 }],
  };

  it("doesn't count a row already handled, and says a closed one is closed unpaid, not failed", async () => {
    tables = closedRow;
    const html = renderToStaticMarkup(await page());
    expect(html).toContain("Nothing is stuck");
    expect(html).not.toMatch(/things? needs? a look/);
    expect(html).toContain("Donation 6ffee88e is now closed unpaid");
    expect(html).not.toContain("is now failed");
  });

  it("counts only the rows that still need a person", async () => {
    tables = {
      audit_log: [...closedRow.audit_log, { id: "a1", action: "donation.dispute_opened", created_at: ago(60), entity_type: "donation", entity_id: PAID, details: {} }],
      donations: [...closedRow.donations, { id: PAID, status: "paid", amount_cents: 10000, refunded_cents: 0 }],
    };
    const html = renderToStaticMarkup(await page());
    expect(html).toContain("1 thing needs a look below.");
  });
});
