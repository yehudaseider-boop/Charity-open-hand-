import { describe, expect, it } from "vitest";
import { keepingListRows, keepingSummary, keepingWindow } from "@/lib/charity/keeping-donors";
import { demoData } from "@/app/demo/dashboard/data";
import { demoKeepingRows, demoWinbackIds } from "@/app/demo/dashboard/keeping";
import { demoActivityLines, demoJourneyOnSince, demoNewcomers } from "@/app/demo/dashboard/journey-pages";

// Review 04/12/2026: keeping donors, journeys, win-back and activity said "Not in the demo". They now open with the
// demo's own made-up records.
const now = new Date("2026-12-04T10:00:00+02:00");
const data = demoData(now);

describe("the demo's keeping donors", () => {
  it("counts every paid gift once, in the window it falls in", () => {
    const w = keepingWindow("this", now);
    const rows = demoKeepingRows(data, w);
    const paid = data.gifts.filter((g) => g.status === "paid").reduce((s, g) => s + g.amountCents, 0);
    const counted = rows.reduce((s, r) => s + r.this_cents + r.last_cents + r.earlier_cents + r.after_cents, 0);
    expect(counted).toBe(paid);
    expect(rows.length).toBeGreaterThan(0);
  });

  it("has someone on the gave-last-year-not-this-year list, so win-back has people to add", () => {
    const w = keepingWindow("this", now);
    const rows = demoKeepingRows(data, w);
    expect(keepingSummary(rows).counts.lybunt).toBeGreaterThan(0);
    const ids = demoWinbackIds(data, w, "lybunt");
    expect(ids).toEqual(keepingListRows(rows, "lybunt").map((r) => r.donor_id));
    for (const id of ids) expect(data.donor(id)).toBeTruthy();
  });
});

describe("the demo's journeys and activity", () => {
  it("switched the welcome journey on six weeks before today", () => {
    expect(demoJourneyOnSince(data)).toBe("2026-10-23");
  });

  it("lists new donors newest first, each with a first gift in the last eight weeks", () => {
    const people = demoNewcomers(data);
    expect(people.length).toBeGreaterThan(0);
    const firsts = people.map((p) => p.firstGift);
    expect([...firsts].sort().reverse()).toEqual(firsts);
    for (const p of people) {
      expect(now.getTime() - new Date(p.firstGift).getTime()).toBeLessThanOrEqual(56 * 86_400_000);
      const earlier = data.gifts.filter((g) => g.donorId === p.id && g.status === "paid" && g.paidAt < p.firstGift);
      expect(earlier).toEqual([]);
    }
  });

  it("writes activity in dd/mm/yyyy, newest first, with the s18A receipt wording", () => {
    const lines = demoActivityLines(data);
    expect(lines[0].text).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}: /);
    expect(lines.map((l) => l.at)).toEqual([...lines.map((l) => l.at)].sort().reverse());
    expect(lines.some((l) => l.text.includes("s18A receipts"))).toBe(true);
    for (const l of lines) expect(l.text).not.toMatch(/!/);
  });
});
