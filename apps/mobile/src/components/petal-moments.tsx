import { useEffect, useState } from "react";
import { Animated, Easing, Image, StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { reduceMotion, reduceMotionKnown, whenReduceMotionKnown } from "@/lib/motion";
import { colors } from "@/theme/tokens";
import { Splash } from "./splash";

/**
 * The petal moments (Yehuda, 07/12/2026: characters that act, not stand there). The petals made from the logo's three
 * shapes each do one small thing at one moment: they fly in and become the logo on first open, pass a heart while a
 * payment is confirming, and peek over the search on Discover (shrugging, then pointing at "Ask us to add it", when a
 * search finds nothing). Each moves once, briefly; only the payment relay loops, and only while we are truly waiting.
 * With less motion asked for on the phone, each shows its end state (the logo assembly shows just the logo).
 * Decoration only: hidden from screen readers, never pressable, never over words, buttons, fields or amounts.
 *
 * The pictures are cut at the same scale and saved at three times their size on screen, so within a moment every petal
 * is shown at one common factor of its natural size and the petals stay the same size relative to each other.
 */
const petals = {
  "fly-lilac": { source: require("../../assets/petals/fly-lilac.webp"), w: 346, h: 338 },
  "fly-orange": { source: require("../../assets/petals/fly-orange.webp"), w: 346, h: 296 },
  "fly-blue": { source: require("../../assets/petals/fly-blue.webp"), w: 426, h: 353 },
  "catch-lilac": { source: require("../../assets/petals/catch-lilac.webp"), w: 329, h: 358 },
  "catch-blue": { source: require("../../assets/petals/catch-blue.webp"), w: 318, h: 376 },
  peek: { source: require("../../assets/petals/peek.webp"), w: 296, h: 214 },
  shrug: { source: require("../../assets/petals/shrug.webp"), w: 360, h: 316 },
  point: { source: require("../../assets/petals/point.webp"), w: 323, h: 318 },
} as const;

type PetalName = keyof typeof petals;

/** A petal's size on screen: its natural pixel size divided by one factor (3 is its intended size). */
function sizeOf(name: PetalName, factor: number) {
  const p = petals[name];
  return { width: Math.round(p.w / factor), height: Math.round(p.h / factor) };
}

function Petal({ name, factor }: { name: PetalName; factor: number }) {
  return <Image source={petals[name].source} style={sizeOf(name, factor)} resizeMode="contain" />;
}

const hidden = { pointerEvents: "none", accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const;

/** Whether the logo assembly has played in this app session: going back to the welcome never replays it. */
let assembled = false;

/**
 * Moment 1, first open: the lilac, orange and blue petals fly in (from the left, from below, from the right), meet where
 * the logo's shapes sit and shrink into them, so they become the logo. End state: the logo's splash alone.
 */
export function LogoAssembly({ width }: { width: number }) {
  // On a cold start the phone may not have said yet whether it wants less motion: just the splash until it has.
  const [mode, setMode] = useState<"waiting" | "still" | "play">(() => (assembled ? "still" : !reduceMotionKnown() ? "waiting" : reduceMotion() ? "still" : "play"));
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (mode !== "waiting") return;
    let gone = false;
    void whenReduceMotionKnown().then((less) => {
      if (!gone) setMode(assembled || less ? "still" : "play");
    });
    return () => {
      gone = true;
    };
  }, [mode]);
  useEffect(() => {
    if (mode !== "play") return;
    assembled = true;
    const run = Animated.timing(t, { toValue: 1, duration: 1600, easing: Easing.linear, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [t, mode]);
  const height = width / (640 / 451);
  if (mode !== "play") {
    return (
      <View {...hidden} style={{ width, height }}>
        <Splash size={width} />
      </View>
    );
  }
  // Where each shape sits in the logo's splash (fractions of its width and height), where its petal comes from, and when.
  const flights = [
    { name: "fly-lilac", at: [0.15, 0.36], from: { x: -width * 1.6, y: -20 }, start: 0 },
    { name: "fly-orange", at: [0.5, 0.42], from: { x: 0, y: height * 1.8 }, start: 0.1 },
    { name: "fly-blue", at: [0.7, 0.78], from: { x: width * 1.6, y: 10 }, start: 0.2 },
  ] as const;
  const out = Easing.out(Easing.cubic);
  return (
    <View {...hidden} style={{ width, height }}>
      <Animated.View
        style={{
          opacity: t.interpolate({ inputRange: [0, 0.6, 0.88, 1], outputRange: [0, 0, 1, 1] }),
          transform: [{ scale: t.interpolate({ inputRange: [0, 0.6, 0.88, 1], outputRange: [0.8, 0.8, 1.04, 1] }) }],
        }}
      >
        <Splash size={width} />
      </Animated.View>
      {flights.map((f) => {
        const s = sizeOf(f.name, 3);
        const arrive = f.start + 0.5;
        const gone = arrive + 0.22;
        return (
          <Animated.View
            key={f.name}
            style={{
              position: "absolute",
              left: f.at[0] * width - s.width / 2,
              top: f.at[1] * height - s.height / 2,
              opacity: t.interpolate({ inputRange: [0, arrive + 0.05, gone], outputRange: [1, 1, 0], extrapolate: "clamp" }),
              transform: [
                { translateX: t.interpolate({ inputRange: [f.start, arrive], outputRange: [f.from.x, 0], easing: out, extrapolate: "clamp" }) },
                { translateY: t.interpolate({ inputRange: [f.start, arrive], outputRange: [f.from.y, 0], easing: out, extrapolate: "clamp" }) },
                { scale: t.interpolate({ inputRange: [arrive, gone], outputRange: [1, 0.3], extrapolate: "clamp" }) },
              ],
            }}
          >
            <Petal name={f.name} factor={3} />
          </Animated.View>
        );
      })}
    </View>
  );
}

/** A small heart in the accent colour, for the relay. */
function Heart({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 21s-7.2-4.6-9.6-9.1C.7 8.6 2.6 4.5 6.4 4.5c2.3 0 4 1.4 5.6 3.4 1.6-2 3.3-3.4 5.6-3.4 3.8 0 5.7 4.1 4 7.4C19.2 16.4 12 21 12 21z" fill={colors.orange} />
    </Svg>
  );
}

const RELAY = 5.2;
const HEART = 20;
const RELAY_GAP = 56;
const ARC = 30;

/** How long the relay keeps passing the heart. This screen doesn't ask again whether the payment went through, so after
 * about a minute the relay rests rather than claiming we are still actively waiting. */
const RELAY_FOR_MS = 60_000;

/**
 * Moment 2, while a payment is confirming: the blue and lilac petals pass a small heart back and forth between their
 * raised hands, for about a minute (the time the screen says it usually takes), then rest with the heart between them.
 * With less motion: still, the heart in the air between them.
 */
export function PaymentRelay() {
  const [still] = useState(() => reduceMotion());
  const [t] = useState(() => new Animated.Value(still ? 0.5 : 0));
  useEffect(() => {
    if (still) return;
    const ease = Easing.inOut(Easing.quad);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration: 950, easing: ease, useNativeDriver: true }),
        Animated.delay(280),
        Animated.timing(t, { toValue: 0, duration: 950, easing: ease, useNativeDriver: true }),
        Animated.delay(280),
      ]),
    );
    loop.start();
    const rest = setTimeout(() => {
      loop.stop();
      Animated.timing(t, { toValue: 0.5, duration: 500, easing: ease, useNativeDriver: true }).start();
    }, RELAY_FOR_MS);
    return () => {
      clearTimeout(rest);
      loop.stop();
    };
  }, [t, still]);
  const blue = sizeOf("catch-blue", RELAY);
  const lilac = sizeOf("catch-lilac", RELAY);
  const width = blue.width + RELAY_GAP + lilac.width;
  const height = Math.max(blue.height, lilac.height) + ARC;
  const bottomOf = (h: number) => height - h;
  // The raised hands: blue's right hand and lilac's left hand, near the top of each picture.
  const fromX = blue.width * 0.86;
  const fromY = bottomOf(blue.height) + blue.height * 0.06;
  const toX = blue.width + RELAY_GAP + lilac.width * 0.1;
  const toY = bottomOf(lilac.height) + lilac.height * 0.1;
  const x = t.interpolate({ inputRange: [0, 1], outputRange: [fromX, toX] });
  const y = t.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [fromY, (fromY + toY) / 2 - ARC * 0.75, (fromY + toY) / 2 - ARC, (fromY + toY) / 2 - ARC * 0.75, toY] });
  return (
    <View {...hidden} style={{ width, height, alignSelf: "center" }}>
      <View style={{ position: "absolute", left: 0, bottom: 0 }}>
        <Petal name="catch-blue" factor={RELAY} />
      </View>
      <View style={{ position: "absolute", right: 0, bottom: 0 }}>
        <Petal name="catch-lilac" factor={RELAY} />
      </View>
      <Animated.View style={{ position: "absolute", left: -HEART / 2, top: -HEART / 2 - 4, transform: [{ translateX: x }, { translateY: y }] }}>
        <Heart size={HEART} />
      </Animated.View>
    </View>
  );
}

/** Discover's peeking petal. */
const SEARCH = 5.4;
/** The nothing-found shrug and point share one factor (about 80dp tall), bigger than the peek so it's noticed. */
const NOTHING = 4;
/** How far the peeking petal's gloves come down over the search box's top edge. */
const ON_EDGE = 4;

/**
 * Moment 3, Discover: the orange petal peeks over the top edge of the search box at its right end, gloves on the edge,
 * rising once when the screen first shows. Put it inside the search box's wrapper (it sits above it, clear of the field).
 * `hide` when a search finds nothing (the shrug takes over); it comes back without rising again. Left out on very
 * narrow phones, where it would reach the "Find a cause" headline.
 */
export function SearchPeek({ hide = false }: { hide?: boolean }) {
  const narrow = useWindowDimensions().width < 360;
  const [still] = useState(() => reduceMotion());
  const s = sizeOf("peek", SEARCH);
  const [rise] = useState(() => new Animated.Value(still ? 0 : s.height));
  useEffect(() => {
    if (still) return;
    const run = Animated.timing(rise, { toValue: 0, duration: 400, delay: 300, easing: Easing.out(Easing.back(1.4)), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [rise, still]);
  if (narrow) return null;
  return (
    <View {...hidden} style={[styles.peek, { width: s.width, height: s.height, top: ON_EDGE - s.height, opacity: hide ? 0 : 1 }]}>
      <Animated.View style={{ transform: [{ translateY: rise }] }}>
        <Petal name="peek" factor={SEARCH} />
      </Animated.View>
    </View>
  );
}

/**
 * Moment 3, a search that finds nothing: the orange petal shrugs, then (after a moment) points down to the right at
 * "Ask us to add it". With `pointAt` off (no way to ask) it only shrugs. With less motion: the pointing petal alone.
 */
export function NothingFound({ pointAt }: { pointAt: boolean }) {
  const [still] = useState(() => reduceMotion());
  const [swap] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    if (still || !pointAt) return;
    const run = Animated.timing(swap, { toValue: 1, duration: 320, delay: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [swap, still, pointAt]);
  const shrug = sizeOf("shrug", NOTHING);
  const point = sizeOf("point", NOTHING);
  const box = { width: Math.max(shrug.width, point.width), height: Math.max(shrug.height, point.height) };
  return (
    <View {...hidden} style={box}>
      <Animated.View style={[styles.layer, { opacity: pointAt ? swap.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) : 1 }]}>
        <Petal name="shrug" factor={NOTHING} />
      </Animated.View>
      {pointAt ? (
        <Animated.View style={[styles.layer, { opacity: swap }]}>
          <Petal name="point" factor={NOTHING} />
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  peek: { position: "absolute", right: 8, overflow: "hidden" },
  layer: { position: "absolute", left: 0, bottom: 0 },
});
