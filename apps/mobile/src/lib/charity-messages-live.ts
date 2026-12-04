import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useAccount } from "./account";
import type { UndoMessage } from "@/components/undo-toast";
import { MESSAGES_LIMIT, isMissingTable, markedRead, restartedLine, stoppedLine, toMessages, withStop, type CharityMessage, type MessageRow } from "./charity-messages";
import { requestNewsStops, setNewsStop, type NewsStop } from "./pay-api";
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
 * server, as the email stop link saves it. In the preview it only changes on this screen.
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
  const { messages: asked, state } = useLocalSearchParams<{ messages?: string; state?: string }>();
  const which = asked ?? (state === "empty" ? "none" : undefined);
  const [loaded, setLoaded] = useState<{ owner: string; list: CharityMessage[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sample, setSample] = useState<CharityMessage[] | null>(null);
  // This donor's stops by charity, and their kind, by owner, so another person on this phone never sees someone else's.
  const [stops, setStops] = useState<{ owner: string | null; map: Map<string, NewsStop> }>({ owner: null, map: new Map() });
  const [saving, setSaving] = useState<string | null>(null);
  const owner = account.userId;
  const { accessToken } = account;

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
      // Which charities they stopped, and how. If our server can't say, each card offers Stop (saving it again changes nothing).
      const token = SITE_URL ? await accessToken() : null;
      const map = SITE_URL && token ? await requestNewsStops(SITE_URL, token).catch(() => null) : null;
      if (current && map) setStops({ owner, map });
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
   * Stops (or turns back on) news and messages from one charity. Shown only once saved: the answer says whether it
   * was, and the screen says what happened (with Undo) or what went wrong (nothing was changed then).
   */
  const setStop = useCallback(
    async (charityId: string, stop: boolean): Promise<{ ok: true; stop: NewsStop | null } | { ok: false; message: string }> => {
      if (preview) {
        const now = stop ? "stop_link" : null;
        setStops((s) => ({ owner: null, map: withStop(s.map, charityId, now) }));
        return { ok: true, stop: now };
      }
      if (!live || !owner) return { ok: false, message: "Please sign in again. Nothing was changed." };
      setSaving(charityId);
      try {
        const token = await accessToken();
        if (!SITE_URL || !token) return { ok: false, message: "Please sign in again. Nothing was changed." };
        const r = await setNewsStop(SITE_URL, token, charityId, stop);
        if (r.ok) setStops((s) => ({ owner, map: withStop(s.owner === owner ? s.map : new Map(), charityId, r.stop) }));
        return r;
      } finally {
        setSaving(null);
      }
    },
    [preview, live, owner, accessToken],
  );

  const stopsNow = preview || stops.owner === owner ? stops.map : new Map<string, NewsStop>();
  if (preview) return { live: false, messages: sample ?? sampleMessages(which), failed: false, retry, markRead, stops: stopsNow, saving, setStop };
  // Someone else signed in on this phone: nothing until theirs has loaded.
  const messages = live && loaded?.owner === owner ? loaded.list : null;
  return { live, messages: live ? messages : [], failed: live && failed && !messages, retry, markRead, stops: stopsNow, saving, setStop };
}

type SetStop = (charityId: string, stop: boolean) => Promise<{ ok: true; stop: NewsStop | null } | { ok: false; message: string }>;

/**
 * What a card's Stop or Turn back on does on a screen: saves it, then shows what just happened with Undo (the
 * dashboard's pattern), or what went wrong, in which case nothing was changed. Home and Messages both use it.
 */
export function stopWithUndo(setStop: SetStop, show: (u: UndoMessage | null) => void) {
  const run = async (m: CharityMessage, stop: boolean): Promise<void> => {
    if (!m.charityId) return;
    const r = await setStop(m.charityId, stop);
    if (!r.ok) return show({ text: r.message });
    show({
      text: stop ? stoppedLine(m.charityName) : restartedLine(m.charityName, r.stop),
      label: "Undo",
      run: () => {
        show(null);
        void run(m, !stop);
      },
    });
  };
  return run;
}
