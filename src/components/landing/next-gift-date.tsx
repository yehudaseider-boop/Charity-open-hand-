"use client";

import { useSyncExternalStore } from "react";
import { nextDayOfMonth } from "@/lib/dates";

const noSubscribe = () => () => {};

/**
 * The sample monthly card's "Next gift" date, worked out from today (review 04/12/2026: a fixed 03/12/2026 was
 * already in the past). The page is built ahead of time, so the date it was built with (`built`) shows first and the
 * visitor's browser puts in today's straight after: never a date that has gone, however long ago the page was built.
 */
export function NextGiftDate({ day, built }: { day: number; built: string }) {
  return <>{useSyncExternalStore(noSubscribe, () => nextDayOfMonth(new Date(), day), () => built)}</>;
}
