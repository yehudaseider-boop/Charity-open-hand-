import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useAccount } from "./account";
import { MESSAGES_LIMIT, isMissingTable, markedRead, toMessages, withStop, type CharityMessage, type MessageRow } from "./charity-messages";
import { changedStop, loadedStops, refreshStops, unsureStops, useSharedStops } from "./news-stops-store";
import { requestNewsStops, setNewsStop, undoNewsStop, type NewsStop, type NewsStopResult } from "./pay-api";
import { supabase } from "./supabase";
import { SITE_URL } from "./website";

/**
 * The signed-in donor's messages from charities (24/11/2026). Read as them: row-level security returns only their own,
 * so nobody can see another donor's. Before the database change has run there are none (never an error). Read again
 * whenever the app comes back to the front, and on Try again.
 *
 * Preview (sample data, for reviewing screens): two sample messages, or `?messages=none|one|long` for each state.
 *
 * "Stop news and messages from this charity" (store-rules check, 04/12/2026): which charities the donor stopped comes
 * from our server with the messages (the same list that hides their news); stopping and turning back on is saved by our
 * server, as the email stop link saves it. Every screen shares the same list (news-stops-store), so a Stop on Messages
 * shows on Home at once. In the preview it changes only on this phone; `?stop=charity|stopped` starts the first sample
 * charity with the charity's own block or the donor's own stop, to review those cards.
 */

const sampleSent = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000);
function sampleMessages(which: string | undefined): CharityMessage[] {
  if (which === "none") return [];
  const short: CharityMessage = {
    id: "sample-1",
    charityName: "Northcliff Meals Fund",
    charityId: "sample-charity-1",
    slug: "northcliff-meals-fund",
    subject: "Thank you for your gift this month",
    body: "Thank you for standing with the families we cook for. Your gift helps us keep the kitchen running each week, and it means a lot to our volunteers.",
    sentAt: sampleSent(0),
    read: false,
  };
  const long: CharityMessage = {
    id: "sample-2",
    charityName: "Linksfield Learning Centre and Holiday Reading Programme for Young Learners",
    charityId: "sample-charity-2",
    slug: "linksfield-learning-centre",
    subject: "A thank-you from all of us at the learning centre, for this whole tax year of giving",
    body: [
      "Thank you for giving to the learning centre this tax year. Because of donors like you, our after-school classes stayed open through every term, and the reading corner is busy every afternoon.",
      "Our tutors asked us to pass on their thanks too. Many of them started as learners here, and they know what a steady place to learn means.",
      "If you are ever nearby, you are welcome to visit on a Saturday morning and see the classes for yourself. Reply to our email and we will set a time.",
      "Thank you for being part of this with us.",
    ].join("\n\n"),
    sentAt: sampleSent(9),
    read: true,
  };
  if (which === "one") return [short];
  if (which === "long") return [long];
  return [short, long];
}

export function useCharityMessages() {
  const account = useAccount();
  const preview = account.status === "preview";
  const signedIn = account.status === "signed-in";
  const live = supabase !== null && signedIn;
  // Same ?state=empty as the other screens (walk-through, 25/11/2026: it was ignored here); ?messages=none works as before.
  const { messages: asked, state, stop: previewStop } = useLocalSearchParams<{ messages?: string; state?: string; stop?: string }>();
  const which = asked ?? (state === "empty" ? "none" : undefined);
  const [loaded, setLoaded] = useState<{ owner: string; list: CharityMessage[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sample, setSample] = useState<CharityMessage[] | null>(null);
  // This donor's stops by charity, and their kind, by owner, so another person on this phone never sees someone else's.
  const stops = useSharedStops();
  const [saving, setSaving] = useState<string | null>(null);
  const owner = account.userId;
  const { accessToken } = account;

  // The preview's starting stop for the first sample charity (`?stop=charity|stopped`), to review those cards.
  useEffect(() => {
    if (!preview || !previewStop) return;
    const start: NewsStop | null = previewStop === "charity" ? "charity" : previewStop === "stopped" ? "stop_link" : null;
    loadedStops(null, start ? new Map([["sample-charity-1", start]]) : new Map());
  }, [preview, previewStop]);

  useEffect(() => {
    if (!live) return;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") setAttempt((n) => n + 1);
    });
    return () => sub.remove();
  }, [live]);

  useEffect(() => {
    if (!live || !owner) return;
    let current = true;
    (async () => {
      const { data, error } = await supabase!
        .from("donor_messages")
        .select("id, subject, body, sent_at, read_at, charity_id, charities(name_en, slug)")
        .order("sent_at", { ascending: false })
        .limit(MESSAGES_LIMIT);
      if (!current) return;
      if (error && !isMissingTable(error)) {
        setFailed(true);
        return;
      }
      setFailed(false);
      setLoaded({ owner, list: error ? [] : toMessages((data ?? []) as MessageRow[]) });
      // Which charities they stopped, and how. If our server can't say, each card offers Stop (saving it again changes
      // nothing). One request for every screen asking at once; an answer older than a saved change is not used.
      await refreshStops(owner, () => stopsFromServer(accessToken));
    })().catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [live, owner, attempt, accessToken]);

  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((n) => n + 1);
  }, []);

  /** Marks one read: shown straight away; if saving fails it simply shows as new again next time. */
  const markRead = useCallback(
    (id: string) => {
      if (preview) {
        setSample((s) => markedRead(s ?? sampleMessages(which), id));
        return;
      }
      if (!live) return;
      setLoaded((l) => (l ? { ...l, list: markedRead(l.list, id) } : l));
      void Promise.resolve(supabase!.from("donor_messages").update({ read_at: new Date().toISOString() }).eq("id", id).is("read_at", null)).catch(() => undefined);
    },
    [preview, live, which],
  );

  /**
   * Stops, turns back on (`true`/`false`), or undoes an earlier change exactly (`{ undo }`, the id our server answered
   * with) for one charity. Shown only once saved: the answer says what is in place now and whether anything changed,
   * and the screen says what happened (with Undo) or what went wrong.
   */
  const setStop = useCallback(
    async (charityId: string, change: boolean | { undo: string }): Promise<NewsStopResult> => {
      if (preview) {
        // The preview's Undo id is what was there before, so Undo puts exactly that back.
        const before = stops.owner === null ? stops.map.get(charityId) : undefined;
        let now: NewsStop | null;
        if (typeof change === "object") now = change.undo === "none" ? null : (change.undo as NewsStop);
        else if (before === "charity" || (change && before === "stop_link") || (!change && before !== "stop_link")) return { ok: true, stop: before ?? null, changed: false, undo: null };
        else now = change ? "stop_link" : null;
        changedStop(null, charityId, now);
        return { ok: true, stop: now, changed: true, undo: typeof change === "object" ? null : (before ?? "none") };
      }
      if (!live || !owner) return { ok: false, message: "Please sign in again. Nothing was changed." };
      setSaving(charityId);
      try {
        const token = await accessToken();
        if (!SITE_URL || !token) return { ok: false, message: "Please sign in again. Nothing was changed." };
        const r = typeof change === "object" ? await undoNewsStop(SITE_URL, token, charityId, change.undo) : await setNewsStop(SITE_URL, token, charityId, change);
        if (r.ok && r.changed) changedStop(owner, charityId, r.stop);
        else if (r.ok) loadedStops(owner, withStop(stops.owner === owner ? stops.map : new Map(), charityId, r.stop));
        else if (r.reload) {
          // It may or may not have been saved: read the stops again so the cards show what is true.
          unsureStops(owner);
          void refreshStops(owner, () => stopsFromServer(accessToken));
        }
        return r;
      } finally {
        setSaving(null);
      }
    },
    [preview, live, owner, accessToken, stops],
  );

  const stopsNow = (preview ? stops.owner === null : stops.owner === owner) ? stops.map : new Map<string, NewsStop>();
  if (preview) return { live: false, messages: sample ?? sampleMessages(which), failed: false, retry, markRead, stops: stopsNow, saving, setStop };
  // Someone else signed in on this phone: nothing until theirs has loaded.
  const messages = live && loaded?.owner === owner ? loaded.list : null;
  return { live, messages: live ? messages : [], failed: live && failed && !messages, retry, markRead, stops: stopsNow, saving, setStop };
}

async function stopsFromServer(accessToken: () => Promise<string | null>) {
  const token = SITE_URL ? await accessToken() : null;
  return SITE_URL && token ? requestNewsStops(SITE_URL, token).catch(() => null) : null;
}

// Home and Messages take it from here, with the hook.
export { stopWithUndo } from "./charity-messages";
