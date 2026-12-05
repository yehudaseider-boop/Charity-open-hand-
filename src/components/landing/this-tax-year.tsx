"use client";

import { useSyncExternalStore } from "react";
import { taxYearFor, taxYearName, taxYearRange } from "@/lib/dates";

const noSubscribe = () => () => {};
/** yyyy-mm-dd (a calendar day, no time zone) as dd/mm/yyyy. */
const ddmmyyyy = (iso: string) => iso.split("-").reverse().join("/");

/**
 * The sample pictures' tax year, worked out from today with the tax-year rules in src/config/platform.ts (review
 * 05/12/2026: "2026/27" and "01/03/2026 to 28/02/2027" were written into the pictures and would have gone out of date on
 * 1 March). Like NextGiftDate: the year the page was built in (`built`, when the caller knows it) shows first and the
 * visitor's browser puts in today's straight after. `ago` counts back whole tax years (1 is the last closed one, which
 * receipts are issued for; `built` is then that year too).
 */
export function ThisTaxYear({ built, as = "name", ago = 0 }: { built?: number; as?: "name" | "span"; ago?: number }) {
  const year = useSyncExternalStore(noSubscribe, () => taxYearFor(new Date()) - ago, () => built ?? taxYearFor(new Date()) - ago);
  if (as === "name") return <>{taxYearName(year)}</>;
  const { start, end } = taxYearRange(year);
  return <>{`${ddmmyyyy(start)} to ${ddmmyyyy(end)}`}</>;
}
