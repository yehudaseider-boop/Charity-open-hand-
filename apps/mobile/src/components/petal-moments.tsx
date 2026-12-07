import { useEffect, useState } from "react";
import { Animated, Easing, Image, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { reduceMotion } from "@/lib/motion";
import { colors } from "@/theme/tokens";

/**
 * The petal moments (Yehuda, 07/12/2026: characters that act, not stand there; polished 07/12/2026 to look premium,
 * not like stickers). The 3D petals made from the logo's three shapes each do one small thing at one moment: while a
 * payment is confirming two of them pass a heart for about a minute, and when a Discover search finds nothing one
 * shrugs, then points at "Ask us to add it". On first open the three petals say hello on the welcome
 * (in place of the heart, 07/12/2026; see docs/givezy-characters.md). Each moves briefly, with a soft landing and no cartoon bounce, and shows its end
 * state when the phone asks for less motion. Each petal that stands has a soft contact shadow. Decoration only: hidden
 * from screen readers, never pressable, never over words, buttons, fields or amounts.
 *
 * The pictures are cut at the same scale and saved at three times their size on screen, so within a moment every petal
 * is shown at one common factor of its natural size and the petals stay the same size relative to each other.
 */
const petals = {
  "catch-lilac": { source: require("../../assets/petals/catch-lilac.webp"), w: 329, h: 358 },
  "catch-blue": { source: require("../../assets/petals/catch-blue.webp"), w: 318, h: 376 },
  shrug: { source: require("../../assets/petals/shrug.webp"), w: 360, h: 316 },
  point: { source: require("../../assets/petals/point.webp"), w: 323, h: 318 },
  // Yehuda, 07/12/2026: Givezy talking when something is not right, and saying hello.
  offline: { source: require("../../assets/petals/offline.webp"), w: 422, h: 350 },
  oops: { source: require("../../assets/petals/oops.webp"), w: 231, h: 340 },
  // Saved 900 wide so the welcome (at most 280 wide) shows it at more than three times its size.
  hello: { source: require("../../assets/petals/hello.webp"), w: 900, h: 385 },
} as const;

type PetalName = keyof typeof petals;

/** A soft landing: quick at first, settling gently, no overshoot. */
const LAND = Easing.bezier(0.2, 0.8, 0.2, 1);

/** The factor that shows a petal at a given width on screen. */
export function factorForWidth(name: PetalName, width: number) {
  return petals[name].w / width;
}

/** A petal's size on screen: its natural pixel size divided by one factor (3 is its intended size). */
function sizeOf(name: PetalName, factor: number) {
  const p = petals[name];
  return { width: Math.round(p.w / factor), height: Math.round(p.h / factor) };
}

function Petal({ name, factor }: { name: PetalName; factor: number }) {
  return <Image source={petals[name].source} style={sizeOf(name, factor)} resizeMode="contain" />;
}

const hidden = { pointerEvents: "none", accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const;

/** Room under a standing petal's feet for its contact shadow. */
const SHADOW_ROOM = 6;

/** A soft contact shadow under a standing petal: two ink ellipses, the outer fainter, so it reads as blurred. */
function ContactShadow({ width, centre }: { width: number; centre: number }) {
  const ellipse = (w: number, h: number, opacity: number) => (
    <View style={{ position: "absolute", left: centre - h / 2, bottom: 0, width: h, height: h, borderRadius: h / 2, backgroundColor: colors.ink, opacity, transform: [{ scaleX: w / h }] }} />
  );
  return (
    <>
      {ellipse(width * 0.8, 9, 0.06)}
      {ellipse(width * 0.55, 6, 0.1)}
    </>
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

const RELAY = 5.7;
const HEART = 18;
const RELAY_GAP = 36;
const ARC = 12;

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
    const ease = Easing.bezier(0.45, 0, 0.2, 1);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration: 820, easing: ease, useNativeDriver: true }),
        Animated.delay(380),
        Animated.timing(t, { toValue: 0, duration: 820, easing: ease, useNativeDriver: true }),
        Animated.delay(380),
      ]),
    );
    loop.start();
    const rest = setTimeout(() => {
      loop.stop();
      Animated.timing(t, { toValue: 0.5, duration: 500, easing: LAND, useNativeDriver: true }).start();
    }, RELAY_FOR_MS);
    return () => {
      clearTimeout(rest);
      loop.stop();
    };
  }, [t, still]);
  const blue = sizeOf("catch-blue", RELAY);
  const lilac = sizeOf("catch-lilac", RELAY);
  const width = blue.width + RELAY_GAP + lilac.width;
  // Room above the hands for the heart's low arc, and under the feet for the shadows.
  const height = Math.max(blue.height, lilac.height) + HEART + SHADOW_ROOM;
  const top = (h: number) => height - SHADOW_ROOM - h;
  // The raised hands: blue's right hand and lilac's left hand, near the top of each picture.
  const fromX = blue.width * 0.86;
  const fromY = top(blue.height) + blue.height * 0.06;
  const toX = blue.width + RELAY_GAP + lilac.width * 0.1;
  const toY = top(lilac.height) + lilac.height * 0.1;
  const midY = (fromY + toY) / 2 - ARC;
  const x = t.interpolate({ inputRange: [0, 1], outputRange: [fromX, toX] });
  // A low arc from hand to hand (sine-shaped), resting at its top, between their hands.
  const y = t.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [fromY, (fromY * 3 + toY) / 4 - ARC * 0.71, midY, (fromY + toY * 3) / 4 - ARC * 0.71, toY] });
  return (
    <View {...hidden} style={{ width, height, alignSelf: "center" }}>
      <ContactShadow width={blue.width} centre={blue.width / 2} />
      <ContactShadow width={lilac.width} centre={width - lilac.width / 2} />
      <View style={{ position: "absolute", left: 0, bottom: SHADOW_ROOM }}>
        <Petal name="catch-blue" factor={RELAY} />
      </View>
      <View style={{ position: "absolute", right: 0, bottom: SHADOW_ROOM }}>
        <Petal name="catch-lilac" factor={RELAY} />
      </View>
      <Animated.View style={{ position: "absolute", left: -HEART / 2, top: -HEART / 2, transform: [{ translateX: x }, { translateY: y }] }}>
        <Heart size={HEART} />
      </Animated.View>
    </View>
  );
}

/** The nothing-found shrug and point share one factor (about 80dp tall). */
const NOTHING = 4;

/**
 * Moment 3, a search that finds nothing: the orange petal shrugs for about three seconds, then points down to the right at
 * "Ask us to add it". With `pointAt` off (no way to ask) it only shrugs. With less motion: the pointing petal alone.
 */
export function NothingFound({ pointAt }: { pointAt: boolean }) {
  const [still] = useState(() => reduceMotion());
  const [swap] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    if (still || !pointAt) return;
    const run = Animated.timing(swap, { toValue: 1, duration: 360, delay: 3000, easing: LAND, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [swap, still, pointAt]);
  const shrug = sizeOf("shrug", NOTHING);
  const point = sizeOf("point", NOTHING);
  const width = Math.max(shrug.width, point.width);
  const box = { width, height: Math.max(shrug.height, point.height) + SHADOW_ROOM };
  return (
    <View {...hidden} style={box}>
      <ContactShadow width={point.width * 0.75} centre={width / 2} />
      <Animated.View style={[styles.layer, { opacity: pointAt ? swap.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) : 1 }]}>
        <Petal name="shrug" factor={NOTHING} />
      </Animated.View>
      {pointAt ? (
        // A tiny settle as the point arrives (no more than 3%).
        <Animated.View style={[styles.layer, { opacity: swap, transform: [{ scale: swap.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }] }]}>
          <Petal name="point" factor={NOTHING} />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** The still petals share one factor with the nothing-found petal, so every petal is the same size on every screen. */
const STILL = NOTHING;

/**
 * A petal that stands and says one thing (Yehuda, 07/12/2026): the blue petal holding an unplugged cable when the
 * phone is offline, the lilac petal with a hand on its head when a page didn't load. It arrives once (a soft rise and
 * settle, no bounce), then stands still on its shadow. With less motion it is simply there.
 */
export function PetalStill({ name, factor = STILL }: { name: "offline" | "oops" | "hello"; factor?: number }) {
  const [still] = useState(() => reduceMotion());
  const [v] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    if (still) return;
    const run = Animated.timing(v, { toValue: 1, duration: 420, delay: 120, easing: LAND, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [v, still]);
  const size = sizeOf(name, factor);
  return (
    <View {...hidden} style={{ width: size.width, height: size.height + SHADOW_ROOM, alignSelf: "center" }}>
      {/* One shadow under each petal: the hello picture has three, at about a sixth, a half and five sixths across. */}
      {(name === "hello" ? [0.17, 0.5, 0.83] : [0.5]).map((at) => (
        <ContactShadow key={at} width={name === "hello" ? size.width * 0.24 : Math.min(size.width, size.height * 0.75)} centre={size.width * at} />
      ))}
      <Animated.View style={[styles.layer, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }, { scaleY: v.interpolate({ inputRange: [0, 0.85, 1], outputRange: [1, 0.97, 1] }) }] }]}>
        <Petal name={name} factor={factor} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: "absolute", left: 0, right: 0, bottom: SHADOW_ROOM, alignItems: "center" },
});
