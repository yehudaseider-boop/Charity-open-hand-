/**
 * "Update my card" paid: is this month paid twice? Matched by the month each payment was FOR, never by the date it was
 * paid (review 30/11/2026): January's declined try retried and paid on 1 February is January's, so a February new
 * card must not raise "paid twice" (a person following that alert would refund a real gift).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");
const { otherPaymentsForMonth } = await import("@/lib/donations/new-card");
const { attemptDonationId } = await import("@/lib/donations/schedule");

const R = "11111111-1111-4111-8111-111111111111";
type Donation = { id: string; status: string };
type CardUpdate = { donation_id: string; recurring_id: string; period: string };

/** A stand-in for the two reads: paid donations by id, and paid card updates by monthly donation and month. */
function fakeDb(donations: Donation[], updates: CardUpdate[]) {
  return {
    from: (table: string) => {
      const f: Record<string, unknown> = {};
      const q: Record<string, unknown> = {
        select: () => q,
        in: (c: string, v: unknown[]) => ((f[`${c}:in`] = v), q),
        eq: (c: string, v: unknown) => ((f[c] = v), q),
        then: (ok: (v: unknown) => unknown) => {
          if (table === "donations") {
            const ids = f["id:in"] as string[];
            return Promise.resolve({ data: donations.filter((d) => ids.includes(d.id) && d.status === f.status), error: null }).then(ok);
          }
          const paid = new Set(donations.filter((d) => d.status === "paid").map((d) => d.id));
          const rows = updates.filter((u) => u.recurring_id === f.recurring_id && u.period === f.period && paid.has(u.donation_id));
          return Promise.resolve({ data: rows.map((u) => ({ donation_id: u.donation_id })), error: null }).then(ok);
        },
      };
      return q;
    },
  } as never;
}

describe("a month paid twice, for a paid new card", () => {
  it("January's try paid on 1 February does not count against February's new card", async () => {
    const janRetry = attemptDonationId(R, "2027-01" as never, 1); // paid 01/02 for January
    const febTry = attemptDonationId(R, "2027-02" as never, 0); // declined 28/02
    const newCard = "22222222-2222-4222-8222-222222222222";
    const db = fakeDb(
      [{ id: janRetry, status: "paid" }, { id: febTry, status: "failed" }, { id: newCard, status: "paid" }],
      [{ donation_id: newCard, recurring_id: R, period: "2027-02" }],
    );
    expect(await otherPaymentsForMonth(db, R, "2027-02" as never, newCard)).toEqual([]);
  });

  it("the old card's February try paid after all: flagged", async () => {
    const febTry = attemptDonationId(R, "2027-02" as never, 1);
    const newCard = "22222222-2222-4222-8222-222222222222";
    const db = fakeDb([{ id: febTry, status: "paid" }, { id: newCard, status: "paid" }], [{ donation_id: newCard, recurring_id: R, period: "2027-02" }]);
    expect(await otherPaymentsForMonth(db, R, "2027-02" as never, newCard)).toEqual([febTry]);
  });

  it("two new-card pages both paid for February: flagged; one for January is not", async () => {
    const a = "22222222-2222-4222-8222-222222222222";
    const b = "33333333-3333-4333-8333-333333333333";
    const jan = "44444444-4444-4444-8444-444444444444";
    const db = fakeDb(
      [{ id: a, status: "paid" }, { id: b, status: "paid" }, { id: jan, status: "paid" }],
      [
        { donation_id: a, recurring_id: R, period: "2027-02" },
        { donation_id: b, recurring_id: R, period: "2027-02" },
        { donation_id: jan, recurring_id: R, period: "2027-01" },
      ],
    );
    expect(await otherPaymentsForMonth(db, R, "2027-02" as never, a)).toEqual([b]);
  });
});
