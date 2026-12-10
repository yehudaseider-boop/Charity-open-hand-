/**
 * The receipts page and Givy read s18A progress from the database (charity_receipt_progress, 10/12/2026). The loader
 * uses the function, falls back to reading the gifts (with the same rules) only when the function is not on the
 * database yet, and never takes a refusal for "not there yet". The SQL itself is checked in receipt-progress-db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { receiptCounts, receiptProgress } from "@/lib/charity/insights";

vi.mock("server-only", () => ({}));

type Answer = { data: unknown; error: { code?: string; message: string } | null };
let rpcAnswer: Answer;
type Gift = { id: string; donor_id: string; tax_year: number | null; amount_cents: number; refunded_cents: number; wants_18a: boolean; status: string };
let gifts: Gift[] = [];
let issued: string[] = [];
const reads: string[] = [];
const rpcCalls: Record<string, unknown>[] = [];

function table(name: string) {
  reads.push(name);
  const rows = (): unknown[] => (name === "charity_donations" ? gifts : issued.map((donation_id) => ({ donation_id })));
  let from = 0, to = Infinity;
  const q = {
    select: () => q, eq: () => q, order: () => q, in: () => q, not: () => q, or: () => q,
    range: (a: number, b: number) => ((from = a), (to = b), q),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: rows().slice(from, to + 1), error: null, count: rows().length }).then(ok, bad),
  };
  return q;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => (rpcCalls.push({ fn, ...args }), rpcAnswer),
    from: (name: string) => table(name),
  }),
}));

const { loadReceiptProgress } = await import("@/lib/charity/dashboard-queries");

const g = (id: string, donor: string, year: number, cents: number, refunded = 0): Gift => ({ id, donor_id: donor, tax_year: year, amount_cents: cents, refunded_cents: refunded, wants_18a: true, status: "paid" });

beforeEach(() => {
  reads.length = 0;
  rpcCalls.length = 0;
  gifts = [g("a1", "a", 2026, 50_000), g("a2", "a", 2027, 18_000), g("b1", "b", 2027, 100_000, 40_000), g("b2", "b", 2027, 7_000, 7_000), g("c1", "c", 2026, 20_000), g("c2", "c", 2026, 5_000)];
  issued = ["a1", "c1"];
});

describe("loadReceiptProgress", () => {
  it("asks the database, reads no gifts, and turns its answer (big numbers may be strings) into the page's figures", async () => {
    rpcAnswer = { data: [
      { tax_year: 2027, donors: 2, receipted: 0, waiting_cents: "78000", gifts: 2, gifts_on_issued: 0, cents: "78000" },
      { tax_year: 2026, donors: 2, receipted: 1, waiting_cents: "5000", gifts: 3, gifts_on_issued: 2, cents: "75000" },
    ], error: null };
    const got = await loadReceiptProgress("ch1");
    expect(rpcCalls).toEqual([{ fn: "charity_receipt_progress", p_charity_id: "ch1" }]);
    expect(reads).toEqual([]);
    // The same as counting the gifts here.
    expect(got).toEqual(receiptCounts(gifts, new Set(issued)));
  });

  for (const missing of [{ code: "PGRST202", message: "Could not find the function public.charity_receipt_progress(p_charity_id) in the schema cache" }, { code: "42883", message: "function public.charity_receipt_progress(uuid) does not exist" }]) {
    it(`falls back to reading the gifts, with the same answer, when the function is not there (${missing.code})`, async () => {
      rpcAnswer = { data: null, error: missing };
      const got = await loadReceiptProgress("ch1");
      expect(reads).toEqual(expect.arrayContaining(["charity_donations", "charity_receipt_donations"]));
      expect(got).toEqual(receiptCounts(gifts, new Set(issued)));
    });
  }

  it("a refusal, a permission error or a missing function inside it is an error, never 'not there yet': no gifts are read", async () => {
    for (const error of [
      { code: "P0001", message: "Not allowed" },
      { code: "42501", message: "permission denied for function charity_receipt_progress" },
      { code: "42883", message: "function public.is_charity_admin(uuid) does not exist" },
    ]) {
      rpcAnswer = { data: null, error };
      await expect(loadReceiptProgress("ch1")).rejects.toThrow(error.message);
    }
    expect(reads).toEqual([]);
  });

  it("an empty answer that isn't a list is an error, not 'no receipts'", async () => {
    rpcAnswer = { data: null, error: null };
    await expect(loadReceiptProgress("ch1")).rejects.toThrow(/came back empty/);
  });
});

describe("receiptCounts keeps the page's own rules (receiptProgress)", () => {
  it("donors, receipted and waiting are what receiptProgress gave", () => {
    const counts = receiptCounts(gifts, new Set(issued));
    const progress = receiptProgress(gifts, new Set(issued), 2027);
    expect(counts.map(({ taxYear, donors, receipted, waitingCents }) => ({ taxYear, donors, receipted, waitingCents }))).toEqual(progress.map(({ taxYear, donors, receipted, waitingCents }) => ({ taxYear, donors, receipted, waitingCents })));
    expect(counts).toEqual([
      { taxYear: 2027, donors: 2, receipted: 0, waitingCents: 78_000, gifts: 2, giftsOnIssued: 0, cents: 78_000 },
      { taxYear: 2026, donors: 2, receipted: 1, waitingCents: 5_000, gifts: 3, giftsOnIssued: 2, cents: 75_000 },
    ]);
  });
});
