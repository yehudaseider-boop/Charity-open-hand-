import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { RaisingNowRow } from "@/components/raising-now";
import { pullToRefresh, RefreshDrops } from "@/components/refresh-drops";
import { yourCampaigns } from "@/lib/campaign-feed";
import { bigAmountSize, NARROW_SCREEN } from "@/lib/amount-size";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Blob } from "@/components/blob";
import { Bubbles } from "@/components/people";
import { Button } from "@/components/button";
import { CharityPhotoCard } from "@/components/charity-photo-card";
import { NewsCard } from "@/components/charity-news";
import { MessageCard } from "@/components/charity-message";
import { stopWithUndo, useCharityMessages } from "@/lib/charity-messages-live";
import { HOME_MESSAGES, unreadCount } from "@/lib/charity-messages";
import { GoalRing } from "@/components/goal-ring";
import { AccountIcon, ChevronIcon, ReceiptsIcon } from "@/components/icons";
import { UndoToast, type UndoMessage } from "@/components/undo-toast";
import { useStatusCover } from "@/components/status-cover";
import { Logo } from "@/components/logo";
import { EmptyState, ErrorState, LoadingNote, OfflineNote, SkeletonBlock } from "@/components/states";
import { useScreenState } from "@/lib/screen-state";
import { Text } from "@/components/text";
import { gifts as sampleGifts, givenElsewhere as sampleElsewhere, receipts as sampleReceipts, recurring as sampleRecurring, sampleGoals } from "@/data/giving";
import { useAccount } from "@/lib/account";
import { useCharityNews, useDirectory } from "@/lib/directory";
import { charitiesGivenTo, newsFeed } from "@/lib/charity-news";
import { ddmmyyyy, rand, jhbToday } from "@/lib/format";
import { taxYearFor, taxYearName } from "@/lib/tax-year";
import { openGiveScreen } from "@/lib/give-entry";
import { homeNextStep } from "@/lib/home-next-step";
import { counts, goalProgress, type Goal } from "@/lib/goals";
import { loadGoals } from "@/lib/goals-store";
import { loadIncome } from "@/lib/income-store";
import { inCause, savedCharities } from "@/lib/live-charities";
import { GIVING_LOAD_ERROR, givingLoadState, monthlyAmountLine, monthlyWebsiteExtraMark, nextChargeText } from "@/lib/live-giving";
import { loadCausePrefs } from "@/lib/cause-prefs";
import { dismissGoalCard, goalCardDismissed, goalCardUndoText, undoDismissGoalCard } from "@/lib/first-run";
import { useReminder } from "@/lib/reminder";
import type { IncomeEntry } from "@/lib/ledger";
import { useSaved } from "@/lib/saved";
import { useStoredRecord } from "@/lib/use-stored-record";
import { colors, fonts, radius, space, tabular, touch } from "@/theme/tokens";

const noGoals: Goal[] = [];
const noIncome: IncomeEntry[] = [];

/**
 * Home: a hello, the donor's main goal as a ring on a blue card, their causes as photo cards, and a
 * reminder that s18A receipts arrive on their own. Goals and income stay on this phone.
 */
export default function Home() {
  const insets = useSafeAreaInsets();
  const status = useStatusCover();
  const { width } = useWindowDimensions();
  const account = useAccount();
  const preview = account.status === "preview";
  const signedIn = account.status === "signed-in";
  const owner = signedIn ? account.userId : null;
  const ownerKnown = !preview && account.status !== "loading" && account.status !== "agreeing";
  const goals = useStoredRecord<Goal[]>({ enabled: !preview && ownerKnown, waiting: !preview && !ownerKnown, owner, load: loadGoals, initial: preview ? sampleGoals : noGoals });
  // Income logged on the Progress tab, so a goal set as a share of income shows its real target here.
  const income = useStoredRecord<IncomeEntry[]>({ enabled: !preview && ownerKnown, waiting: !preview && !ownerKnown, owner, load: loadIncome, initial: noIncome });
  const directory = useDirectory();
  const demoState = useScreenState();
  const all = preview && demoState === "empty" ? [] : (directory.data?.charities ?? []);
  const saved = savedCharities(useSaved().slugs, all);
  // The causes picked when the app was first opened (on this phone only).
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    loadCausePrefs().then(setPicked);
  }, []);
  const inPicked = picked.length ? all.filter((c) => picked.some((id) => inCause(c, id))) : [];
  // "Your causes": the charities they saved, else ones in the causes they picked, else a few to start with.
  const causes = (saved.length ? saved : inPicked.length ? inPicked : all).slice(0, 8);

  // Whether the donor's giving has loaded, read as Progress reads it (20/11/2026): until it has, the goal shows no
  // numbers (never "R0 of R12 000 · 0 gifts"), and a failed load says so with Try again.
  const givingState = preview ? "ready" : givingLoadState({ status: account.status, hasLive: account.live !== null, loadError: account.loadError });
  const gifts = preview ? sampleGifts : (account.live?.gifts ?? []);
  const elsewhere = preview ? sampleElsewhere : (account.live?.elsewhere ?? []);
  // "First gift" only when we know: fresh giving from the server with none in it (not while it loads or fails).
  const firstGift = preview ? demoState === "empty" : account.status === "signed-in" && account.live !== null && !account.live.fromCache && gifts.length === 0;
  const goal = goals.value[0] ?? null;
  // At a glance, quieter than the goal card: one list, a full-width row each, so nothing is ever cut short.
  // Each row opens the exact place it is about: its section on Progress, or the Receipts page.
  // "Through Givezy" because the goal above also counts giving logged elsewhere, so the two totals can differ.
  const monthlyList = preview ? sampleRecurring : (account.live?.recurring ?? []);
  // Only receipts that can be downloaded count here; a withdrawn one still shows on the Receipts page.
  const receiptList = (preview ? sampleReceipts : (account.live?.receipts ?? [])).filter((r) => !r.withdrawn);
  const thisYear = taxYearFor(jhbToday());
  const yearGifts = gifts.filter((g) => taxYearFor(g.date) === thisYear);
  const yearCents = yearGifts.reduce((n, g) => n + g.cents, 0);
  const nextMonthly = monthlyList.filter((r) => r.status === "active" && r.nextDate).sort((a, b) => (a.nextDate as Date).getTime() - (b.nextDate as Date).getTime())[0] ?? null;
  // A monthly donation with an amount added on our website collects more than its line: said right under it, never
  // as a sum (review 07/12/2026).
  const glance: { key: string; title: string; value: string; note?: string; sub: string; to: string }[] = [
    yearGifts.length ? { key: "year", title: "Given through Givezy", value: rand(yearCents), sub: `${taxYearName(thisYear)} tax year · ${yearGifts.length} ${yearGifts.length === 1 ? "gift" : "gifts"}`, to: "/giving?section=year" } : null,
    nextMonthly ? { key: "next", title: "Next monthly donation", value: monthlyAmountLine(nextMonthly), ...(monthlyWebsiteExtraMark(nextMonthly) ? { note: monthlyWebsiteExtraMark(nextMonthly) as string } : {}), sub: `${(nextMonthly.nextDate as Date).getTime() < jhbToday().getTime() ? nextChargeText(nextMonthly.nextDate as Date, jhbToday()) : ddmmyyyy(nextMonthly.nextDate as Date)} · ${nextMonthly.charityName}`, to: "/giving?section=monthly" } : null,
    receiptList.length ? { key: "receipts", title: "s18A receipts", value: `${receiptList.length}`, sub: "To download", to: "/receipts" } : null,
  ].filter((x): x is NonNullable<typeof x> => x !== null);
  // No goal yet: a gentle card the donor can dismiss. Once dismissed it stays gone (and nothing pops up).
  // While the choice is being read it stays hidden, so it never flashes up and away.
  const reminder = useReminder();
  const [cardGone, setCardGone] = useState<boolean | null>(null);
  // "Not now" can be taken back (QA 02/12/2026): what just happened, with Undo, as on Progress.
  const [undo, setUndo] = useState<UndoMessage | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 10_000);
    return () => clearTimeout(t);
  }, [undo]);
  useEffect(() => {
    goalCardDismissed().then(setCardGone);
  }, []);
  const hideGoalCard = !preview && goals.status === "ready" && !goal && cardGone !== false;
  // Giving failed to load: said once, in the goal card when there is a goal to show, else where the rows go.
  const givingErrorInCard = givingState === "error" && goals.status === "ready" && goal !== null && account.status !== "agreeing";
  const progress = goal ? goalProgress(goal, [...gifts, ...elsewhere], income.value, jhbToday()) : null;
  const counted = goal && progress ? [...gifts, ...elsewhere].filter((g) => g.date >= progress.window.start && g.date <= progress.window.end && counts(goal, g.label)).length : 0;
  const pct = progress?.targetCents ? Math.floor((progress.givenCents * 100) / progress.targetCents) : 0;
  // Signed out, the person icon, not a "?" that reads as Help (QA 02/12/2026).
  const initial = (account.email ?? (preview ? "Sarah" : "")).slice(0, 1).toUpperCase();
  // News from the charities they gave to (08/11/2026): only when there is some, so Home never shows an empty box.
  const gaveTo = charitiesGivenTo(gifts, monthlyList);
  // "Your first gift" only when we know there are none (firstGift); "give again" once their gifts are here; otherwise
  // a plain way to a cause, never a wrong claim while their giving loads.
  const next = firstGift ? ({ kind: "first" } as const) : homeNextStep(gifts, givingState === "ready" && gifts.length > 0);
  const heroLine =
    next.kind !== "again"
      ? "Find a checked charity you care about and give in a few taps."
      : `You gave ${rand(next.cents)} to ${next.charityName} on ${ddmmyyyy(next.date)}.`;
  const charityNews = useCharityNews(gaveTo.map((c) => c.slug));
  // Messages from charities (24/11/2026): the newest few on Home, every one on the Messages page.
  const charityMessages = useCharityMessages();
  const homeMessages = preview && demoState !== "ready" ? [] : (charityMessages.messages ?? []).slice(0, HOME_MESSAGES);
  const unreadMessages = unreadCount(charityMessages.messages ?? []);
  const stopMessages = stopWithUndo(charityMessages.setStop, setUndo);
  const news = charityNews.news && !(preview && demoState !== "ready") ? newsFeed(gaveTo, charityNews.news, jhbToday(), charityNews.live ? undefined : Infinity) : [];
  // Live campaign bars from the charities they gave to or saved (11/11/2026): real campaigns only, and only when there are some.
  const raising = preview && demoState !== "ready" ? [] : yourCampaigns(all, gaveTo.map((c) => c.slug), saved.map((c) => c.slug));
  const hideReminderOffer = async () => {
    const before = reminder.settings;
    if (!(await reminder.notNow())) return setUndo({ text: "We couldn't save that on this phone, so the offer may show again. Nothing else was changed." });
    setUndo({
      text: "No payday reminder. You can choose a day in Account any time.",
      label: "Undo",
      run: () => {
        setUndo(null);
        if (before) void reminder.restore(before).then((ok) => setUndo({ text: ok ? "Taken back. The offer is back." : "We couldn't put it back. Choose a day in Account instead." }));
      },
    });
  };
  const refreshing = directory.refreshing || account.refreshing;
  const refresh = () => {
    void directory.refresh();
    void account.refresh();
  };

  return (
    <>
      <RefreshDrops active={refreshing} top={insets.top + 6} />
      <ScrollView style={styles.screen} onScroll={status.onScroll} scrollEventThrottle={16} refreshControl={preview ? undefined : pullToRefresh(refreshing, refresh)} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: 40, gap: space.block }}>
        <View style={[styles.gutter, styles.top]}>
          <Logo width={104} />
          <Pressable onPress={() => router.push("/account")} accessibilityRole="button" accessibilityLabel="Your account" style={styles.avatar}>
            {initial ? <Text style={styles.avatarText}>{initial}</Text> : <AccountIcon size={22} color={colors.blue} />}
          </Pressable>
        </View>

        {/* Offline or the refresh failed: say these are the numbers saved last time, as Progress and Receipts do. */}
        {!preview && account.live && account.loadError ? (
          <View style={styles.gutter}><OfflineNote savedAt={account.live.loadedAt} /></View>
        ) : !preview && directory.offlineSince ? (
          <View style={styles.gutter}><OfflineNote savedAt={directory.offlineSince} /></View>
        ) : null}

        {/* The hello, in the For charities page's look (30/10/2026): a soft card, the key word in blue,
            people giving, and dots and rings drifting round them. */}
        <View style={styles.gutter}>
          {/* One next step for this donor (22/11/2026): their first cause, or giving again to the charity they gave to last.
              The splashes stay clear of the words and the button. */}
          <View style={styles.hero}>
            <Bubbles
              items={[
                { size: 150, color: colors.peach, at: { right: -50, top: -40 } },
                { size: 12, color: colors.orange, float: true, at: { right: 14, top: 14 } },
              ]}
            />
            <Text variant="h1" accessibilityRole="header" style={styles.heroTitle}>
              {next.kind === "browse" ? (
                <>Ready to do some <Text variant="h1" style={styles.key}>good</Text>?</>
              ) : next.kind === "first" ? (
                <>Ready for your <Text variant="h1" style={styles.key}>first gift</Text>?</>
              ) : (
                <>Ready to give <Text variant="h1" style={styles.key}>again</Text>?</>
              )}
            </Text>
            <View style={styles.heroRow}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.heroLine}>{heroLine}</Text>
              </View>
            </View>
            {next.kind !== "again" ? (
              <Button variant="cta" label="Find a cause" onPress={() => router.push("/discover")} />
            ) : (
              <View style={{ gap: 4 }}>
                <Button variant="cta" label="Give again" accessibilityLabel={`Give again to ${next.charityName}`} onPress={() => openGiveScreen(next.slug)} />
                <Pressable onPress={() => router.push("/discover")} accessibilityRole="link" hitSlop={8} style={styles.heroLink}>
                  <Text style={styles.heroLinkText}>Or find another cause</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>

        {/* The main goal, as a ring on blue. Without a goal it is a soft invitation that can be dismissed. */}
        {hideGoalCard ? null : <View style={styles.gutter}>
          <View style={styles.goalCard}>
            <Blob size={100} color={colors.orange} rotate={20} style={{ right: -55, top: -60 }} />
            <Blob size={90} color={colors.lilac} rotate={-15} stretch={1.2} style={{ left: -50, bottom: -60 }} />
            {goals.status === "problem" && !preview ? (
              <View style={{ gap: 12 }}>
                <Text style={styles.goalSub}>Your goals could not be opened on this phone. Nothing has been changed.</Text>
                <Button variant="white" label="Open Progress" onPress={() => router.push("/giving")} />
              </View>
            ) : account.status === "agreeing" ? (
              // Not agreed to the current Terms yet: goals wait for that, so say what to do, as Progress does (20/11/2026).
              <View style={{ gap: 12 }}>
                <Text style={styles.goalAmount} accessibilityRole="header">One more step</Text>
                <Text style={styles.goalSub}>Agree to the Terms and Privacy policy on the Account tab, and your giving and goals appear here.</Text>
                <Button variant="white" label="Go to Account" onPress={() => router.push("/account")} />
              </View>
            ) : goals.status !== "ready" && !preview ? (
              <SkeletonBlock height={120} />
            ) : goal && givingState === "loading" ? (
              <SkeletonBlock height={120} />
            ) : goal && givingErrorInCard ? (
              <View style={{ gap: 12 }} accessibilityRole="alert">
                <Text style={styles.goalKicker} numberOfLines={1}>{goal.name}</Text>
                <Text style={styles.goalSub}>{GIVING_LOAD_ERROR}</Text>
                <Button variant="white" label="Try again" onPress={() => void account.refresh()} />
              </View>
            ) : goal && progress ? (
              <Pressable
                onPress={() => router.push("/giving")}
                accessibilityRole="button"
                accessibilityLabel={`${goal.name}: ${rand(progress.givenCents)}${progress.targetCents !== null ? ` of ${rand(progress.targetCents)}` : ""}. Open your goals`}
                style={({ pressed }) => [styles.goalRow, pressed && { opacity: 0.85 }]}
              >
                <GoalRing percent={pct} onBlue size={width < NARROW_SCREEN ? 96 : 118} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.goalKicker} numberOfLines={1}>{goal.name}</Text>
                  <Text style={styles.goalWindow} numberOfLines={2}>{progress.window.label}</Text>
                  <Text style={[styles.goalAmount, bigAmountSize(rand(progress.givenCents), width, 34)]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{rand(progress.givenCents)}</Text>
                  <Text style={styles.goalSub}>{progress.targetCents !== null ? `of ${rand(progress.targetCents)}` : "Log income to see the target"}</Text>
                  <Text style={styles.goalSub}>{counted} {counted === 1 ? "gift" : "gifts"}</Text>
                </View>
                <ChevronIcon color={colors.onInk} />
              </Pressable>
            ) : (
              <View style={{ gap: 12 }}>
                <Text style={styles.goalAmount}>Set a giving goal</Text>
                <Text style={styles.goalSub}>A set amount or a share of your income. Only you see it.</Text>
                <Button variant="white" label="Set a goal" onPress={() => router.push("/giving")} />
                {preview ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Not now: hide the goal card"
                    hitSlop={8}
                    onPress={() => {
                      setCardGone(true);
                      void dismissGoalCard();
                      setUndo({
                        text: "Goal card hidden. You can set a goal on Progress any time.",
                        label: "Undo",
                        run: () => {
                          setCardGone(false);
                          setUndo(null);
                          // "Taken back" only when the phone kept it (goalCardUndoText).
                          void undoDismissGoalCard().then((ok) => setUndo({ text: goalCardUndoText(ok) }));
                        },
                      });
                    }}
                    style={styles.notNow}
                  >
                    <Text style={styles.notNowText}>Not now</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        </View>}

        {/* The payday reminder, offered once after a first gift (27/11/2026). Never beside the goal invitation: one
            ask at a time. It opens the reminder screen, where the donor picks a day and sees the reminder before the
            phone is asked. */}
        {reminder.offerable && (goal !== null || cardGone === true) ? (
          <View style={styles.gutter}>
            <View style={styles.reminderCard}>
              <Text style={styles.reminderTitle}>Want a nudge on payday?</Text>
              <Text variant="bodyMuted">Once a month, on the day you choose. Never more, and not in a month you&apos;ve already given.</Text>
              <Button label="Choose a day" onPress={() => router.push("/reminder")} />
              <Pressable accessibilityRole="button" accessibilityLabel="Not now: hide the reminder offer" hitSlop={8} onPress={() => void hideReminderOffer()} style={styles.notNowDark}>
                <Text style={styles.notNowDarkText}>Not now</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {givingState === "error" && !givingErrorInCard ? (
          <View style={styles.gutter}>
            <View style={[styles.glance, styles.glanceProblem]} accessibilityRole="alert">
              <Text variant="bodyMuted">{GIVING_LOAD_ERROR}</Text>
              <Button label="Try again" onPress={() => void account.refresh()} />
            </View>
          </View>
        ) : glance.length ? (
          <View style={styles.gutter}>
            <View style={styles.glance}>
              {glance.map((t, i) => (
                <Pressable key={t.key} onPress={() => router.push((t.to.includes("?") ? `${t.to}&at=${Date.now()}` : t.to) as never)} accessibilityRole="button" accessibilityLabel={`${t.title}: ${t.value}${t.note ? `, ${t.note.charAt(0).toLowerCase()}${t.note.slice(1)}` : ""}. ${t.sub}`} style={({ pressed }) => [styles.glanceRow, i > 0 && styles.glanceDivider, pressed && { backgroundColor: colors.lilacSoft }]}>
                  {/* Plain rows, no icon circles (01/12/2026, as on Account). */}
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={styles.glanceTitle}>{t.title}</Text>
                    <Text style={styles.glanceValue}>{t.value}</Text>
                    {t.note ? <Text style={styles.glanceNote}>{t.note}</Text> : null}
                    <Text style={styles.glanceSub}>{t.sub}</Text>
                  </View>
                  <ChevronIcon />
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {raising.length ? <RaisingNowRow items={raising} /> : null}

        {/* Your causes first, then their news (24/11/2026, Yehuda: "before news on the app it should be who are my causes"). */}
        <View style={{ gap: 12 }}>
          <View style={[styles.gutter, styles.sectionHead]}>
            <Text variant="h2" accessibilityRole="header">Your causes</Text>
            <Pressable onPress={() => router.push("/discover")} accessibilityRole="link" accessibilityLabel="See all charities" hitSlop={12}>
              <Text style={styles.seeAll}>See all</Text>
            </Pressable>
          </View>
          {(preview && demoState === "error") || (directory.failed && !causes.length) ? (
            <View style={styles.gutter}>
              <ErrorState body="We couldn't load the charities. Check your connection and try again." onRetry={directory.retry} />
            </View>
          ) : (preview && demoState === "loading") || (!directory.data && !directory.failed) ? (
            <View style={[styles.gutter, { gap: 10 }]}><LoadingNote /><SkeletonBlock height={260} /></View>
          ) : !causes.length ? (
            <View style={styles.gutter}>
              <EmptyState title="No charities here yet" body="Charities are joining Givezy. Have a look again soon." action={{ label: "Go to Discover", onPress: () => router.push("/discover") }} />
            </View>
          ) : causes.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingHorizontal: space.gutter }}>
              {causes.map((c) => (
                <CharityPhotoCard key={c.slug} charity={c} live={directory.live} width={268} onGive={(ch) => openGiveScreen(ch.slug)} />
              ))}
            </ScrollView>
          ) : (
            <View style={styles.gutter}><SkeletonBlock height={260} /></View>
          )}
        </View>

        {/* Thank-yous charities sent (24/11/2026): the newest two, only when there are some, so Home never shows an empty box. */}
        {homeMessages.length ? (
          <View style={[styles.gutter, { gap: 12 }]}>
            <View style={styles.sectionHead}>
              <Text variant="h2" accessibilityRole="header">From your charities</Text>
              <Pressable onPress={() => router.push("/messages")} accessibilityRole="link" accessibilityLabel={unreadMessages ? `See all messages, ${unreadMessages} new` : "See all messages"} hitSlop={12}>
                <Text style={styles.seeAll}>See all</Text>
              </Pressable>
            </View>
            {homeMessages.map((m) => (
              <MessageCard
                key={m.id}
                message={m}
                today={jhbToday()}
                onRead={charityMessages.markRead}
                stop={m.charityId !== null ? charityMessages.stops.get(m.charityId) ?? null : null}
                saving={m.charityId !== null && charityMessages.saving === m.charityId}
                onStop={(s) => void stopMessages(m, s)}
              />
            ))}
          </View>
        ) : null}

        {news.length ? (
          <View style={[styles.gutter, { gap: 12 }]}>
            <Text variant="h2" accessibilityRole="header">News from your charities</Text>
            {news.map((n) => <NewsCard key={n.id} item={n} />)}
          </View>
        ) : null}

        {/* The website's blue colour-block card, with a ring and a dot bleeding off its edges. */}
        <View style={styles.gutter}>
          <Pressable onPress={() => router.push("/receipts")} accessibilityRole="button" accessibilityLabel="s18A receipts, done for you. Ask for one when you give, and it arrives on its own at tax time. See your receipts" style={({ pressed }) => [styles.receiptsCard, pressed && { opacity: 0.92 }]}>
            <Bubbles
              items={[
                { size: 90, color: colors.lilac, ring: true, at: { right: -30, bottom: -34 } },
                { size: 14, color: colors.orange, float: true, at: { right: 26, top: 22 } },
              ]}
            />
            <View style={styles.receiptsIcon}><ReceiptsIcon color={colors.blue} /></View>
            <Text style={styles.receiptsTitle}>s18A receipts, done for you</Text>
            <Text style={styles.receiptsBody}>Ask for an s18A receipt when you give, and it arrives on its own at tax time.</Text>
            <Text style={styles.receiptsLink}>See your receipts ›</Text>
          </Pressable>
        </View>
      </ScrollView>
      <UndoToast message={undo} />
      {status.cover}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "transparent" },
  gutter: { paddingHorizontal: space.gutter },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.lilacSoft, borderWidth: 1.5, borderColor: colors.lightPurple, alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: fonts.display, fontSize: 18, color: colors.blue },
  goalCard: { backgroundColor: colors.blue, borderRadius: radius.card, padding: 20, overflow: "hidden" },
  reminderCard: { backgroundColor: colors.lilacSoft, borderRadius: radius.card, padding: 20, gap: 12 },
  reminderTitle: { fontFamily: fonts.displayBold, fontSize: 22, lineHeight: 27, color: colors.navy },
  notNowDark: { alignSelf: "center", minHeight: touch, justifyContent: "center", paddingHorizontal: 12 },
  notNowDarkText: { fontFamily: fonts.bodySemibold, fontSize: 16, color: colors.blue, textDecorationLine: "underline" },
  goalRow: { flexDirection: "row", alignItems: "center", gap: 18 },
  goalKicker: { fontFamily: fonts.bodySemibold, fontSize: 14, color: colors.lilacSoft },
  goalWindow: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.lilacSoft, marginBottom: 2 },
  goalAmount: { fontFamily: fonts.display, fontSize: 34, lineHeight: 40, color: colors.onInk },
  glance: { borderRadius: radius.card, borderWidth: 1.5, borderColor: colors.hairline, backgroundColor: colors.surface, overflow: "hidden" },
  glanceRow: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 72, paddingVertical: 14, paddingLeft: 14, paddingRight: 12 },
  glanceProblem: { padding: 16, gap: 12 },
  glanceDivider: { borderTopWidth: 1, borderTopColor: colors.hairline },
  glanceTitle: { fontFamily: fonts.bodySemibold, fontSize: 14, lineHeight: 19, color: colors.muted },
  glanceValue: { ...tabular, fontFamily: fonts.bodyBold, fontSize: 20, lineHeight: 26, color: colors.ink },
  glanceSub: { fontFamily: fonts.body, fontSize: 14, lineHeight: 19, color: colors.muted },
  glanceNote: { fontFamily: fonts.bodySemibold, fontSize: 14, lineHeight: 19, color: colors.ink },
  notNow: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  notNowText: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.lilacSoft, textDecorationLine: "underline" },
  goalSub: { fontFamily: fonts.bodyMedium, fontSize: 15, lineHeight: 21, color: colors.lilacSoft },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  seeAll: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.blue },
  hero: { backgroundColor: colors.lilacSoft, borderRadius: radius.card, paddingTop: 22, paddingBottom: 18, paddingHorizontal: 20, overflow: "hidden", gap: 16 },
  heroTitle: { paddingRight: 28 },
  heroRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  heroLine: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.ink },
  heroLink: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  heroLinkText: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.blue },
  key: { color: colors.blue },
  receiptsCard: { backgroundColor: colors.blue, borderRadius: radius.card, padding: 22, overflow: "hidden", gap: 8 },
  receiptsIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  receiptsTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 27, color: colors.onInk },
  receiptsBody: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.lilacSoft },
  receiptsLink: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.onInk, marginTop: 6 },
});

/** A failure while drawing shows "Try again" and the error, not a blank page. */
export { ScreenError as ErrorBoundary } from "@/components/screen-error";
