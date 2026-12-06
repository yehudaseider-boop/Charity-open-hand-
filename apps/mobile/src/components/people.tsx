import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, View, type ViewStyle } from "react-native";
import { reduceMotion } from "@/lib/motion";
import { FuzzySplash } from "./fleece";

/** From this size a bubble is a furry splash rather than a flat dot. */
const FUZZY_FROM = 40;

/** A slow up-and-down float, shared by the Givezy characters and the bubbles. Still when the phone asks for less motion. */
export function useBob(on: boolean, distance: number, ms: number) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on || reduceMotion()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: ms / 2, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: ms / 2, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [on, v, ms]);
  return v.interpolate({ inputRange: [0, 1], outputRange: [0, -distance] });
}

export type Bubble = { size: number; color: string; ring?: boolean; float?: boolean; at: ViewStyle };

/** Dots and rings scattered round a picture or a heading, like the website's (decoration only). */
export function Bubbles({ items }: { items: Bubble[] }) {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      {items.map((b, i) => (
        <OneBubble key={i} b={b} slow={i % 2 === 1} />
      ))}
    </View>
  );
}

function OneBubble({ b, slow }: { b: Bubble; slow: boolean }) {
  const y = useBob(Boolean(b.float), 8, slow ? 5200 : 4000);
  const ring = Math.max(3, Math.round(b.size / 9));
  return (
    <Animated.View
      style={[
        { position: "absolute", width: b.size, height: b.size, borderRadius: b.size / 2, transform: [{ translateY: y }] },
        b.ring ? { borderWidth: ring, borderColor: b.color } : b.size < FUZZY_FROM ? { backgroundColor: b.color } : null,
        b.at,
      ]}
    >
      {/* The fleece look: a big dot gets a furry edge; small drifting dots stay crisp, where fur would only read as blur. */}
      {!b.ring && b.size >= FUZZY_FROM ? <FuzzySplash color={b.color} style={{ width: b.size, height: b.size }} /> : null}
    </Animated.View>
  );
}
