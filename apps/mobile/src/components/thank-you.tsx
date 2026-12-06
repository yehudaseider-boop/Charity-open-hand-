import { useGlobalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Modal, Platform, StyleSheet, View } from "react-native";
import { gifts as sampleGifts, type Gift } from "@/data/giving";
import { useAccount } from "@/lib/account";
import { ddmmyyyy, rand } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { reduceMotion } from "@/lib/motion";
import { colors, fonts, radius, space } from "@/theme/tokens";
import { Button } from "./button";
import { CheckIcon } from "./icons";
import { Character } from "./character";
import { Bubbles } from "./people";
import { Text } from "./text";

/**
 * The moment a donation arrives: a warm thank-you instead of a silent new line
 * in the history, with the charity's own note if it wrote one.
 * Preview: add ?demo=thanks to any tab.
 */
export function ThankYou() {
  const account = useAccount();
  // Preview only: a link must never make the live app show a gift as arrived.
  const params = useGlobalSearchParams<{ demo?: string }>();
  const demo = account.status === "preview" && params.demo === "thanks";
  const [demoOpen, setDemoOpen] = useState(demo);
  const [lastDemo, setLastDemo] = useState(demo);
  if (demo !== lastDemo) {
    setLastDemo(demo);
    setDemoOpen(demo);
  }
  const demoGift: Gift = { ...sampleGifts[0], thankYou: "Your gift fills a family's table this week. From all of us at Northcliff Meals Fund, thank you." };
  const list = demoOpen ? [demoGift] : account.arrived;
  const visible = list.length > 0;

  const [scale] = useState(() => new Animated.Value(0.6));
  useEffect(() => {
    if (!visible) return;
    haptic.success();
    // Spoken too, not only felt: VoiceOver doesn't announce a modal that opens by itself.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility("Thank you. Your gift arrived.");
    scale.setValue(0.6);
    if (reduceMotion()) return scale.setValue(1);
    Animated.spring(scale, { toValue: 1, friction: 5, useNativeDriver: true }).start();
  }, [visible, scale]);

  if (!visible) return null;
  const total = list.reduce((s, g) => s + g.cents, 0);
  const one = list.length === 1 ? list[0] : null;
  const close = () => (demoOpen ? setDemoOpen(false) : account.dismissArrived());

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal accessibilityLiveRegion="polite">
          {/* The thank-you, in the For charities page's look (30/10/2026): people giving, soft bubbles, a sage tick. */}
          <Bubbles
            items={[
              { size: 180, color: colors.lilacSoft, at: { left: -70, top: -70 } },
              { size: 140, color: colors.peach, at: { right: -60, top: 40 } },
              { size: 12, color: colors.orange, float: true, at: { right: 30, top: 24 } },
              { size: 24, color: colors.blue, ring: true, float: true, at: { left: 22, top: 130 } },
            ]}
          />
          <View style={styles.art}>
            <Character name="heart-thank-you" width={200} />
            <Animated.View style={[styles.badge, { transform: [{ scale }] }]}>
              <CheckIcon size={26} color={colors.onInk} />
            </Animated.View>
          </View>
          <Text style={styles.title} accessibilityRole="header">Thank you</Text>
          {one ? (
            <Text style={styles.body}>
              Your {rand(one.cents)} to {one.charityName} arrived on {ddmmyyyy(one.date)}.{one.label ? ` Labelled "${one.label}".` : ""}
            </Text>
          ) : (
            <Text style={styles.body}>{list.length} donations arrived, {rand(total)} in all. They are in your giving history.</Text>
          )}
          {one?.thankYou ? (
            <View style={styles.note}>
              <Text variant="label">A note from {one.charityName}</Text>
              <Text style={{ fontSize: 16, lineHeight: 24, fontStyle: "italic" }}>{one.thankYou}</Text>
            </View>
          ) : null}
          <Button label="Close" onPress={close} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.scrim, justifyContent: "center", padding: space.gutter },
  card: { gap: 16, padding: 24, borderRadius: radius.card, backgroundColor: colors.surface, maxWidth: 480, width: "100%", alignSelf: "center", alignItems: "stretch", overflow: "hidden" },
  art: { alignItems: "center", paddingTop: 8 },
  badge: { position: "absolute", bottom: -10, width: 52, height: 52, borderRadius: 26, borderWidth: 4, borderColor: colors.surface, backgroundColor: colors.sage, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: fonts.displayBold, fontSize: 32, lineHeight: 38, textAlign: "center", color: colors.blue, marginTop: 8 },
  body: { fontSize: 17, lineHeight: 25, textAlign: "center", color: colors.ink },
  note: { gap: 4, padding: 16, borderRadius: radius.card, backgroundColor: colors.lilacSoft },
});
