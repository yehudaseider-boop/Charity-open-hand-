import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { initials } from "@shared/charity/initials";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCharityMessages } from "@/lib/charity-messages-live";
import { unreadCount } from "@/lib/charity-messages";
import { useStatusCover } from "@/components/status-cover";
import { Button } from "@/components/button";
import { ChevronIcon, GivingIcon, ReceiptsIcon } from "@/components/icons";
import { Bubbles } from "@/components/people";
import { Character } from "@/components/character";
import { SettingsGroup } from "@/components/settings-group";
import { OneTapSetting } from "@/components/one-tap-setting";
import { useReminder } from "@/lib/reminder";
import { dayName } from "@/lib/reminders";
import { Agree, SignIn } from "@/components/sign-in";
import { SkeletonBlock } from "@/components/states";
import { Text } from "@/components/text";
import { sampleDonor } from "@/data/giving";
import { useAccount } from "@/lib/account";
import { startAgainAsNewDonor } from "@/lib/first-run";
import { SavedCardRow } from "@/components/saved-card-row";
import { confirmThen, notify, openSite } from "@/lib/open-site";
import { helpLine, helpMailto } from "@/lib/help";
import { TEST_BUILD } from "@/lib/test-build";
import { colors, fonts, radius, space } from "@/theme/tokens";

/**
 * Screen 9: Account. Live: email-code sign-in, then agreement, then the
 * account. Preview (no live database yet): the sample account (?demo=signedout shows the signed-out screen).
 */

/** Asks first, then resets this phone's first-open choices and shows the welcome again. */
function confirmStartAgain() {
  confirmThen(
    "Start again as a new donor?",
    "For testing. This phone forgets its first-open answers (kind of giver, causes) and the goal invitation, then shows the welcome again. Your goals, gifts and account are not touched. To get the goal invitation after a gift, be signed out and have no goal.",
    "Start again",
    () => void startAgainAsNewDonor().then(() => router.replace("/")),
    "Cancel",
  );
}

export default function Account() {
  const insets = useSafeAreaInsets();
  const status = useStatusCover();
  const { width } = useWindowDimensions();
  const p = useLocalSearchParams<{ demo?: string; back?: string }>();
  const account = useAccount();
  // Messages from charities (24/11/2026): how many are new, for the link below the tiles.
  const charityMessages = useCharityMessages();
  const unread = unreadCount(charityMessages.messages ?? []);
  // Preview (no live service): Home already shows the sample giving, so Account starts as that sample account too (walk-through,
  // 25/11/2026: the two contradicted each other). ?demo=signedout shows the signed-out screen for review.
  const [demoSignedIn, setDemoSignedIn] = useState(p.demo !== "signedout");
  // Signing out clears this phone and then waits for the sign-in service, so the button says so while it runs.
  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);
  const signOut = () => {
    if (account.demo) return account.exitDemo();
    if (preview) return setDemoSignedIn(false);
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    account
      .signOut()
      .catch(() => notify("Sign out", "We couldn't finish signing you out. Check your connection and try again."))
      .finally(() => {
        signingOutRef.current = false;
        setSigningOut(false);
      });
  };
  const preview = account.status === "preview";
  const signedIn = preview ? account.demo || demoSignedIn : account.status === "signed-in";

  // Legal pages live on the website (one source of truth). Apple requires a
  // privacy policy link in the app, and a way to start deleting your account.
  const open = (path: string) => () => openSite(path);
  // A person to talk to: the support email once there is one, else reply to any email from us.
  const getHelp = () => {
    const mail = helpMailto();
    if (mail) Linking.openURL(mail).catch(() => notify("Get help", helpLine()));
    else notify("Get help", helpLine());
  };
  const reminder = useReminder();
  const support = [
    { label: "Get help", onPress: getHelp },
    { label: "How Givezy works", onPress: () => router.push("/how-it-works") },
    { label: "Privacy policy", onPress: open("/privacy") },
    { label: "Terms", onPress: open("/terms") },
    // Test builds only: see the new-donor first open again.
    ...(TEST_BUILD ? [{ label: "Start again as a new donor (testing)", onPress: confirmStartAgain }] : []),
  ];

  return (
    <>
      <ScrollView style={styles.screen} onScroll={status.onScroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40, gap: space.block }}>
        {/* The For charities page's look (30/10/2026): a soft card, the key words in blue, and dots and rings
            drifting round it. Signed out, people giving; signed in, the donor's own initial. */}
        <View style={[styles.gutter, { paddingTop: insets.top + 12 }]}>
          <View style={styles.hero}>
            <Bubbles
              items={
                signedIn
                  ? [
                      { size: 150, color: colors.peach, at: { right: -56, top: -64 } },
                      { size: 12, color: colors.orange, float: true, at: { right: 26, top: 18 } },
                    ]
                  : [
                      { size: 170, color: colors.peach, at: { right: -60, top: -60 } },
                      { size: 14, color: colors.orange, float: true, at: { right: 36, top: 26 } },
                      { size: 28, color: colors.blue, ring: true, float: true, at: { right: 30, bottom: 60 } },
                      { size: 10, color: colors.blue, float: true, at: { left: 30, bottom: 40 } },
                    ]
              }
            />
            {signedIn ? (
              <View style={styles.profile}>
                <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Text style={styles.avatarText}>{preview ? initials(sampleDonor.name) : (account.email ?? "?").slice(0, 1).toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  {/* Beside the picture there is room for about ten letters at headline size: a name (or "Your account") wraps
                      onto a second line at a smaller size rather than being cut off ("Sarah Du…", 24/11/2026). */}
                  <Text style={styles.profileTitle} accessibilityRole="header" numberOfLines={2}>{preview ? sampleDonor.name : "Your account"}</Text>
                  <Text style={styles.headLine} numberOfLines={1}>{preview ? sampleDonor.email : account.email}</Text>
                </View>
              </View>
            ) : (
              <>
                <View style={{ gap: 8 }}>
                  <Text style={styles.headTitle} accessibilityRole="header">
                    {account.status === "agreeing" ? (
                      <>Nearly <Text style={[styles.headTitle, styles.key]}>there</Text>.</>
                    ) : p.back === "1" ? (
                      <>Welcome <Text style={[styles.headTitle, styles.key]}>back</Text>.</>
                    ) : (
                      <>Let&apos;s get you <Text style={[styles.headTitle, styles.key]}>set up</Text>.</>
                    )}
                  </Text>
                  <Text style={styles.headLine}>All your giving and s18A receipts, kept in one place. No password needed.</Text>
                </View>
                <Character name="heart-first-gift" width={Math.min(150, width - space.gutter * 2 - 60)} style={styles.heroArt} />
              </>
            )}
          </View>
        </View>
        <View style={{ paddingHorizontal: space.gutter, gap: space.block }}>
        {account.status === "loading" ? (
          <SkeletonBlock height={180} />
        ) : account.status === "agreeing" ? (
          <Agree />
        ) : signedIn ? (
          <>
            {/* The two places people come back to, as big tiles rather than list rows. */}
            <View style={styles.tiles}>
              <Tile label="Your progress" icon={<GivingIcon color={colors.blue} size={26} />} tint={colors.lilacSoft} onPress={() => router.push("/giving")} />
              <Tile label="s18A receipts" icon={<ReceiptsIcon color={colors.blue} size={26} />} tint={colors.peach} onPress={() => router.push("/receipts")} />
            </View>
            {/* Plain rows, no icons (01/12/2026): the two tiles above carry the pictures, the rest reads as a list. */}
            <SettingsGroup
              cells={[
                { label: "Your giving insights", sub: "Month by month, where it went and how you give", onPress: () => router.push("/insights") },
                { label: "Messages from your charities", sub: "Thank-yous from charities you gave to", value: unread ? `${unread} new` : undefined, strong: true, onPress: () => router.push("/messages") },
              ]}
            />
            {account.demo ? (
              <Text variant="label" style={{ textAlign: "center" }}>Demo account. Sample data only: nothing here is real and no payment is taken.</Text>
            ) : null}

            <SavedCardRow />
            {/* The payday reminder (27/11/2026): only where this phone and app build can set one. */}
            {reminder.available ? (
              <SettingsGroup
                title="Reminders"
                cells={[{ label: "Payday reminder", value: reminder.settings?.on && reminder.settings.day ? (reminder.settings.day === "last" ? "Last day" : dayName(reminder.settings.day)) : "Off", onPress: () => router.push("/reminder") }]}
              />
            ) : null}
            {/* "Give with one tap" (07/12/2026): a setting for this phone, signed in or out. */}
            <OneTapSetting />
            <SettingsGroup title="App" cells={support} />
            <SettingsGroup
              title="Your information"
              cells={[
                { label: "Download my information", onPress: open("/account/data") },
                // Inside the app, never the browser (25/11/2026, Apple 5.1.1(v)).
                { label: "Delete my account", onPress: () => router.push("/delete-account") },
              ]}
            />
            <SettingsGroup
              cells={[{ label: signingOut ? "Signing out…" : "Sign out", destructive: true, onPress: signingOut ? undefined : signOut }]}
            />
          </>
        ) : (
          <>
            {preview ? (
              <View style={styles.prompt}>
                <Bubbles
                  items={[
                    { size: 96, color: colors.lilac, ring: true, at: { right: -34, bottom: -38 } },
                    { size: 14, color: colors.orange, float: true, at: { right: 26, top: 22 } },
                  ]}
                />
                <Text style={styles.promptTitle}>Keep your giving in one place</Text>
                <Text style={styles.promptBody}>
                  Sign in with your email to see every donation and keep track of your giving goal. No password needed.
                </Text>
                <Button variant="white" label="Show a sample account" onPress={() => setDemoSignedIn(true)} style={{ marginTop: 4 }} />
                <Text style={styles.promptNote}>Preview: real sign-in switches on once the live service is connected.</Text>
              </View>
            ) : (
              <SignIn />
            )}
            <OneTapSetting />
            <SettingsGroup title="App" cells={support} />
          </>
        )}
        </View>
      </ScrollView>
      {status.cover}
    </>
  );
}

/** A big square shortcut: icon in a white circle, label underneath. */
function Tile({ label, icon, tint, onPress }: { label: string; icon: React.ReactNode; tint: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.tile, { backgroundColor: tint }, pressed && { opacity: 0.8 }]}>
      <View style={styles.tileRing} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <View style={styles.tileIcon}>{icon}</View>
      <View style={styles.tileFoot}>
        <Text style={styles.tileLabel}>{label}</Text>
        <ChevronIcon color={colors.blue} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  gutter: { paddingHorizontal: space.gutter },
  hero: { backgroundColor: colors.lilacSoft, borderRadius: radius.card, paddingTop: 24, paddingHorizontal: 22, paddingBottom: 22, overflow: "hidden", gap: 12 },
  heroArt: { alignSelf: "center", marginTop: 4, marginBottom: -22 },
  key: { color: colors.blue },
  profile: { flexDirection: "row", alignItems: "center", gap: 16, paddingRight: 30 },
  avatar: { width: 68, height: 68, borderRadius: 34, backgroundColor: colors.blue, borderWidth: 4, borderColor: colors.surface, alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: fonts.displayBold, fontSize: 26, color: colors.onInk },
  headTitle: { fontFamily: fonts.displayBold, fontSize: 32, lineHeight: 37, letterSpacing: -0.4, color: colors.navy },
  profileTitle: { fontFamily: fonts.displayBold, fontSize: 26, lineHeight: 30, letterSpacing: -0.3, color: colors.navy },
  headLine: { fontFamily: fonts.bodyMedium, fontSize: 16, lineHeight: 23, color: colors.muted },
  tiles: { flexDirection: "row", gap: 12 },
  tile: { flex: 1, minHeight: 132, borderRadius: radius.card, padding: 16, justifyContent: "space-between", gap: 14, overflow: "hidden" },
  tileRing: { position: "absolute", right: -22, top: -22, width: 70, height: 70, borderRadius: 35, borderWidth: 8, borderColor: colors.surface, opacity: 0.8 },
  tileIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  tileFoot: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 6 },
  tileLabel: { flex: 1, fontFamily: fonts.display, fontSize: 18, lineHeight: 23, color: colors.navy },
  screen: { flex: 1, backgroundColor: "transparent" },
  prompt: { gap: 10, padding: 22, borderRadius: radius.card, backgroundColor: colors.blue, overflow: "hidden" },
  promptTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 27, color: colors.onInk, paddingRight: 24 },
  promptBody: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.lilacSoft },
  promptNote: { fontFamily: fonts.bodySemibold, fontSize: 14, lineHeight: 20, color: colors.lilacSoft, paddingRight: 44 },
});

/** A failure while drawing shows "Try again" and the error, not a blank page. */
export { ScreenError as ErrorBoundary } from "@/components/screen-error";
