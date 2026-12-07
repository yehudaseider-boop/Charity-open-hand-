import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { loadingLine, STILL_CONNECTING_MS } from "@/lib/give-checks";
import { useOffline } from "@/lib/network";
import { reduceMotion } from "@/lib/motion";
import { colors, radius, space } from "@/theme/tokens";
import { Button, TextLink } from "./button";
import { ddmmyyyy, hhmm, jhbDay } from "@/lib/format";
import { Character, type CharacterName } from "./character";
import { PetalStill } from "./petal-moments";
import { Text } from "./text";

/** Loading: soft lilac blocks that breathe gently, no spinners. Still for anyone who asks for less motion. */
export function SkeletonBlock({ height, width = "100%", style }: { height: number; width?: number | `${number}%`; style?: object }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return <Animated.View style={[{ height, width, borderRadius: radius.card, backgroundColor: colors.lightPurple, opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.75] }) }, style]} />;
}

/**
 * Words with the grey blocks while something loads (22/11/2026): `first` at once (or nothing), then "Still
 * connecting… this is taking longer than usual." once it has taken `slowAfterMs`, so a slow or dead connection is
 * never only grey blocks. Offline is said at once (phones too since 04/12/2026, useOffline).
 */
export function LoadingNote({ first = null, slowAfterMs = STILL_CONNECTING_MS }: { first?: string | null; slowAfterMs?: number }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), slowAfterMs);
    return () => clearTimeout(id);
  }, [slowAfterMs]);
  const offline = useOffline();
  const line = loadingLine(slow ? slowAfterMs : 0, slowAfterMs, first, offline || undefined);
  useEffect(() => {
    if (line && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(line);
  }, [line]);
  if (!line) return null;
  return (
    <Text variant="bodyMuted" accessibilityLiveRegion="polite">
      {line}
    </Text>
  );
}

export function LoadingList({ count = 3, imageHeight = 120 }: { count?: number; imageHeight?: number }) {
  return (
    <View style={{ gap: space.block }} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ gap: 10 }}>
          <SkeletonBlock height={imageHeight} />
          <SkeletonBlock height={18} width="60%" />
          <SkeletonBlock height={16} width="40%" />
        </View>
      ))}
    </View>
  );
}

/**
 * Nothing here yet. `art` adds a Givezy character above the words (for a page's main empty
 * state, not for small ones inside a card). Without it, a soft lilac ring and dot keep it from looking bare.
 */
/** `away`: a second, quieter way on, as a text link under the button. */
export function EmptyState({ title, body, action, away, art, lead }: { title: string; body: string; action?: { label: string; onPress: () => void }; away?: { label: string; onPress: () => void }; art?: CharacterName; lead?: React.ReactNode }) {
  return (
    <View style={styles.box}>
      {/* `lead`: a petal moment (07/12/2026) sitting just above the button, centred, in place of the ring and dot. */}
      {lead ? null : <Mark art={art} />}
      <Text variant="h2" style={styles.title}>{title}</Text>
      <Text variant="bodyMuted" style={styles.body}>{body}</Text>
      {lead ? <View style={styles.lead}>{lead}</View> : null}
      {action ? <View style={[styles.action, lead ? styles.actionAfterLead : null]}><Button label={action.label} onPress={action.onPress} /></View> : null}
      {away ? <TextLink label={away.label} onPress={away.onPress} /> : null}
    </View>
  );
}

/** Splits an error message into its first sentence (the title) and the rest. */
export function errorLead(body: string): { title: string; rest: string } {
  const m = body.match(/^(.+?[.?])\s+(.+)$/s);
  return m ? { title: m[1], rest: m[2] } : { title: body, rest: "" };
}

/** `away`: a second way on, for screens with no tab bar (so an error is never a dead end). */
/** `petal`: a page's main error (not one inside a card or a sheet) shows a petal: offline, or "that didn't load". */
export function ErrorState({ body, onRetry, away, art, petal }: { body: string; onRetry: () => void; away?: { label: string; onPress: () => void }; art?: CharacterName; petal?: boolean }) {
  const offline = useOffline();
  return (
    <View style={styles.box} accessibilityRole="alert">
      {petal ? <View style={styles.petal}><PetalStill name={offline ? "offline" : "oops"} /></View> : <Mark art={art} />}
      {/* The specific sentence leads (01/12/2026): "We couldn't load your giving." rather than a stock "Something went
          wrong" above it. The rest of the words, usually what to do now, sit underneath. */}
      <Text variant="h2" style={styles.title}>{errorLead(body).title}</Text>
      {errorLead(body).rest ? <Text variant="bodyMuted" style={styles.body}>{errorLead(body).rest}</Text> : null}
      <View style={styles.action}><Button label="Try again" onPress={onRetry} /></View>
      {away ? <TextLink label={away.label} onPress={away.onPress} /> : null}
    </View>
  );
}

/** The picture above an empty or error state: a Givezy character, or a quiet ring and dot. Decoration only. */
function Mark({ art }: { art?: CharacterName }) {
  if (art) return <Character name={art} width={160} style={{ marginBottom: 6 }} float={false} />;
  return (
    <View style={styles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.markRing} />
      <View style={styles.markDot} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: "center", gap: 10, paddingVertical: 36, paddingHorizontal: 8 },
  title: { textAlign: "center", fontSize: 24, lineHeight: 30 },
  body: { textAlign: "center", maxWidth: 340 },
  action: { marginTop: 10, alignSelf: "stretch" },
  lead: { alignSelf: "center", marginTop: 6 },
  actionAfterLead: { marginTop: 0 },
  petal: { marginBottom: 6 },
  mark: { width: 64, height: 64, marginBottom: 6, alignItems: "center", justifyContent: "center" },
  markRing: { width: 56, height: 56, borderRadius: 28, borderWidth: 6, borderColor: colors.lightPurple },
  markDot: { position: "absolute", right: 2, top: 4, width: 14, height: 14, borderRadius: 7, backgroundColor: colors.orange },
});

/** Shown while offline: the screen is the giving the phone saved last time. */
export function OfflineNote({ savedAt, onRetry }: { savedAt: Date | null; onRetry?: () => void }) {
  // A screen without pull to refresh (a charity's page) passes onRetry and gets a "Try again" link instead.
  const tail = onRetry ? "" : " Pull down to try again.";
  return (
    <View accessibilityRole="alert" style={{ padding: 12, borderRadius: radius.control, backgroundColor: colors.lilacSoft, gap: 2 }}>
      <Text style={{ fontSize: 15, lineHeight: 21 }}>
        {savedAt
          ? `We couldn't refresh, so this is what was saved on ${ddmmyyyy(jhbDay(savedAt))} at ${hhmm(savedAt)}.${tail}`
          : `We couldn't load everything on this page. Check your connection.${tail}`}
      </Text>
      {onRetry ? <View style={{ alignItems: "flex-start" }}><TextLink label="Try again" onPress={onRetry} /></View> : null}
    </View>
  );
}
