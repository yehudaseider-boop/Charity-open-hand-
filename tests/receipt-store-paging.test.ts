import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { all } = await import("@/lib/receipts/store");

/** A pretend query over `n` rows (0, 1, 2, ...) that answers at most 1 000 at a time and records what was asked. */
function rows(n: number, failAt?: number) {
  const asked: number[] = [];
  const page = async (from: number, to: number) => {
    asked.push(from);
    if (from === failAt) return { data: null, error: { message: "broke" } };
    const data = Array.from({ length: Math.max(0, Math.min(to, n - 1) - from + 1) }, (_, i) => from + i);
    return { data, error: null };
  };
  return { asked, page };
}

describe("reading every row, a page at a time (11/12/2026)", () => {
  it("a small read is still one trip", async () => {
    const q = rows(250);
    expect(await all(q.page)).toEqual(Array.from({ length: 250 }, (_, i) => i));
    expect(q.asked).toEqual([0]);
  });

  it("no rows, one trip", async () => {
    const q = rows(0);
    expect(await all(q.page)).toEqual([]);
    expect(q.asked).toEqual([0]);
  });

  it("a large read gets every row once, in order", async () => {
    for (const n of [1000, 1001, 4999, 5000, 5001, 12130]) {
      const q = rows(n);
      const got = await all(q.page);
      expect(got).toHaveLength(n);
      expect(got.every((v, i) => v === i)).toBe(true);
    }
  });

  it("after a full first page, the next pages are asked for four at a time", async () => {
    const q = rows(6500);
    await all(q.page);
    expect(q.asked).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000]);
  });

  it("a page that fails fails the whole read", async () => {
    await expect(all(rows(6500, 3000).page)).rejects.toThrow("broke");
  });
});
