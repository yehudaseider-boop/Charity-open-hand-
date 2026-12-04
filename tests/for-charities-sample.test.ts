/**
 * The sample overview on For charities is the demo it links to ("Try the full dashboard"), on any day (review
 * 04/12/2026: R4 920, R970 and 9 donors there against R2 250, R4 200 and 93 in the demo, and a "Winter" campaign ending
 * in February).
 */
import { describe, expect, it } from "vitest";
import { demoData } from "@/app/demo/dashboard/data";
import { demoMarketingSample, demoOverview } from "@/app/demo/dashboard/sample";

describe("the For charities sample", () => {
  for (const iso of ["2026-12-04T08:00:00Z", "2027-06-15T08:00:00Z", "2027-03-01T05:00:00Z"]) {
    it(`shows the demo's own figures (${iso.slice(0, 10)})`, () => {
      const now = new Date(iso);
      const o = demoOverview(now);
      const s = demoMarketingSample(now);
      expect(s.monthCents).toBe(o.month.paid_cents);
      expect(s.monthlyCents).toBe(o.regular.runningCentsPerMonth);
      expect(s.donors).toBe(o.donorCount);
      expect(s.bars).toHaveLength(8);
      expect(Math.max(...s.bars)).toBe(100);
      expect(s.bars.every((b) => b >= 8 && b <= 100)).toBe(true);
      expect(s.recent).toHaveLength(2);
      const c = demoData(now).campaigns[0];
      expect(s.campaign).toEqual({ title: c.title, raisedCents: c.raisedCents, targetCents: c.targetCents });
    });
  }

  it("never names a season for a campaign that runs whatever the month", () => {
    for (const iso of ["2026-12-04T08:00:00Z", "2027-06-15T08:00:00Z"]) {
      for (const c of demoData(new Date(iso)).campaigns) expect(c.title).not.toMatch(/winter|summer|spring|autumn/i);
    }
  });
});
