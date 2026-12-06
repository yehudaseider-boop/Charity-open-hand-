import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Animated, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/button";
import { BackIcon, CheckIcon, HeartIcon } from "@/components/icons";
import { InfoButton } from "@/components/info-button";
import { CharityImage } from "@/components/charity-image";
import { RemotePhoto } from "@/components/remote-photo";
import { Sheet } from "@/components/sheet";
import { CheckedBadge } from "@/components/charity-photo-card";
import { Bubbles } from "@/components/people";
import { Character } from "@/components/character";
import { CampaignCard } from "@/components/campaign-card";
import { FocusCard } from "@/components/focus-card";
import { focusGive } from "@/lib/charity-extras";
import { ProfileVideo } from "@/components/profile-video";
import { ReportLink } from "@/components/report-link";
import { GiveSheet } from "@/components/give-sheet";
import { GIVE_IN_APP, openGiveScreen } from "@/lib/give-entry";
import { openUrl } from "@/lib/open-site";
import { campaignShareText, charityShareText } from "@/lib/share";
import { ShareButton } from "@/components/share-button";
import { ScreenStatusBar } from "@/components/screen-status-bar";
import { CHARITY_LIGHT_UNTIL, statusBarStyle, type BarStyle } from "@/lib/status-bar";
import { donateUrl, SITE_URL } from "@/lib/website";
import { EmptyState, ErrorState, LoadingNote, OfflineNote, SkeletonBlock } from "@/components/states";
import { Text } from "@/components/text";
import { ddmmyyyy, jhbDay, rand } from "@/lib/format";
import { causeList, useCharity } from "@/lib/directory";
import { haptic } from "@/lib/haptics";
import { reduceMotion } from "@/lib/motion";
import { useSaved } from "@/lib/saved";
import { campaignPercent } from "@/lib/live-charities";
import { realImpactLine } from "@/lib/impact-line";
import { colors, fonts, photoCorners, radius, space, touch } from "@/theme/tokens";

/**
 * Charity page, in the For charities page's look (30/10/2026): a tall cover photo, the story, what a gift does
 * as a blue colour block, where it goes on a soft peach card, the facts, campaigns, their week, the s18A note
 * on pale lilac, and a sticky orange Give (the one call to action).
 */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text variant="label" style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

export default function CharityDetail() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ slug: string; sheet?: string; saved?: string; label?: string; campaign?: string }>();
  const { live, charity, failed, retry, savedAt } = useCharity(params.slug);
  const [sheetOpen, setSheetOpen] = useState(params.sheet === "give");
  const savedList = useSaved();
  const [pop] = useState(() => new Animated.Value(1));
  const [scrollY] = useState(() => new Animated.Value(0));
  // The clock's colour as the page scrolls (it opens at the top, over the photo).
  const [clock, setClock] = useState<BarStyle>("light");

  // Back to where this page was opened from, or Discover when there is nothing behind it.
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/discover"));
  if (charity === undefined) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 40, paddingHorizontal: space.gutter, gap: space.block }]}>
        {failed ? (
          <ErrorState body="We couldn't load this charity. Check your connection and try again." onRetry={retry} away={{ label: "Back to Discover", onPress: leave }} />
        ) : (
          <>
            <SkeletonBlock height={220} />
            <LoadingNote />
            <SkeletonBlock height={120} />
            {/* A way back while it loads, not only once it has. */}
            <View style={[styles.topBar, { top: insets.top + 10 }]} pointerEvents="box-none">
              <Pressable onPress={leave} accessibilityRole="button" accessibilityLabel="Back" style={styles.round}><BackIcon /></Pressable>
            </View>
          </>
        )}
      </View>
    );
  }
  if (!charity) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 40, paddingHorizontal: space.gutter }]}>
        <EmptyState art="petal-search" title="Charity not found" body="It may have been removed from the directory." action={{ label: "Back to Discover", onPress: leave }} />
      </View>
    );
  }
  const causeLabel = causeList().find((c) => c.id === charity.causeId)?.label;
  const photos = charity.photos ?? [];
  const saved = savedList.isSaved(charity.slug);
  const updates = charity.updates ?? [];
  const kicker = [causeLabel, charity.area].filter(Boolean).join(" · ");
  const firstCampaign = charity.campaigns?.[0];
  const firstPct = firstCampaign?.targetCents ? campaignPercent(firstCampaign) : null;
  // Only the charity's own words: a bracketed placeholder (sample data) is never shown, and the block hides.
  const impact = realImpactLine(charity.impact);
  // A photo, or the blue block a live charity without one shows, is under the clock at the top of the page.
  const onDark = Boolean(charity.coverUrl) || live;
  const focusTo = charity.focus ? focusGive(charity.focus, charity.campaigns) : null;
  const giveFromFocus = () => {
    if (focusTo?.campaignId) return GIVE_IN_APP ? openGiveScreen(charity.slug, { campaign: focusTo.campaignId }) : openUrl(donateUrl(SITE_URL, charity.slug, null, focusTo.campaignId));
    return GIVE_IN_APP ? openGiveScreen(charity.slug) : setSheetOpen(true);
  };
  return (
    <View style={styles.screen}>
      <Animated.ScrollView contentContainerStyle={{ paddingBottom: 120 + insets.bottom }} scrollEventThrottle={16} onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true, listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => setClock(statusBarStyle(onDark, e.nativeEvent.contentOffset.y, CHARITY_LIGHT_UNTIL)) })}>
        <View style={styles.cover}>
          {/* A sample picture's label sits at the top, under the back button, never under the "Checked" badge at the
              bottom (QA 26/11/2026: the two overlapped). */}
          <CharityImage charity={charity} live={live} rounded={false} bare={Boolean(charity.coverUrl)} labelPosition="top" labelOffset={insets.top + 64} style={StyleSheet.absoluteFill} />
          <CheckedBadge issues18a={charity.issues18a} style={styles.badgeOnCover} />
        </View>

        <View style={styles.sheet}>
          {/* Shown from the list or the phone's saved copy because the page couldn't load (QA 02/12/2026): said, with a way to try again. */}
          {failed ? <OfflineNote savedAt={savedAt} onRetry={retry} /> : null}
          {kicker ? <View style={styles.kickerPill}><Text style={styles.kickerCaps} numberOfLines={1}>{kicker}</Text></View> : null}
          <Text accessibilityRole="header" style={styles.name}>{charity.nameEn}</Text>
          {charity.focus && focusTo ? <FocusCard focus={charity.focus} giveLabel={focusTo.label} onGive={giveFromFocus} /> : null}
          {charity.about[0] ? <Text style={styles.lead}>{charity.about[0]}</Text> : null}
          {charity.video ? <ProfileVideo video={charity.video} charityName={charity.nameEn} /> : null}

          {/* What a gift does, in the charity's own words, and how this month's campaign is going. */}
          {impact || charity.impactUnit || firstCampaign ? (
            <View style={styles.impactCard}>
              <Bubbles
                items={[
                  { size: 96, color: colors.lilac, ring: true, at: { right: -32, bottom: -36 } },
                  { size: 14, color: colors.orange, float: true, at: { right: 26, top: 22 } },
                ]}
              />
              <Text style={styles.impactKicker}>Your rand at work</Text>
              {impact ? <Text style={styles.impactLine}>{impact}</Text> : null}
              {charity.impactUnit ? (
                <Text style={impact ? styles.impactSub : styles.impactLine}>
                  {rand(charity.impactUnit.cents)} pays for one {charity.impactUnit.one}{impact ? `, by ${charity.nameEn}'s own figure` : ""}.
                </Text>
              ) : null}
              {firstCampaign ? (
                <View style={{ gap: 8, marginTop: impact || charity.impactUnit ? 10 : 2 }}>
                  <Text style={styles.impactAmount}>
                    {rand(firstCampaign.raisedCents)}
                    <Text style={styles.impactOf}>{firstCampaign.targetCents ? ` of ${rand(firstCampaign.targetCents)}` : " raised"}</Text>
                  </Text>
                  <View style={styles.track}><View style={[styles.fill, { width: `${Math.max(firstPct ?? 0, 3)}%` }]} /></View>
                  <Text style={styles.impactSub}>
                    {firstCampaign.title}{firstPct !== null ? ` · ${firstPct}%` : ""}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          {charity.about[1] ? (
            <View style={styles.goesCard}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Where your gift <Text style={[styles.sectionTitle, { color: colors.blue }]}>goes</Text>
              </Text>
              <Text>{charity.about[1]}</Text>
            </View>
          ) : null}

          {/* A plain fact sheet. */}
          <View style={styles.facts}>
            {causeLabel ? <Fact label="Cause" value={causeLabel} /> : null}
            {charity.area ? <Fact label="Area" value={charity.area} /> : null}
            <View style={[styles.fact, { borderBottomWidth: 0 }]}>
              <Text variant="label" style={styles.factLabel}>Tax receipt</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, justifyContent: "flex-end" }}>
                {charity.issues18a ? <CheckIcon size={16} color={colors.sage} /> : null}
                <Text style={[styles.factValue, charity.issues18a && { color: colors.blue, fontFamily: fonts.bodyBold }]}>{charity.issues18a ? "s18A receipt" : "No s18A receipt"}</Text>
                <InfoButton terms={["s18a"]} />
              </View>
            </View>
          </View>

          {/* Campaigns come first after the story: they are what the charity is raising for now. */}
          {(charity.campaigns ?? []).length ? (
            <View style={{ gap: 12, marginTop: space.block }}>
              {(charity.campaigns ?? []).map((c) => (
                <CampaignCard
                  key={c.id}
                  campaign={c}
                  shareText={campaignShareText(SITE_URL, charity, { id: c.id, title: c.title, raised: rand(c.raisedCents), target: c.targetCents ? rand(c.targetCents) : null })}
                  onGive={() => (GIVE_IN_APP ? openGiveScreen(charity.slug, { campaign: c.id }) : openUrl(donateUrl(SITE_URL, charity.slug, null, c.id)))} />
              ))}
            </View>
          ) : null}

          {updates.length ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle} accessibilityRole="header">What&apos;s been happening</Text>
              {updates.map((u) => (
                <View key={u.id} style={styles.note}>
                  <View style={styles.noteDot} />
                  {/* The Johannesburg day it was posted, as Home's news shows it, whatever the phone's time zone (20/11/2026). */}
                  <Text style={styles.noteDate}>{ddmmyyyy(jhbDay(u.date))}</Text>
                  <Text>{u.body}</Text>
                  {u.photoUrl ? (
                    <RemotePhoto uri={u.photoUrl} style={styles.updatePhoto} resizeMode="cover" accessibilityLabel={`Photo with ${charity.nameEn}'s update`} />
                  ) : null}
                  {u.video ? <ProfileVideo video={u.video} charityName={charity.nameEn} /> : null}
                  <ReportLink charityName={charity.nameEn} slug={charity.slug} updateId={u.id} />
                </View>
              ))}
            </View>
          ) : null}

          {photos.length ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle} accessibilityRole="header">From their week</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingRight: space.gutter, paddingVertical: 4 }} style={{ marginRight: -space.gutter }}>
                {photos.map((ph) => (
                  <View key={ph.id} style={{ width: 220, gap: 8 }}>
                    <RemotePhoto uri={ph.url} style={styles.photo} resizeMode="cover" accessibilityLabel={ph.caption ?? `Photo from ${charity.nameEn}`} />
                    {ph.caption ? <Text style={styles.caption} numberOfLines={2}>{ph.caption}</Text> : null}
                  </View>
                ))}
              </ScrollView>
            </View>
          ) : null}

          <View style={styles.noteCard}>
            <Character name="petal-help" width={110} float={false} style={styles.noteArt} />
            <Text style={styles.noteCardText}>
              {charity.issues18a
                ? `Ask for an s18A receipt when you give, and your donations count towards one receipt a year, issued on ${charity.nameEn}'s behalf after the tax year closes.`
                : `${charity.nameEn} is not s18A-approved, so donations don't get a tax receipt. You can still give.`}
            </Text>
          </View>
          <View style={{ marginTop: 10, alignItems: "center" }}>
            <ReportLink charityName={charity.nameEn} slug={charity.slug} label="Report something on this page" />
          </View>
          {live ? null : <Text variant="label" style={{ marginTop: 14, textAlign: "center" }}>Sample charity (demo data)</Text>}
        </View>
      </Animated.ScrollView>

      {/* White clock over the photo (or the blue block), dark once the white bar has slid in. Sample charities
          without a photo show a light placeholder, so they keep the dark clock. */}
      <ScreenStatusBar style={onDark ? clock : "dark"} />
      {/* Once the photo has scrolled away, a white bar slides in behind the round buttons. */}
      <Animated.View pointerEvents="none" style={[styles.headerBar, { height: insets.top + touch + 20, opacity: scrollY.interpolate({ inputRange: [220, 300], outputRange: [0, 1], extrapolate: "clamp" }) }]} />

      {/* Header controls over the photo */}
      <View style={[styles.topBar, { top: insets.top + 10 }]} pointerEvents="box-none">
        <Pressable onPress={leave} accessibilityRole="button" accessibilityLabel="Back" style={styles.round}>
          <BackIcon />
        </Pressable>
        <View style={{ flexDirection: "row", gap: 10 }}>
        <ShareButton variant="round" text={charityShareText(SITE_URL, charity)} label={`Share ${charity.nameEn} on WhatsApp`} />
        <Pressable
          onPress={() => {
            haptic.press();
            // A small pop as the heart fills (skipped when the phone asks for less motion).
            if (!saved && !reduceMotion()) {
              pop.setValue(0.6);
              Animated.spring(pop, { toValue: 1, friction: 4, useNativeDriver: true }).start();
            }
            savedList.toggle(charity.slug);
          }}
          accessibilityRole="button"
          accessibilityLabel={saved ? "Remove from your charities" : "Save to your charities"}
          accessibilityState={{ selected: saved }}
          style={[styles.round, saved && styles.roundOn]}
        >
          <Animated.View style={{ transform: [{ scale: pop }] }}>
            <HeartIcon filled={saved} size={24} />
          </Animated.View>
        </Pressable>
        </View>
      </View>

      {/* Sticky give bar */}
      <View style={[styles.giveBar, { paddingBottom: insets.bottom + 12 }]}>
        <LinearGradient colors={[colors.creamClear, colors.cream]} style={styles.fade} pointerEvents="none" />
        <Button variant="cta" label="Give" onPress={() => (GIVE_IN_APP ? openGiveScreen(charity.slug) : setSheetOpen(true))} />
      </View>

      <Sheet visible={sheetOpen} onClose={() => setSheetOpen(false)}>
        <GiveSheet
          charityName={charity.nameEn}
          slug={charity.slug}
          initialLabel={typeof params.label === "string" ? params.label : null}
          campaign={typeof params.campaign === "string" ? params.campaign : undefined}
          onDone={() => setSheetOpen(false)}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream, overflow: "hidden" },
  cover: { height: 320, borderBottomLeftRadius: 36, borderBottomRightRadius: 36, overflow: "hidden", backgroundColor: colors.lilacSoft },
  badgeOnCover: { position: "absolute", left: space.gutter, bottom: 18 },
  sheet: { paddingHorizontal: space.gutter, paddingTop: 24 },
  kickerPill: { alignSelf: "flex-start", maxWidth: "100%", marginBottom: 12, paddingHorizontal: 12, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.lilacSoft },
  kickerCaps: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
  name: { fontFamily: fonts.displayBold, fontSize: 36, lineHeight: 40, letterSpacing: -0.7, color: colors.navy },
  lead: { fontSize: 18, lineHeight: 27, color: colors.ink, marginTop: 14 },
  impactCard: { marginTop: space.block, padding: 22, gap: 6, borderRadius: radius.card, backgroundColor: colors.blue, overflow: "hidden" },
  impactKicker: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.lilac },
  impactLine: { fontFamily: fonts.display, fontSize: 24, lineHeight: 30, letterSpacing: -0.3, color: colors.onInk },
  impactAmount: { fontFamily: fonts.displayBold, fontVariant: ["tabular-nums"], fontSize: 30, lineHeight: 36, color: colors.onInk },
  impactOf: { fontFamily: fonts.bodyMedium, fontSize: 16, color: colors.lilacSoft },
  impactSub: { fontFamily: fonts.bodyMedium, fontSize: 14, lineHeight: 20, color: colors.lilacSoft, paddingRight: 40 },
  track: { height: 10, borderRadius: 5, backgroundColor: colors.blueTrack, overflow: "hidden" },
  fill: { height: 10, borderRadius: 5, backgroundColor: colors.orange },
  goesCard: { marginTop: 14, padding: 22, gap: 10, borderRadius: radius.card, backgroundColor: colors.peach },
  sectionTitle: { fontFamily: fonts.display, fontSize: 24, lineHeight: 29, letterSpacing: -0.3, color: colors.navy },
  facts: { marginTop: space.block, paddingHorizontal: 18, borderRadius: radius.card, borderWidth: 1.5, borderColor: colors.lightPurple, backgroundColor: colors.surface },
  fact: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 56, borderBottomWidth: 1.5, borderBottomColor: colors.lightPurple, gap: 12 },
  factLabel: { color: colors.muted, flexShrink: 0 },
  factValue: { fontFamily: fonts.bodySemibold, fontSize: 16, color: colors.ink, textAlign: "right", flexShrink: 1 },
  section: { marginTop: space.block + 12, gap: 16 },
  note: { gap: 6, paddingLeft: 20, borderLeftWidth: 2, borderLeftColor: colors.lightPurple, marginLeft: 5 },
  noteDot: { position: "absolute", left: -7, top: 4, width: 12, height: 12, borderRadius: 6, backgroundColor: colors.blue, borderWidth: 2, borderColor: colors.surface },
  noteDate: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
  updatePhoto: { ...photoCorners.mid, width: "100%", aspectRatio: 4 / 3, marginTop: 6, backgroundColor: colors.lilacSoft },
  photo: { ...photoCorners.mid, width: "100%", aspectRatio: 4 / 4.6, backgroundColor: colors.lilacSoft },
  caption: { fontFamily: fonts.body, fontSize: 14, lineHeight: 19, color: colors.ink, paddingHorizontal: 2 },
  noteCard: { marginTop: space.block + 12, padding: 22, paddingTop: 18, gap: 12, borderRadius: radius.card, backgroundColor: colors.lilacSoft, overflow: "hidden" },
  noteArt: { alignSelf: "flex-start" },
  noteCardText: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: colors.ink },
  headerBar: { position: "absolute", top: 0, left: 0, right: 0, backgroundColor: colors.cream, borderBottomWidth: 1.5, borderBottomColor: colors.lightPurple },
  topBar: { position: "absolute", left: space.gutter, right: space.gutter, flexDirection: "row", justifyContent: "space-between" },
  round: { width: touch, height: touch, borderRadius: touch / 2, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  roundOn: { backgroundColor: colors.lilacSoft },
  giveBar: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: space.gutter, paddingTop: 12, backgroundColor: colors.cream },
  fade: { position: "absolute", left: 0, right: 0, top: -28, height: 28 },
});


export { ScreenError as ErrorBoundary } from "@/components/screen-error";
