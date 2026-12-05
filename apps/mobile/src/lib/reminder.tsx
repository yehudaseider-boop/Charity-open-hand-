import { useRouter } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { gifts as sampleGifts } from "@/data/giving";
import { useAccount } from "./account";
import { askForReminders, clearReminder, onReminderTapped, remindersAvailable } from "./phone-reminders";
import { loadReminder, REMINDER_KEY, saveReminder, syncReminder, type ReminderState } from "./reminder-store";
import { secureStorage } from "./secure-storage";
import { gaveInMonth, mayResetReminders, monthKeyOf, nextReminderAt, NO_REMINDER, undoSetsFrom, withDay, type KnownGifts, type ReminderDay, type ReminderSettings } from "./reminders";

/**
 * The payday reminder for every screen (27/11/2026). One place keeps the phone's reminder in step with the setting and
 * the donor's gifts: when the app opens, when it comes back to the front, whenever the gifts change (a gift this month
 * moves the reminder to next month), and after every change here. Tapping the reminder opens "Give this month".
 *
 * Every change says plainly what happened and can be undone where it can be (turning it off keeps the old setting
 * for Undo). The phone's own "no" is never asked about again by the app: the donor changes it in the phone's Settings.
 */

/** The answer to "Remind me on the 25th". */
export type StartResult = { ok: true; next: Date | null } | { ok: false; reason: "denied" | "unavailable" | "not-saved" | "failed" };

type ReminderValue = {
  /** False on the web and on an app build without notifications: no reminder is offered or shown. */
  available: boolean;
  /** Null until read from the phone. */
  settings: ReminderSettings | null;
  state: ReminderState;
  /** Offered once, after a first gift, until the donor chose: set one, or "Not now". */
  offerable: boolean;
  start(day: ReminderDay): Promise<StartResult>;
  /** False when the phone wouldn't keep the answer (the offer may come back). */
  notNow(): Promise<boolean>;
  /** Turns it off; `previous` is what Undo puts back. "not-saved": nothing changed (review 27/11/2026). */
  turnOff(): Promise<{ previous: ReminderSettings } | "not-saved" | null>;
  /** Undo of turning it off. False when the phone wouldn't keep it. */
  restore(previous: ReminderSettings): Promise<boolean>;
  /** "Not this month": the next one is next month's. "not-saved": nothing changed, the reminders stay as they were. */
  skipThisMonth(): Promise<{ next: Date | null } | "not-saved">;
  /** Tries again to set the reminders, after the phone wouldn't ("failed"). */
  retry(): Promise<void>;
  /** The account was deleted: the reminder goes too, setting and all. */
  forget(): Promise<void>;
};

const ReminderContext = createContext<ReminderValue | null>(null);

export function useReminder(): ReminderValue {
  const v = useContext(ReminderContext);
  if (!v) throw new Error("useReminder needs ReminderProvider");
  return v;
}

/** Keeps the phone's reminder in step; in the web preview (sample mode) only works out the date, setting nothing. */
/** One sync at a time: each clears and re-sets the phone's reminders, so two at once could leave an old month set. */
let syncing: Promise<unknown> = Promise.resolve();

async function syncAny(sample: boolean, next: ReminderSettings, dates: readonly Date[]): Promise<ReminderState> {
  if (!sample) {
    const run = syncing.then(() => syncReminder(next, dates), () => syncReminder(next, dates));
    syncing = run.catch(() => undefined);
    return run;
  }
  const at = nextReminderAt(next, new Date(), gaveInMonth(dates));
  return at ? { kind: "set", next: at } : { kind: "off" };
}

export function ReminderProvider({ children }: { children: React.ReactNode }) {
  const account = useAccount();
  const router = useRouter();
  // The web preview (sample mode) has no phone notifications: there the screens work as if the phone said yes, so the
  // journey can be seen and checked, and nothing is ever set.
  const sample = Platform.OS === "web" && account.status === "preview";
  const available = remindersAvailable() || sample;
  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  const [state, setState] = useState<ReminderState>({ kind: "off" });
  // The sample donor's gifts in the preview (sample mode), the signed-in donor's otherwise.
  const gifts = account.status === "preview" ? sampleGifts : account.live?.gifts;
  const giftDates = useMemo(() => (gifts ?? []).map((g) => g.date), [gifts]);
  // Until the donor's gifts are known (the account and its giving loaded), syncing would bring back a month they
  // already gave in (reviews 27/11 and 30/11/2026). Signed out, the reminder keeps the months it last knew about until
  // the next sign-in. Turning it off always goes through (mayResetReminders).
  const ready = settings ? mayResetReminders(account.status, account.live !== null, settings) : false;
  // Whether the donor's gifts are known: what an "on" reminder needs before it is set (also for Undo of "Turn off").
  const giftsKnown = mayResetReminders(account.status, account.live !== null, { on: true });

  // The latest of each, for the app-comes-back check, which runs outside React's own updates.
  const latest = useRef({ settings, giftDates, ready });
  useEffect(() => {
    latest.current = { settings, giftDates, ready };
  }, [settings, giftDates, ready]);
  // The donor's gifts as last known this session, and whose, for Undo of "Turn off" while they can't be read
  // (undoSetsFrom). Kept across sign-out on purpose: signed out, the phone's reminder is still that person's.
  const userId = account.userId;
  const signedOut = account.status === "signed-out";
  const lastKnownGifts = useRef<KnownGifts | null>(null);
  useEffect(() => {
    if (giftsKnown) lastKnownGifts.current = { owner: userId, dates: giftDates };
  }, [giftsKnown, giftDates, userId]);

  useEffect(() => {
    let alive = true;
    void loadReminder().then((s) => {
      if (alive) setSettings(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  // In step with the setting and the gifts: after loading, after every change, and when the gifts change.
  useEffect(() => {
    if (!available || !settings || !ready) return;
    let alive = true;
    void syncAny(sample, settings, giftDates).then((s) => {
      if (alive) setState(s);
    });
    return () => {
      alive = false;
    };
  }, [available, settings, giftDates, sample, ready]);

  // Back to the front (a new month may have started, or the donor changed the phone's Settings): check again.
  useEffect(() => {
    if (!available) return;
    const sub = AppState.addEventListener("change", (now) => {
      const { settings: s, giftDates: d, ready: r } = latest.current;
      if (now === "active" && s && r) void syncAny(sample, s, d).then(setState);
    });
    return () => sub.remove();
  }, [available, sample]);

  // Tapping the reminder opens "Give this month" (also when the tap opened the app).
  useEffect(() => (available ? onReminderTapped((path) => router.push(path as never)) : undefined), [available, router]);

  const save = useCallback(async (next: ReminderSettings) => {
    const ok = await saveReminder(next);
    if (ok) setSettings(next);
    return ok;
  }, []);

  const value = useMemo<ReminderValue>(() => {
    const hasGiven = giftDates.length > 0;
    return {
      available,
      settings,
      state,
      offerable: available && settings !== null && !settings.on && settings.askedAt === null && hasGiven,
      async start(day) {
        if (!available) return { ok: false, reason: "unavailable" };
        const answer = sample ? "granted" : await askForReminders();
        const askedAt = new Date().toISOString();
        if (answer !== "granted") {
          // Remembered as asked, so the app never asks again by itself; the donor can still turn it on later.
          await save({ on: false, day, askedAt, skipMonth: null });
          return { ok: false, reason: answer === "unavailable" ? "unavailable" : "denied" };
        }
        // A change of day keeps "Not this month", and never reminds twice in one month (withDay).
        const next = withDay(settings, day, new Date(), askedAt);
        const before = settings;
        if (!(await save(next))) return { ok: false, reason: "not-saved" };
        const s = await syncAny(sample, next, giftDates);
        setState(s);
        if (s.kind === "set") return { ok: true, next: s.next };
        if (s.kind === "off") return { ok: true, next: null };
        // The phone wouldn't take it: the setting goes back to what it was, so the screen never says "on" for nothing.
        if (before) await save(before);
        return { ok: false, reason: "failed" };
      },
      async notNow() {
        return save({ ...(settings ?? NO_REMINDER), on: false, askedAt: new Date().toISOString() });
      },
      async turnOff() {
        if (!settings?.on) return null;
        const previous = settings;
        return (await save({ ...settings, on: false })) ? { previous } : "not-saved";
      },
      async restore(previous) {
        if (!(await save(previous))) return false;
        // Gifts known, the regular check sets it again now. Otherwise (signed out, giving still loading) it would wait,
        // so the screen would say "on" with nothing set: set it again here from the gifts last known this session.
        const from = undoSetsFrom(giftsKnown, lastKnownGifts.current, { signedOut, userId });
        if (from) setState(await syncAny(sample, previous, from));
        return true;
      },
      async skipThisMonth() {
        if (!settings?.on) return { next: null };
        const next: ReminderSettings = { ...settings, skipMonth: monthKeyOf(new Date()) };
        // Only once it is kept: otherwise the next check would set this month's reminder again.
        if (!(await save(next))) return "not-saved";
        const s = await syncAny(sample, next, giftDates);
        setState(s);
        return { next: s.kind === "set" ? s.next : null };
      },
      async retry() {
        if (!settings) return;
        setState(await syncAny(sample, settings, giftDates));
      },
      async forget() {
        if (!sample) await clearReminder();
        await secureStorage.removeItem(REMINDER_KEY).catch(() => undefined);
        setSettings(NO_REMINDER);
        setState({ kind: "off" });
      },
    };
  }, [available, settings, state, giftDates, save, sample, giftsKnown, signedOut, userId]);

  return <ReminderContext.Provider value={value}>{children}</ReminderContext.Provider>;
}
