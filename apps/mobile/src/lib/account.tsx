import { recurringFailureMessage } from "./recurring-error";
import { mayDeleteAs } from "./delete-account";
import type { Session } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { POLICY_VERSION } from "@shared/policy";
import type { Gift, Receipt, Recurring } from "@/data/giving";
import { toElsewhere, type Elsewhere, type ElsewhereRow } from "./ledger";
import { cacheKey, forgetGivingCache, givingCacheOwner, writeGivingCache } from "./giving-cache";
import { STARTUP_SIGN_IN_WAIT_MS, clearLeftOnPurpose, forgetOnSignOut, leftOnPurpose, markLeftOnPurpose, refreshSettles, sessionEnd, startupEnd, storedSignIn } from "./session-end";
import { syncGiverType } from "./giver-type";
import { secureStorage } from "./secure-storage";
import { fromCache, isMissingColumn, newArrivals, seenFrom, toCache, type Seen, toGifts, toReceipts, toRecurring, type DonationRow, type KindRow, type ReceiptRow, type RecurringRow } from "./live-giving";
import { supabase } from "./supabase";
import { TEST_BUILD } from "./test-build";
import { setDirectoryDemo } from "./directory";
import { SITE_URL, siteUrl } from "./website";
import { fetchCardChargeRates } from "./card-rates";
import { isNetworkError, recordAgreement, reviewerSignIn, signInWithCode, unreadableAnswer } from "./pay-api";

/**
 * Who is using the app, and their real giving.
 *
 *   preview      no live database yet: screens show sample data
 *   signed-out   live, not signed in
 *   agreeing     signed in, but hasn't agreed to the current Terms and Privacy policy
 *   signed-in    live data, read through row-level security (own rows only)
 *
 * Giving history is written by the server when the payment provider confirms a
 * payment (the webhook). The app only reads, and re-reads whenever it comes
 * back to the front, e.g. on the way back from the website after donating.
 */
export type AccountStatus = "preview" | "loading" | "signed-out" | "agreeing" | "signed-in";

/** `fromCache`: what the phone saved last time, shown until fresh data arrives (or while offline). */
type Live = { gifts: Gift[]; recurring: Recurring[]; receipts: Receipt[]; elsewhere: Elsewhere[]; loadedAt: Date; fromCache?: boolean };
type Result = { ok: true; id?: string } | { ok: false; message: string };

type AccountValue = {
  status: AccountStatus;
  email: string | null;
  userId: string | null;
  live: Live | null;
  loadError: boolean;
  refreshing: boolean;
  /**
   * Shown from the phone's stored sign-in, with no live sign-in confirmed yet (offline start, 08/12/2026). Nothing that
   * needs the server can be done until the renewal arrives: Sign out signs out on the phone at once, and deleting the
   * account says to connect first.
   */
  fromPhone: boolean;
  /** Donations that arrived since the donor last looked: the app thanks them. */
  arrived: Gift[];
  dismissArrived(): void;
  /** The sign-in ended without the person pressing Sign out (it ran out or was revoked): the app says so once. */
  signedOutNotice: boolean;
  dismissSignedOutNotice(): void;
  /**
   * Deleting the account (review 06/12/2026): while on, the sign-in ending (the server revokes it) is taken as the
   * person leaving on purpose, so a deleted account never shows "Your gifts and s18A receipts are safe".
   */
  setLeaving(on: boolean): void;
  /** The delete request itself is on its way: until it answers, a renewal never ends the leaving state (setLeaving). */
  setDeleteRunning(on: boolean): void;
  /** The signed-in donor's current access token, so our own server knows who is giving (null when signed out). */
  accessToken(): Promise<string | null>;
  /**
   * The same token while signed in or still to agree to the current Terms: only for deleting the account, which needs
   * no agreement (Apple 5.1.1(v); review 30/11/2026: with accessToken() a person still to agree was sent round in a
   * loop and never deleted). Null when signed out.
   */
  deletionToken(): Promise<string | null>;
  sendCode(email: string): Promise<{ ok: true } | { ok: false; message: string }>;
  verifyCode(email: string, code: string): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Google or Apple, on the provider's own page. Only offered once SOCIAL_SIGN_IN is on. */
  signInWith(provider: "google" | "apple"): Promise<{ ok: true } | { ok: false; message: string }>;
  agree(): Promise<{ ok: true } | { ok: false; message: string }>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
  addElsewhere(e: { cents: number; date: string; recipient: string; label: string | null }): Promise<Result>;
  removeElsewhere(id: string): Promise<Result>;
  setRecurringStatus(id: string, status: "active" | "paused" | "cancelled"): Promise<Result>;
  /** Test builds only: look around as a sample donor, without signing in. The screens show sample data (status "preview"). */
  demo: boolean;
  enterDemo(): void;
  exitDemo(): void;
};

const AccountContext = createContext<AccountValue | null>(null);

const NO_CONNECTION = "We couldn't reach Givezy. Check your connection and try again.";

export function useAccount(): AccountValue {
  const v = useContext(AccountContext);
  if (!v) throw new Error("useAccount must be used inside AccountProvider");
  return v;
}

/** The server hands out at most 1 000 rows at a time: read page by page (up to 5 000). */
async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

async function loadLive(userId: string): Promise<Live> {
  const db = supabase!;
  // Only this person's own donor records: never anything an admin role could see.
  const { data: donors, error: e1 } = await db.from("donors").select("id").eq("user_id", userId);
  if (e1) throw e1;
  const donorIds = (donors ?? []).map((d) => d.id as string);
  // Giving logged by hand belongs to the account itself, not to a donor record.
  const elsewhere = await allPages<ElsewhereRow>((a, b) =>
    db.from("external_giving_entries").select("id, entry_date, recipient_text, amount_cents, kind, label").eq("user_id", userId).order("entry_date", { ascending: false }).order("id").range(a, b),
  );
  const loggedElsewhere = toElsewhere(elsewhere);
  if (donorIds.length === 0) return { gifts: [], recurring: [], receipts: [], elsewhere: loggedElsewhere, loadedAt: new Date() };

  const [donations, recurring, receipts] = await Promise.all([
    // Each donation carries the donor's own label, if they gave one.
    (async () => {
      type Row = DonationRow & { donation_giving_kinds: { kind: string | null; label: string | null } | { kind: string | null; label: string | null }[] | null };
      const read = (columns: string) =>
        allPages<Row>((a, b) =>
          db
            .from("donations")
            .select(`id, paid_at, status, amount_cents, wants_18a, recurring_id, charities(slug, name_en, thank_you_en), donation_giving_kinds(kind, label)${columns}`)
            .in("donor_id", donorIds)
            .eq("status", "paid")
            .order("paid_at", { ascending: false })
            .order("id")
            .range(a, b),
        );
      // What was refunded of each gift in part refunds, and whether it is held off s18A receipts (readable since
      // migration 20261120000001). A server without that migration yet refuses the columns: read the rest rather
      // than lose the whole history (nothing can have been part refunded there).
      // Only that refusal: a dropped connection or any other error shows as a load error, never full amounts with
      // no sign of a refund.
      try {
        return await read(", refunded_cents, receipt_hold");
      } catch (e) {
        if (!isMissingColumn(e, ["refunded_cents", "receipt_hold"])) throw e;
        return read("");
      }
    })(),
    (async () => {
      const columns = "id, amount_cents, contribution_cents, status, needs_gateway_sync, failed_attempts, ended_reason, next_charge_at, charities(slug, name_en)";
      // Whether the donor covers the card charge (readable since migration 20261118120001) and whether Givezy holds it
      // for a disputed payment (20261026000001); the card charge agreed when it was set up and whether the rates have
      // changed since (20261207000011). A server without a migration yet refuses its columns: read the rest rather
      // than lose the whole list. Only that refusal: offline or any other error shows as a load error (the caller
      // throws it), never a list read without the columns.
      const read = (extra: string) => db.from("recurring_donations").select(`${columns}${extra}`).in("donor_id", donorIds);
      const full = await read(", covers_card_charge, held_reason, card_charge_cents, card_charge_changed_at");
      if (!full.error || !isMissingColumn(full.error, ["card_charge_cents", "card_charge_changed_at"])) return full;
      const withCover = await read(", covers_card_charge, held_reason");
      return withCover.error && isMissingColumn(withCover.error, ["covers_card_charge", "held_reason"]) ? read("") : withCover;
    })(),
    db
      .from("s18a_receipts")
      .select("id, tax_year, amount_cents, issued_at, status, reference:details->>receipt_reference, charity_name:details->charity->>legal_name_en")
      .in("donor_id", donorIds)
      .order("issued_at", { ascending: false }),
  ]);
  for (const r of [recurring, receipts]) if (r.error) throw r.error;
  const kinds: KindRow[] = donations.flatMap((d) => {
    const k = Array.isArray(d.donation_giving_kinds) ? d.donation_giving_kinds[0] : d.donation_giving_kinds;
    return k ? [{ donation_id: d.id, kind: k.kind, label: k.label }] : [];
  });
  const recurringRows = (recurring.data ?? []) as unknown as RecurringRow[];
  // Only asked when a monthly donation covers the card charge, so its true monthly amount shows (as on the website).
  const rates = recurringRows.some((r) => r.covers_card_charge === true) ? await fetchCardChargeRates(SITE_URL) : ({ known: false } as const);
  return {
    gifts: toGifts(donations, kinds),
    recurring: toRecurring(recurringRows, rates),
    receipts: toReceipts((receipts.data ?? []) as unknown as ReceiptRow[]),
    elsewhere: loggedElsewhere,
    loadedAt: new Date(),
  };
}

/** Which donations this phone has already shown the donor (ids only, on the phone). */
const seenKey = (userId: string) => `nediv-lev.seen.${userId}`;
async function loadSeen(userId: string): Promise<Seen | null> {
  try {
    const raw = await secureStorage.getItem(seenKey(userId));
    const v = raw ? (JSON.parse(raw) as Partial<Seen>) : null;
    if (!v || !Array.isArray(v.ids)) return null;
    return { ids: v.ids.filter((x): x is string => typeof x === "string"), since: typeof v.since === "string" ? v.since : null };
  } catch {
    return null;
  }
}
async function saveSeen(userId: string, seen: Seen): Promise<void> {
  try {
    await secureStorage.setItem(seenKey(userId), JSON.stringify(seen));
  } catch {
    // Not saved: at worst a thank-you shows again.
  }
}

/** The last giving loaded, on this phone only (secure storage), so the app opens instantly and works offline. */

/** true / false, or null when we couldn't find out (e.g. offline). */
async function hasAgreed(userId: string): Promise<boolean | null> {
  const { data, error } = await supabase!
    .from("consents")
    .select("id")
    .eq("user_id", userId)
    .eq("kind", "account")
    .eq("policy_version", POLICY_VERSION)
    .limit(1);
  if (error) return null;
  return Boolean(data && data.length > 0);
}

const DEMO_KEY = "nediv-lev.demo";

/** Where the sign-in service keeps its sign-in on this phone (its own name for it), or undefined when unknown. */
function signInStorageKey(): string | undefined {
  return supabase ? (supabase.auth as unknown as { storageKey?: string }).storageKey : undefined;
}

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [realStatus, setStatus] = useState<AccountStatus>(supabase ? "loading" : "preview");
  // The demo (test builds only) is remembered on this phone, so it is still there next time the app opens.
  const [demo, setDemo] = useState(false);
  const [demoRead, setDemoRead] = useState(!TEST_BUILD);
  useEffect(() => {
    if (!TEST_BUILD) return;
    secureStorage
      .getItem(DEMO_KEY)
      .then((v) => setDemo(v === "yes"))
      .catch(() => undefined)
      .finally(() => setDemoRead(true));
  }, []);
  const enterDemo = useCallback(() => {
    if (!TEST_BUILD) return;
    setDemo(true);
    void secureStorage.setItem(DEMO_KEY, "yes").catch(() => undefined);
  }, []);
  const exitDemo = useCallback(() => {
    setDemo(false);
    void secureStorage.removeItem(DEMO_KEY).catch(() => undefined);
  }, []);
  // The demo shows the sample charities too, so the sample giving points at charities that exist.
  useEffect(() => setDirectoryDemo(demo), [demo]);
  // Until the phone has said whether the demo is on, nothing is shown as signed out.
  const status: AccountStatus = !demoRead ? "loading" : demo ? "preview" : realStatus;
  const [live, setLive] = useState<Live | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [arrived, setArrived] = useState<Gift[]>([]);
  const lastCached = useRef<string | null>(null);
  // Each sign-in check gets a number; a slow answer for an older one is ignored.
  const settleRun = useRef(0);
  const agreedFor = useRef<string | null>(null);
  const lastUser = useRef<string | null>(null);
  // Set while the person's own Sign out runs, so its SIGNED_OUT event isn't taken for a sign-in that ended by itself.
  const leaving = useRef(false);
  // The whole delete-account flow (setLeaving): kept apart from Sign out's own flag, which Sign out clears when done.
  const deleting = useRef(false);
  const deleteRunning = useRef(false);
  // Start-up found a stored sign-in but no session (offline): the next renewal signs them in (refreshSettles).
  const offlineStart = useRef(false);
  // The status as last settled, for the sign-in events, which arrive outside React's own updates.
  const statusNow = useRef<AccountStatus>(realStatus);
  useLayoutEffect(() => {
    statusNow.current = realStatus;
  }, [realStatus]);
  const [signedOutNotice, setSignedOutNotice] = useState(false);
  // Shown from the phone's stored sign-in, no live sign-in yet (AccountValue.fromPhone).
  const [phoneCopy, setPhoneCopy] = useState(false);
  // Bumped to load the giving again without a change of person or status: the renewal after an offline start (review
  // 08/12/2026: the first load had failed offline, and nothing else asked again, so "couldn't refresh" stayed).
  const [reloadTick, setReloadTick] = useState(0);

  // `fromPhone`: the stored sign-in shown while the check is still trying (offline start, 08/12/2026). Anything that
  // asks the server waits behind that same check, so the agreement is not asked then: unknown, as when offline.
  const settle = useCallback(async (s: Session | null, fromPhone = false) => {
    const run = ++settleRun.current;
    setSession(s);
    setPhoneCopy(Boolean(s) && fromPhone);
    if (!s) {
      agreedFor.current = null;
      setLive(null);
      setLoadError(false);
      setArrived([]);
      setStatus("signed-out");
      return;
    }
    // Someone else signed in: nothing of the last person's stays on screen.
    if (lastUser.current && lastUser.current !== s.user.id) {
      // Their offline copy goes too: without a SIGNED_OUT event nothing else would sweep it.
      void forgetOnSignOut(lastUser.current);
      lastCached.current = null;
      setLive(null);
      setLoadError(false);
      setArrived([]);
    }
    lastUser.current = s.user.id;
    setSignedOutNotice(false);
    offlineStart.current = false;
    deleting.current = false;
    // Signed in again: any note that someone left on purpose has done its job.
    void clearLeftOnPurpose();
    // Someone really signed in: the demo is over.
    setDemo(false);
    void secureStorage.removeItem(DEMO_KEY).catch(() => undefined);
    // Already checked for this person in this session: nothing to ask again.
    if (agreedFor.current === s.user.id || fromPhone) return setStatus("signed-in");
    const agreed = await hasAgreed(s.user.id);
    if (run !== settleRun.current) return;
    if (agreed === false) return setStatus("agreeing");
    // Agreed, or we couldn't check (offline): show their giving. The website
    // still asks for agreement before anything is saved there.
    if (agreed) agreedFor.current = s.user.id;
    setStatus("signed-in");
  }, []);

  useEffect(() => {
    if (!supabase) return;
    // Crash check of 08/12/2026: offline, with a sign-in that needs renewing, the check below keeps trying for about
    // 30 seconds. After a short wait the person is shown as signed in from the phone's stored sign-in, so their saved
    // giving shows at once; the renewal replaces it when the phone is online (TOKEN_REFRESHED, same person), and a
    // sign-in that really ended still arrives as SIGNED_OUT and is handled as before.
    // `checked`: the check answered, or any sign-in event (a sign-out, a renewal) already decided; then the stored
    // sign-in is never shown in its place (review 08/12/2026).
    let checked = false;
    let shownStored = false;
    // `alive`: false once this provider is gone (the app's "Try again" after a failure draws a new one, review
    // 08/12/2026). Work still on its way then changes nothing on the phone or on screen: the new one decides.
    let alive = true;
    const wait = setTimeout(() => {
      const key = signInStorageKey();
      if (!key || checked) return;
      void (async () => {
        const stored = storedSignIn(await secureStorage.getItem(key).catch(() => null));
        // Someone who pressed Sign out (or deleted their account) whose sign-out didn't finish is never shown again:
        // on a shared phone the next person would see them (review 08/12/2026).
        const left = stored ? await leftOnPurpose().catch(() => null) : null;
        if (!alive || checked || !stored || left === stored.user.id || statusNow.current !== "loading") return;
        shownStored = true;
        void settle(stored as unknown as Session, true);
      })();
    }, STARTUP_SIGN_IN_WAIT_MS);
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!alive) return;
        checked = true;
        clearTimeout(wait);
        // Someone who just pressed Sign out on the phone's stored copy: this check was queued before that sign-out, so
        // back online it can answer with the renewed sign-in. Never sign them back in (review 08/12/2026): the
        // sign-out still running in the background removes it, and they stay marked as having left on purpose.
        if (data.session && leaving.current) return;
        if (data.session) return settle(data.session);
        // Still offline after the wait: their saved giving stays on screen until the renewal arrives.
        if (shownStored) return;
        // A sign-in that ended while the app was closed: its SIGNED_OUT event came before the app listened. Only when
        // the stored sign-in is really gone (offline, it is still there and comes back once online). Read before
        // showing signed out, so a renewal arriving meanwhile already finds the offline start (review 06/12/2026).
        const key = signInStorageKey();
        const stored = key ? await secureStorage.getItem(key).catch(() => "unknown") : "unknown";
        if (!alive) return;
        if (stored !== null) offlineStart.current = true;
        await settle(null);
        // The note is read once, and handed on, so the same person is forgotten as was checked.
        const owner = await givingCacheOwner();
        const end = startupEnd({ storedSession: stored !== null, owner, leftOnPurpose: await leftOnPurpose() });
        if (!alive) return;
        if (end.forget) await forgetOnSignOut(null, owner);
        if (end.notice && alive) setSignedOutNotice(true);
      })
      // A session that cannot be read counts as signed out, never an endless loading screen.
      .catch(() => {
        if (!alive) return;
        checked = true;
        clearTimeout(wait);
        if (!shownStored) void settle(null);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // The service's own start-up check ends the same way, offline: no session yet. While the stored sign-in is on
      // screen that is not news; the renewal or a SIGNED_OUT decides.
      if (event === "INITIAL_SESSION" && !s && shownStored) return;
      if (event !== "INITIAL_SESSION") checked = true;
      // A routine token refresh is the same person: no need to re-check anything. After a start-up with no connection
      // (shown as signed out), it is the sign-in coming back: then it is settled like a sign-in.
      // Otherwise (a stray renewal after Sign out, for example) it is ignored: never a session for nobody on screen.
      if (event === "TOKEN_REFRESHED") {
        if (!refreshSettles(statusNow.current, offlineStart.current)) {
          const here = statusNow.current === "signed-in" || statusNow.current === "agreeing";
          if (s && here && s.user.id === lastUser.current) {
            // Shown from the phone after an offline start (or the check couldn't answer): the agreement wasn't asked
            // yet, so the renewed sign-in is settled in full, which asks it (review 08/12/2026).
            if (agreedFor.current !== s.user.id && !deleting.current && !leaving.current) {
              // Their giving is loaded again too: a load tried before the renewal failed (offline), and nothing else
              // would ask again, so "couldn't refresh" would stay on screen (review 08/12/2026).
              void settle(s).then(() => {
                if (alive) setReloadTick((n) => n + 1);
              });
              return;
            }
            setSession(s);
            // The same person's sign-in renewed: the account is still there, so a delete in progress didn't happen
            // (review 06/12/2026); a later ending is theirs to be told about.
            if (deleting.current && !deleteRunning.current) {
              deleting.current = false;
              void clearLeftOnPurpose();
            }
          }
          return;
        }
        offlineStart.current = false;
      }
      // The session ended (they signed out, or it ran out or was revoked): their giving and remembered details do not
      // stay on the phone, the same either way (session-end.ts, 06/12/2026), and an ending they didn't ask for is said
      // on screen. Only this event: a missing session at start-up can just mean the phone is offline.
      if (event === "SIGNED_OUT") {
        lastCached.current = null;
        offlineStart.current = false;
        const deliberate = leaving.current || deleting.current;
        const was = lastUser.current;
        lastUser.current = null;
        void (async () => {
          // After a restart the app doesn't know who it was; the phone's note of whose giving it holds does.
          const whoWas = was ?? (await givingCacheOwner());
          if (!alive) return;
          const end = sessionEnd(event, { deliberate, whoWas });
          if (end.forget) await forgetOnSignOut(was);
          if (end.notice && alive) setSignedOutNotice(true);
        })();
      }
      settle(s);
    });
    return () => {
      alive = false;
      checked = true;
      clearTimeout(wait);
      sub.subscription.unsubscribe();
    };
  }, [settle]);

  const userId = session?.user.id ?? null;
  // Whose data the screens may show right now. A load that finishes after
  // sign-out (or after someone else signs in) is thrown away.
  const currentUser = useRef<string | null>(null);
  const signedInUser = status === "signed-in" ? userId : null;
  useLayoutEffect(() => {
    currentUser.current = signedInUser;
  }, [signedInUser]);
  // The load running now, and whose it is.
  const inFlight = useRef<{ uid: string; job: Promise<void> } | null>(null);
  // One more load queued behind it, shared by everyone who asks while it runs.
  const queued = useRef<{ uid: string; job: Promise<void> } | null>(null);

  const startLoad = useCallback(async (uid: string) => {
    const mine = () => currentUser.current === uid;
    const job = (async () => {
    setRefreshing(true);
    try {
      // Only with this person's live sign-in (review 08/12/2026): after an offline start the screens show the phone's
      // stored sign-in, and a read sent before it is renewed would go without it and come back empty, which must
      // never replace their saved giving. Until then this counts as a load that failed (their copy stays).
      const { data: live } = await supabase!.auth.getSession();
      if (live.session?.user.id !== uid) throw new Error("No live sign-in yet");
      // Donations given with this email before signing up join the account.
      await supabase!.rpc("link_my_donations");
      const next = await loadLive(uid);
      if (!mine()) return;
      setLive(next);
      setLoadError(false);
      // Only write when the giving itself changed (not just the time it was loaded).
      const unchanged = toCache({ ...next, loadedAt: new Date(0) });
      if (unchanged !== lastCached.current) {
        lastCached.current = unchanged;
        await writeGivingCache(uid, toCache(next)).catch(() => undefined);
        // Signed out while that was being written: take it off the phone again.
        if (!mine()) await forgetGivingCache(uid);
      }
      // Thank the donor for anything new since they last looked, then remember it as seen.
      const seen = await loadSeen(uid);
      if (!mine()) return;
      const fresh = newArrivals(next.gifts, seen);
      if (fresh.length) setArrived((a) => [...a, ...fresh.filter((f) => !a.some((x) => x.id === f.id))]);
      await saveSeen(uid, seenFrom(next.gifts));
    } catch {
      if (mine()) setLoadError(true);
    } finally {
      setRefreshing(false);
    }
    })();
    inFlight.current = { uid, job };
    try {
      await job;
    } finally {
      if (inFlight.current?.job === job) inFlight.current = null;
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!supabase || !userId || status !== "signed-in") return;
    const uid = userId;
    const running = inFlight.current;
    // A load already running for this person may have started before the change the caller just made
    // (an entry added, a monthly donation paused), so one more runs after it. Someone else's load is
    // never reused: its results are thrown away when it finishes.
    if (running && running.uid === uid) {
      if (queued.current?.uid !== uid) {
        const job = running.job
          .catch(() => undefined)
          .then(() => {
            if (queued.current?.job === job) queued.current = null;
            return startLoad(uid);
          });
        queued.current = { uid, job };
      }
      return queued.current.job;
    }
    return startLoad(uid);
  }, [userId, status, startLoad]);

  // The "kind of giver" answer given on first open, copied to the account the first time they are signed in.
  useEffect(() => {
    if (status === "signed-in" && userId) void syncGiverType(userId);
  }, [status, userId]);

  // Show what the phone saved last time straight away; fresh data replaces it.
  useEffect(() => {
    if (status !== "signed-in" || !userId) return;
    const uid = userId;
    secureStorage
      .getItem(cacheKey(uid))
      .then((raw) => {
        const cached = fromCache(raw);
        if (cached && currentUser.current === uid) setLive((l) => l ?? { ...cached, fromCache: true });
      })
      .catch(() => undefined);
  }, [status, userId]);

  // Load once signed in, and again each time the app comes back to the front (and after the renewal that follows an
  // offline start: reloadTick).
  useEffect(() => {
    if (status !== "signed-in") return;
    refresh();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") refresh();
    });
    return () => sub.remove();
  }, [status, refresh, reloadTick]);

  // Stable while the sign-in state is the same, so screens can ask the server once.
  const accessToken = useCallback(async () => {
    if (!supabase || status !== "signed-in") return null;
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }, [status]);
  // Never throws (crash check 08/12/2026): a phone whose secure storage failed left delete-account stuck on its
  // working state. No token asks the person to sign in again, which is the right answer there.
  const deletionToken = useCallback(async () => {
    if (!supabase || !mayDeleteAs(status)) return null;
    try {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    } catch {
      return null;
    }
  }, [status]);

  // Stable, so the delete screen can turn it off when it closes (and only then).
  const setLeaving = useCallback((on: boolean) => {
    deleting.current = on;
    if (on) void markLeftOnPurpose(lastUser.current);
    else void clearLeftOnPurpose();
  }, []);

  const setDeleteRunning = useCallback((on: boolean) => {
    deleteRunning.current = on;
  }, []);

  const value = useMemo<AccountValue>(
    () => ({
      status,
      email: session?.user.email ?? null,
      userId: session?.user.id ?? null,
      live,
      loadError,
      refreshing,
      fromPhone: phoneCopy,
      arrived,
      dismissArrived: () => setArrived([]),
      signedOutNotice,
      dismissSignedOutNotice: () => setSignedOutNotice(false),
      setLeaving,
      setDeleteRunning,
      accessToken,
      deletionToken,
      async sendCode(email) {
        if (!supabase) return { ok: false, message: "Sign-in isn't available in this preview." };
        // The email holds a code (typed here) and a link for website sign-ins. A link tapped from an
        // app request lands on a website page that says to go back and type the code (18/11/2026).
        const back = siteUrl(SITE_URL, "/login/app");
        const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, ...(back ? { emailRedirectTo: back } : {}) } });
        if (!error) return { ok: true };
        if (error.status === 429) return { ok: false, message: "Too many sign-in emails for now. Please use the newest code you have, or try again later." };
        // Supabase down (an AuthRetryableFetchError with a 5xx status) is not the phone's connection (24/11/2026).
        if (typeof error.status === "number" && error.status >= 500) return { ok: false, message: "We couldn't send the code just now. Nothing is wrong with your address. Please try again in a minute." };
        if (isNetworkError(error)) return { ok: false, message: NO_CONNECTION };
        if (unreadableAnswer(error)) return { ok: false, message: "We couldn't send the code just now. Nothing is wrong with your address. Please try again in a minute." };
        return { ok: false, message: "We couldn't send the code. Please check the address and try again in a minute." };
      },
      async verifyCode(email, code) {
        if (!supabase) return { ok: false, message: "Sign-in isn't available in this preview." };
        const client = supabase;
        // The app reviewer's fixed code (22/11/2026): our server answers only for the reviewer's email, while switched on.
        return signInWithCode({
          verifyCode: () => client.auth.verifyOtp({ email: email.trim(), token: code, type: "email" }),
          isNetworkError,
          offline: `${NO_CONNECTION} Your code still works for a short while, so try again once you're connected.`,
          reviewer: () => reviewerSignIn(SITE_URL, email, code),
          verifyToken: (tokenHash, type) => client.auth.verifyOtp({ token_hash: tokenHash, type }),
        });
      },
      async signInWith(provider) {
        if (!supabase) return { ok: false, message: "Sign-in isn't available in this preview." };
        const returnTo = Linking.createURL("auth");
        const { data, error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: returnTo, skipBrowserRedirect: true } });
        if (error || !data.url) return { ok: false, message: "That sign-in isn't available right now. Please use your email." };
        const r = await WebBrowser.openAuthSessionAsync(data.url, returnTo);
        if (r.type !== "success") return { ok: false, message: "Sign-in was cancelled." };
        const code = new URL(r.url).searchParams.get("code");
        if (!code) return { ok: false, message: "That sign-in didn't finish. Please try again, or use your email." };
        const { error: e2 } = await supabase.auth.exchangeCodeForSession(code);
        return e2 ? { ok: false, message: "That sign-in didn't finish. Please try again, or use your email." } : { ok: true };
      },
      async agree() {
        if (!supabase || !session) return { ok: false, message: "Please sign in again." };
        // Recorded by our server for the version this app shows (24/11/2026), never written from the phone.
        if (!SITE_URL) return { ok: false, message: "We couldn't save that. Please try again." };
        const r = await recordAgreement(SITE_URL, session.access_token, POLICY_VERSION).catch(() => ({ ok: false as const, message: "We couldn't reach Givezy, so that wasn't saved. Check your connection and try again." }));
        if (!r.ok) return r;
        agreedFor.current = session.user.id;
        setStatus("signed-in");
        return { ok: true };
      },
      refresh,
      demo,
      enterDemo,
      exitDemo,
      async signOut() {
        // Their giving and remembered details don't stay on the phone once they sign out (goals and
        // income are kept, by design: "stay on this phone", under their own user id). The same as when a sign-in
        // simply ends (session-end.ts).
        // Marked as theirs from the start: the SIGNED_OUT event it sends is then not taken for a sign-in that ended by
        // itself, so no "You've been signed out" notice.
        leaving.current = true;
        offlineStart.current = false;
        // Shown from the phone's stored sign-in (offline start): the service's own sign-out waits behind the renewal
        // that is still trying, which kept "Signing out" on screen for 30 to 90 seconds (review 08/12/2026). So it
        // signs out on this phone at once, as when the service's sign-out fails, and that sign-out finishes in the
        // background. Its SIGNED_OUT still counts as the person leaving (no notice) until it is done.
        if (phoneCopy && supabase) {
          const client = supabase;
          const who = session?.user.id ?? null;
          setSignedOutNotice(false);
          try {
            await markLeftOnPurpose(who);
            await forgetOnSignOut(who);
            lastCached.current = null;
            const key = signInStorageKey();
            if (key) await secureStorage.removeItem(key).catch(() => undefined);
          } finally {
            // Whatever happened above, they are signed out on screen and the service's sign-out still runs.
            lastUser.current = null;
            await settle(null);
          }
          void client.auth
            .signOut({ scope: "local" })
            .catch(() => undefined)
            .finally(() => {
              leaving.current = false;
            });
          return;
        }
        try {
          setSignedOutNotice(false);
          // Noted on the phone first: if forgetting fails part way, the next start finishes it without a notice.
          await markLeftOnPurpose(session?.user.id ?? null);
          await forgetOnSignOut(session?.user.id ?? null);
          lastCached.current = null;
          if (supabase) {
            // Offline with an expired sign-in, Supabase's sign-out answers with an error and keeps the session on the
            // phone (fresh review, 25/11/2026): once back online the same person would be signed in again, and on a
            // shared phone the next person would be in their account. So the session is removed from the phone here
            // too, and the app shows signed out whatever the server said.
            // This phone only (30/11/2026): the website and other devices stay signed in, as on the website.
            const { error } = await supabase.auth.signOut({ scope: "local" }).catch((e: unknown) => ({ error: e }));
            if (error) {
              const key = signInStorageKey();
              if (key) await secureStorage.removeItem(key).catch(() => undefined);
              // No SIGNED_OUT comes on this path: nobody is the last person any more (review 06/12/2026).
              lastUser.current = null;
              await settle(null);
            }
          }
        } finally {
          leaving.current = false;
        }
        setLive(null);
        setLoadError(false);
        setArrived([]);
      },
      async addElsewhere(e) {
        if (!supabase || !session) return { ok: false, message: "Please sign in again." };
        const { data, error } = await supabase.from("external_giving_entries").insert({
          user_id: session.user.id,
          amount_cents: e.cents,
          entry_date: e.date,
          recipient_text: e.recipient,
          label: e.label,
        }).select("id").single();
        if (error) return { ok: false, message: "We couldn't save that. Check your connection and try again." };
        await refresh();
        return { ok: true, id: (data as { id?: string } | null)?.id };
      },
      async removeElsewhere(id) {
        if (!supabase || !session) return { ok: false, message: "Please sign in again." };
        const { error } = await supabase.from("external_giving_entries").delete().eq("id", id).eq("user_id", session.user.id);
        if (error) return { ok: false, message: "We couldn't remove that. Please try again." };
        await refresh();
        return { ok: true };
      },
      async setRecurringStatus(id, status) {
        if (!supabase || !session) return { ok: false, message: "Please sign in again." };
        const { error } = await supabase.rpc("set_my_recurring_status", { p_id: id, p_status: status });
        // A monthly donation held while a disputed payment is looked into, or with no card left to charge, says so (from the database).
        if (error) return { ok: false, message: recurringFailureMessage(error.message) };
        await refresh();
        return { ok: true };
      },
    }),
    [status, session, live, loadError, refreshing, phoneCopy, refresh, arrived, signedOutNotice, setLeaving, setDeleteRunning, accessToken, deletionToken, demo, enterDemo, exitDemo, settle],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}
