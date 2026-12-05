/**
 * The app's payday reminder rules (27/11/2026): when it goes off, that it skips a month the donor already gave in or
 * said "Not this month" to, the last day of short months, the approved words, and settings read back safely.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  NO_REMINDER,
  cleanSettings,
  ddmmyyyy,
  gaveInMonth,
  nextReminderAt,
  reminderMessage,
  remindButton,
  reminderSummary,
  REMINDER_MONTHS_AHEAD,
  upcomingReminders,
  withDay,
  type ReminderSettings,
} from "../apps/mobile/src/lib/reminders";

const on = (day: ReminderSettings["day"], more: Partial<ReminderSettings> = {}): ReminderSettings => ({ ...NO_REMINDER, on: true, day, ...more });
const never = () => false;
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);

describe("when the next reminder goes off", () => {
  it("this month's day at 09:00 when it is still ahead", () => {
    expect(nextReminderAt(on(25), at(2026, 11, 20), never)).toEqual(new Date(2026, 10, 25, 9));
  });
  it("next month once this month's day has passed, or on the day itself after 09:00", () => {
    expect(nextReminderAt(on(25), at(2026, 11, 27), never)).toEqual(new Date(2026, 11, 25, 9));
    expect(nextReminderAt(on(25), at(2026, 11, 25, 10), never)).toEqual(new Date(2026, 11, 25, 9));
    expect(nextReminderAt(on(25), at(2026, 11, 25, 8), never)).toEqual(new Date(2026, 10, 25, 9));
  });
  it("skips a month the donor already gave in", () => {
    const gave = gaveInMonth([new Date(2026, 10, 3)]);
    expect(nextReminderAt(on(25), at(2026, 11, 10), gave)).toEqual(new Date(2026, 11, 25, 9));
  });
  it("skips the month the donor said Not this month to, and only that month", () => {
    expect(nextReminderAt(on(25, { skipMonth: "2026-11" }), at(2026, 11, 10), never)).toEqual(new Date(2026, 11, 25, 9));
    expect(nextReminderAt(on(25, { skipMonth: "2026-10" }), at(2026, 11, 10), never)).toEqual(new Date(2026, 10, 25, 9));
  });
  it("the last day of the month, in a short February and a leap year, and across the year end", () => {
    expect(nextReminderAt(on("last"), at(2027, 2, 3), never)).toEqual(new Date(2027, 1, 28, 9));
    expect(nextReminderAt(on("last"), at(2028, 2, 3), never)).toEqual(new Date(2028, 1, 29, 9));
    expect(nextReminderAt(on("last"), at(2026, 12, 31, 10), never)).toEqual(new Date(2027, 0, 31, 9));
    expect(nextReminderAt(on(1), at(2026, 12, 15), never)).toEqual(new Date(2027, 0, 1, 9));
  });
  it("none when the reminder is off", () => {
    expect(nextReminderAt(NO_REMINDER, at(2026, 11, 10), never)).toBeNull();
    expect(nextReminderAt({ ...NO_REMINDER, day: 25 }, at(2026, 11, 10), never)).toBeNull();
  });
});

describe("the words", () => {
  it("are the approved ones, for each day", () => {
    expect(reminderMessage(25).body).toBe("It's the 25th. Your charities are a tap away, if you'd like to give this month.");
    expect(reminderMessage(1).body).toBe("It's the 1st. Your charities are a tap away, if you'd like to give this month.");
    expect(reminderMessage("last").body).toBe("It's the last day of the month. Your charities are a tap away, if you'd like to give this month.");
  });
  it("the button names the outcome, never 'Allow'", () => {
    expect(remindButton(25)).toBe("Remind me on the 25th");
    expect(remindButton("last")).toBe("Remind me on the last day");
    for (const d of [1, 15, 20, 25, "last"] as const) expect(remindButton(d)).not.toMatch(/allow|notification/i);
  });
  it("the summary in Account, with the next date as dd/mm/yyyy", () => {
    expect(reminderSummary(on(25), new Date(2026, 11, 25, 9))).toBe("On the 25th of each month. Next: 25/12/2026.");
    expect(reminderSummary(on("last"), null)).toBe("On the last day of each month.");
    expect(reminderSummary(NO_REMINDER, null)).toBeNull();
    expect(ddmmyyyy(new Date(2027, 0, 1))).toBe("01/01/2027");
  });
  it("never uses guilt words", () => {
    const all = [reminderMessage(25).body, reminderMessage("last").body, remindButton(15)].join(" ");
    expect(all).not.toMatch(/should|must|don't forget|missed|!/i);
  });
});

describe("settings read back from the phone", () => {
  it("anything odd becomes no reminder, never a crash", () => {
    for (const raw of [null, "x", 5, [], { on: true }, { on: true, day: 31 }, { on: "yes", day: 25 }]) {
      expect(cleanSettings(raw).on).toBe(false);
    }
  });
  it("keeps good settings, and drops a malformed date", () => {
    expect(cleanSettings({ on: true, day: "last", askedAt: "2026-11-27T08:00:00Z", skipMonth: "2026-12" })).toEqual({ on: true, day: "last", askedAt: "2026-11-27T08:00:00Z", skipMonth: "2026-12" });
    expect(cleanSettings({ on: true, day: 25, askedAt: "yesterday", skipMonth: "Dec" })).toEqual({ on: true, day: 25, askedAt: null, skipMonth: null });
  });
});

// Review 27/11/2026: one reminder at a time stopped after it went off; a change of day could remind twice in a month.
describe("months ahead on the phone", () => {
  it("holds the next six open months, so it keeps going without the app being opened", () => {
    const dates = upcomingReminders(on(25), at(2026, 11, 27), never);
    expect(dates).toHaveLength(REMINDER_MONTHS_AHEAD);
    expect(dates.map(ddmmyyyy)).toEqual(["25/12/2026", "25/01/2027", "25/02/2027", "25/03/2027", "25/04/2027", "25/05/2027"]);
  });
  it("leaves out a month already given in, or said no to, and still holds six", () => {
    const dates = upcomingReminders(on(25, { skipMonth: "2026-12" }), at(2026, 11, 27), gaveInMonth([at(2027, 1, 3)]));
    expect(dates.map(ddmmyyyy)).toEqual(["25/02/2027", "25/03/2027", "25/04/2027", "25/05/2027", "25/06/2027", "25/07/2027"]);
  });
  it("the last day of each month, short ones included", () => {
    expect(upcomingReminders(on("last"), at(2027, 1, 31, 10), never, 3).map(ddmmyyyy)).toEqual(["28/02/2027", "31/03/2027", "30/04/2027"]);
  });
  it("none when off", () => {
    expect(upcomingReminders(NO_REMINDER, at(2026, 11, 27), never)).toEqual([]);
  });
});

describe("picking a day", () => {
  const asked = "2026-11-21T08:00:00.000Z";
  it("a first reminder starts fresh", () => {
    expect(withDay(null, 25, at(2026, 11, 21), asked)).toEqual({ on: true, day: 25, askedAt: asked, skipMonth: null });
  });
  it("changing from the 20th to the 25th on the 21st: November's already went off, so no second one", () => {
    const next = withDay(on(20), 25, at(2026, 11, 21), asked);
    expect(next.skipMonth).toBe("2026-11");
    expect(nextReminderAt(next, at(2026, 11, 21), never)).toEqual(new Date(2026, 11, 25, 9));
  });
  it("changing before this month's went off: this month's comes on the new day", () => {
    const next = withDay(on(25), 20, at(2026, 11, 10), asked);
    expect(next.skipMonth).toBeNull();
    expect(nextReminderAt(next, at(2026, 11, 10), never)).toEqual(new Date(2026, 10, 20, 9));
  });
  it("keeps Not this month", () => {
    expect(withDay(on(25, { skipMonth: "2026-11" }), 20, at(2026, 11, 10), asked).skipMonth).toBe("2026-11");
  });
});

describe("when the phone's reminders may be re-set (review 30/11/2026)", () => {
  const on = { on: true };
  it("only when the donor's gifts are known", async () => {
    const { mayResetReminders } = await import("../apps/mobile/src/lib/reminders");
    expect(mayResetReminders("signed-in", true, on)).toBe(true);
    expect(mayResetReminders("preview", false, on)).toBe(true);
    // Signed in but the giving hasn't loaded, signed out, still to agree, or loading: what is set stays as it is.
    for (const [s, loaded] of [["signed-in", false], ["signed-out", false], ["agreeing", false], ["loading", false]] as const) {
      expect(mayResetReminders(s, loaded, on)).toBe(false);
    }
  });
  it("turning it off always goes through, once the account state is known", async () => {
    const { mayResetReminders } = await import("../apps/mobile/src/lib/reminders");
    expect(mayResetReminders("signed-out", false, { on: false })).toBe(true);
    expect(mayResetReminders("loading", false, { on: false })).toBe(false);
  });
});

describe("Undo of Turn off (review 05/12/2026)", () => {
  const known = [new Date(2026, 11, 3)];
  const ann = { owner: "ann", dates: known };
  it("with the donor's gifts known, the regular check sets it again (nothing extra here)", async () => {
    const { undoSetsFrom } = await import("../apps/mobile/src/lib/reminders");
    expect(undoSetsFrom(true, ann, { signedOut: false, userId: "ann" })).toBeNull();
  });
  it("while the same person's giving loads, or signed out, sets it again at once from the gifts last known", async () => {
    const { undoSetsFrom, upcomingReminders } = await import("../apps/mobile/src/lib/reminders");
    expect(undoSetsFrom(false, ann, { signedOut: false, userId: "ann" })).toBe(known);
    // Signed out, the phone's reminder is still the last person's, as it was before Turn off.
    expect(undoSetsFrom(false, ann, { signedOut: true, userId: null })).toBe(known);
    // The month already given in stays skipped, as it was a moment before Turn off.
    const dates = upcomingReminders(on(25), at(2026, 12, 5), gaveInMonth(undoSetsFrom(false, ann, { signedOut: true, userId: null }) ?? []));
    expect(dates[0]).toEqual(new Date(2027, 0, 25, 9));
  });
  it("never from another person's months: someone else signed in waits for their own gifts", async () => {
    const { undoSetsFrom } = await import("../apps/mobile/src/lib/reminders");
    expect(undoSetsFrom(false, ann, { signedOut: false, userId: "ben" })).toBeNull();
    // Still loading who is signed in: not signed out, and no matching account.
    expect(undoSetsFrom(false, ann, { signedOut: false, userId: null })).toBeNull();
  });
  it("never from a guess: with no gifts known this session it waits until they are", async () => {
    const { undoSetsFrom } = await import("../apps/mobile/src/lib/reminders");
    expect(undoSetsFrom(false, null, { signedOut: true, userId: null })).toBeNull();
  });
  const src = () => readFileSync(path.resolve(import.meta.dirname, "../apps/mobile/src/lib/reminder.tsx"), "utf8");
  it("the gifts are kept, with whose they are, whenever they are known", () => {
    expect(src()).toMatch(/useEffect\(\(\) => \{\s*if \(giftsKnown\) lastKnownGifts\.current = \{ owner: userId, dates: giftDates \};\s*\}, \[giftsKnown, giftDates, userId\]\);/);
  });
  it("the reminder's Undo uses them after saving, for the person using the app now", () => {
    const restore = src().slice(src().indexOf("async restore(previous)"), src().indexOf("async skipThisMonth()"));
    expect(restore).toContain("undoSetsFrom(giftsKnown, lastKnownGifts.current, { signedOut, userId })");
    expect(restore).toMatch(/if \(from\) setState\(await syncAny\(sample, previous, from\)\)/);
  });
});
