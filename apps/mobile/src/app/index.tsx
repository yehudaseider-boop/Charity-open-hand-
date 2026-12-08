import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, TextLink } from "@/components/button";
import { FadeUp } from "@/components/fade-up";
import { CheckIcon } from "@/components/icons";
import { Logo } from "@/components/logo";
import { isIphonePreview } from "@/components/preview-chrome";
import { Bubbles } from "@/components/people";
import { CauseObject, hasCauseObject } from "@/components/character";
import { factorForWidth, PetalStill } from "@/components/petal-moments";
import { SkeletonBlock } from "@/components/states";
import { Text } from "@/components/text";
import { supabase } from "@/lib/supabase";
import { saveCausePrefs } from "@/lib/cause-prefs";
import { useDirectory } from "@/lib/directory";
import { GIVER_TYPES, saveGiverType, type GiverType } from "@/lib/giver-type";
import { haptic } from "@/lib/haptics";
import { markNewDonor } from "@/lib/first-run";
import { TEST_BUILD } from "@/lib/test-build";
import { hasBeenWelcomed, markWelcomed } from "@/lib/welcome";
import { colors, fonts, radius, space, touch } from "@/theme/tokens";

/** The questions after the welcome screen: what kind of giver, then which causes. */
const STEPS = 2;

/**
 * First open, "small yes first": the blue welcome, then two quick questions (what kind of giver you are,
 * and which causes matter to you), each skippable, then straight to the charities, those you chose first.
 * A giving goal is asked about once, after the first gift (see GiftSent). Shown once per phone.
 * `?welcome=1&step=2` shows it again for design review (step 0 is the welcome). Only in test builds and the web
 * preview (?preview=iphone, and the website's sample-data app preview, which always opens with it), never in the store app (20/11/2026): there a link could replay it and overwrite the
 * causes a donor picked.
 */
export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const directory = useDirectory();
  const p = useLocalSearchParams<{ welcome?: string; step?: string; deleted?: string }>();
  // The website's app preview (a browser build with sample data only, no database) also opens on the welcome every
  // time (Yehuda, 07/12/2026: the preview skipped it for anyone who had tapped through once).
  const samplePreview = Platform.OS === "web" && supabase === null;
  const forced = p.welcome === "1" && (TEST_BUILD || isIphonePreview() || samplePreview);
  const [seen, setSeen] = useState<boolean | null>(forced ? false : null);
  const [step, setStep] = useState(() => (forced ? Math.min(STEPS, Math.max(0, Number(p.step) || 0)) : 0));
  const [giver, setGiver] = useState<GiverType | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    if (!forced) hasBeenWelcomed().then(setSeen);
  }, [forced]);

  // Android's back button steps back through the welcome rather than closing the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (step <= 0) return false;
      setStep(step - 1);
      return true;
    });
    return () => sub.remove();
  }, [step]);

  if (seen === null) return <View style={styles.whiteScreen} />;
  if (seen) return <Redirect href="/home" />;

  // Straight to the charities, the donor's causes first.
  const finish = () => {
    markWelcomed();
    void markNewDonor();
    router.replace("/discover");
  };
  const next = () => (step >= STEPS ? finish() : setStep((n) => n + 1));
  const causes = (directory.data?.causes ?? []).filter((c) => c.id !== "all");

  if (step === 0) {
    return (
      // The For charities page's look (30/10/2026): white, people giving, dots and rings drifting round them,
      // the key words in blue and one orange button.
      <View style={[styles.whiteScreen, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
        <Bubbles
          items={[
            { size: 300, color: colors.lilacSoft, at: { left: -140, top: insets.top - 60 } },
            { size: 240, color: colors.peach, at: { right: -110, top: insets.top + 200 } },
            { size: 18, color: colors.orange, float: true, at: { left: 40, top: insets.top + 120 } },
            // On short phones the rings move clear of the headline and the button.
            { size: 34, color: colors.blue, ring: true, float: true, at: { left: 26, top: insets.top + (height < 760 ? 190 : 300) } },
            { size: 26, color: colors.blue, float: true, at: { right: 46, top: insets.top + 90 } },
            { size: 12, color: colors.orange, float: true, at: { right: 34, top: insets.top + 360 } },
            { size: 44, color: colors.lilac, ring: true, float: true, at: height < 760 ? { right: -12, top: height - insets.bottom - 70 } : { right: -12, top: insets.top + 470 } },
          ]}
        />
        <View style={[styles.gutter, { gap: 14 }]}>
          <Logo width={130} />
          {/* After deleting the account in the app (25/11/2026): one short confirmation, then the usual welcome. */}
          {p.deleted === "1" ? (
            <View style={styles.deletedNote} accessibilityRole="alert">
              <Text style={styles.deletedText}>Your account has been deleted. We&apos;ve emailed you a confirmation.</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.welcomeArt}>
          {/* Smaller on short phones (iPhone SE), so it never runs into the logo or the headline (12/11/2026). */}
          {/* Yehuda, 07/12/2026: the three petals say hello, in place of the heart. */}
          <PetalStill name="hello" factor={factorForWidth("hello", Math.min(280, width - 80, height < 760 ? Math.round(height * 0.27) : 280))} />
        </View>
        <FadeUp style={[styles.gutter, { gap: 14 }]}>
          <Text style={styles.welcomeTitle} accessibilityRole="header">
            Give in a <Text style={[styles.welcomeTitle, { color: colors.blue }]}>few taps</Text>.
          </Text>
          <Text style={styles.welcomeLine}>All your giving, finally in one place. Every charity checked by us.</Text>
        </FadeUp>
        <View style={[styles.gutter, { gap: 6, marginTop: 28 }]}>
          <Button variant="cta" label="Get started" onPress={next} />
          <Pressable onPress={() => { markWelcomed(); router.replace({ pathname: "/account", params: { back: "1" } }); }} accessibilityRole="link" style={styles.alreadyLink}>
            <Text style={styles.alreadyText}>I already have an account</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  // The questions, in the same look as the welcome (30/10/2026): white, soft bubbles drifting at the
  // edges, a small picture, the key word in blue, and answers on soft lilac cards.
  return (
    <KeyboardAvoidingView style={styles.questionScreen} behavior="padding">
      <Bubbles
        items={[
          { size: 260, color: colors.lilacSoft, at: { right: -130, top: insets.top + 40 } },
          { size: 220, color: colors.peach, at: { left: -130, bottom: insets.bottom + 40 } },
          { size: 14, color: colors.orange, float: true, at: { left: 30, top: insets.top + 96 } },
          { size: 26, color: colors.blue, ring: true, float: true, at: { right: 24, top: insets.top + 120 } },
          { size: 36, color: colors.lilac, ring: true, float: true, at: { left: -14, bottom: insets.bottom + 110 } },
        ]}
      />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.gutter, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24, gap: 20 }}>
        <View style={styles.topRow}>
          {/* A way back on every phone, not only Android's hardware button. */}
          {step > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} onPress={() => setStep(step - 1)} style={styles.backTap}>
              <Text style={styles.skipText}>Back</Text>
            </Pressable>
          ) : null}
          {/* Three segments: where you are in the setup. */}
          <View style={styles.bar} accessible accessibilityLabel={`Step ${step} of ${STEPS}`}>
            {Array.from({ length: STEPS }, (_, i) => (
              <View key={i} style={[styles.segment, styles.segmentSoft, i < step && styles.segmentOn]} />
            ))}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Skip this question" hitSlop={8} onPress={next} style={styles.skip}>
            <Text style={styles.skipText}>Skip</Text>
          </Pressable>
        </View>

        {step === 1 ? (
          <FadeUp key="giver" style={{ flex: 1, gap: 20 }}>
            <View style={{ gap: 10 }}>
              <Text style={styles.questionTitle} accessibilityRole="header">
                What kind of <Text style={[styles.questionTitle, styles.questionKey]}>giver</Text> are you?
              </Text>
              <Text style={styles.questionLine}>There&apos;s no right answer. It just helps us get to know you.</Text>
            </View>
            <View style={{ gap: 12 }} accessibilityRole="radiogroup">
              {GIVER_TYPES.map((g) => {
                const on = giver === g.id;
                return (
                  <Pressable
                    key={g.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    onPress={() => {
                      haptic.tap();
                      setGiver(g.id);
                    }}
                    style={({ pressed }) => [styles.answer, on && styles.answerOn, pressed && !on && styles.answerPressed]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.answerTitle, on && { color: colors.onInk }]}>{g.label}</Text>
                      <Text style={[styles.answerLine, on && { color: colors.lilacSoft }]}>{g.line}</Text>
                    </View>
                    <View style={[styles.answerMark, on && styles.answerMarkOn]}>
                      {on ? <CheckIcon size={16} color={colors.blue} /> : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flex: 1 }} />
            <Button
              label="Next"
              disabled={!giver}
              onPress={() => {
                void saveGiverType(giver);
                next();
              }}
            />
          </FadeUp>
        ) : (
          <FadeUp key="causes" style={{ flex: 1, gap: 20 }}>
            <View style={{ gap: 10 }}>
              <Text style={styles.questionTitle} accessibilityRole="header">
                Which <Text style={[styles.questionTitle, styles.questionKey]}>causes</Text> matter to you?
              </Text>
              <Text style={styles.questionLine}>Pick as many as you like. We show these charities first.</Text>
            </View>
            {!directory.data && !directory.failed ? (
              <View style={{ gap: 10 }}>
                <SkeletonBlock height={46} width="70%" />
                <SkeletonBlock height={46} width="55%" />
                <SkeletonBlock height={46} width="80%" />
              </View>
            ) : directory.failed && !directory.data ? (
              <View style={styles.questionProblem} accessibilityRole="alert">
                <Text style={styles.answerLine}>We couldn&apos;t load the causes. Check your connection and try again, or skip this and see all charities.</Text>
                <TextLink label="Try again" onPress={directory.retry} />
              </View>
            ) : (
              <View style={styles.chips}>
                {causes.map((c) => {
                  const on = picked.includes(c.id);
                  return (
                    <Pressable
                      key={c.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      onPress={() => {
                        haptic.tap();
                        setPicked((ps) => (on ? ps.filter((x) => x !== c.id) : [...ps, c.id]));
                      }}
                      style={[styles.chip, styles.causeChip, hasCauseObject(c.label) && styles.chipWithObject, on && styles.chipOn]}
                    >
                      <CauseObject label={c.label} size={30} />
                      {on ? <CheckIcon size={16} color={colors.onInk} /> : null}
                      <Text style={[styles.chipText, on && { color: colors.onInk }]}>{c.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <View style={{ flex: 1 }} />
            <Button
              variant="cta"
              label="Show me charities"
              onPress={() => {
                void saveCausePrefs(picked);
                finish();
              }}
            />
          </FadeUp>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream },
  whiteScreen: { flex: 1, backgroundColor: colors.cream, overflow: "hidden" },
  deletedNote: { padding: 14, borderRadius: radius.control, backgroundColor: colors.lilacSoft, borderWidth: 1.5, borderColor: colors.lightPurple },
  deletedText: { fontFamily: fonts.bodyMedium, fontSize: 16, lineHeight: 23, color: colors.navy },
  welcomeArt: { flex: 1, minHeight: 0, overflow: "hidden", alignItems: "center", justifyContent: "center", paddingVertical: 12 },
  gutter: { paddingHorizontal: space.gutter },
  welcomeTitle: { fontFamily: fonts.displayBold, fontSize: 46, lineHeight: 50, letterSpacing: -0.5, color: colors.navy },
  welcomeLine: { fontFamily: fonts.bodyMedium, fontSize: 19, lineHeight: 27, color: colors.muted },
  alreadyLink: { minHeight: touch, alignItems: "center", justifyContent: "center" },
  alreadyText: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.blue, textDecorationLine: "underline" },
  topRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  bar: { flex: 1, flexDirection: "row", gap: 6 },
  segment: { flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.lightPurple },
  segmentOn: { backgroundColor: colors.blue },
  skip: { minHeight: touch, minWidth: touch, alignItems: "flex-end", justifyContent: "center" },
  skipText: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.blue },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 46, paddingHorizontal: 18, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.outline, backgroundColor: colors.surface },
  chipOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  choice: { flexDirection: "row", alignItems: "center", gap: 12, padding: 18, borderRadius: radius.card, borderWidth: 1.5, borderColor: colors.outline, backgroundColor: colors.surface },
  choiceOn: { borderColor: colors.blue, backgroundColor: colors.lilacSoft },
  chipText: { fontFamily: fonts.bodySemibold, fontSize: 16, color: colors.navy },
  // The question steps (30/10/2026), in the welcome's look.
  questionScreen: { flex: 1, backgroundColor: colors.cream, overflow: "hidden" },
  backTap: { minHeight: touch, justifyContent: "center" },
  segmentSoft: { height: 6, borderRadius: 3 },
  questionArt: { alignSelf: "center" },
  questionTitle: { fontFamily: fonts.displayBold, fontSize: 34, lineHeight: 39, letterSpacing: -0.3, color: colors.navy },
  questionKey: { color: colors.blue },
  questionLine: { fontFamily: fonts.bodyMedium, fontSize: 17, lineHeight: 25, color: colors.muted },
  answer: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 72, paddingVertical: 14, paddingHorizontal: 20, borderRadius: radius.card, backgroundColor: colors.lilacSoft, borderWidth: 1.5, borderColor: colors.outline },
  answerOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  answerPressed: { borderColor: colors.lilac },
  answerTitle: { fontFamily: fonts.display, fontSize: 20, lineHeight: 25, color: colors.navy },
  answerLine: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.muted },
  answerMark: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: colors.outline, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  answerMarkOn: { borderColor: colors.surface },
  causeChip: { minHeight: 48, backgroundColor: colors.lilacSoft, borderColor: colors.outline },
  // A cause with a cause object (Givezy characters, 06/12/2026) shows it at the start of its chip.
  chipWithObject: { paddingLeft: 8 },
  questionProblem: { gap: 8, padding: 18, borderRadius: radius.card, backgroundColor: colors.peach },
});

// A failure in this outer layer gets the designed error screen, never a closed app (crash check 08/12/2026).
export { AppError as ErrorBoundary } from "@/components/screen-error";
