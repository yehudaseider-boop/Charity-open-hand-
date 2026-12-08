import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { haptic } from "@/lib/haptics";
import { buttonTextFit } from "@/lib/give-checks";
import { labelWait } from "@/lib/give-stage";
import { giveButtonHint } from "@/lib/one-tap";
import { endPress, onRelease, pressGave, startPress, touchEnded, touchStarted, type Finger, type Press } from "@/lib/give-press";
import { reduceMotion } from "@/lib/motion";
import { colors, radius, type } from "@/theme/tokens";
import { DropBurst } from "./drop-burst";
import { CheckIcon } from "./icons";
import { Text } from "./text";

/** How long the button is held, in milliseconds: long enough to mean it, short enough not to be a chore. */
export const HOLD_MS = 800;
/** A second quick tap this soon after the hint gives too, for anyone who can't hold a button down. */
const SECOND_TAP_MS = 3000;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const RING = 12;
const CIRC = 2 * Math.PI * RING;

/** The words of the current stage, each kept up at least LABEL_MIN_MS so a quick stage doesn't flicker past unread. */
function useHeldLabel(wanted: string, active: boolean): string {
  // `since` is null until the stage's clock has been stamped (just after it first shows).
  const [held, setHeld] = useState<{ label: string; since: number | null }>({ label: wanted, since: 0 });
  const [wasActive, setWasActive] = useState(active);
  // Starting a new gift shows its first stage at once (set while rendering, the way React asks for a reset).
  if (active !== wasActive) {
    setWasActive(active);
    setHeld({ label: wanted, since: active ? null : 0 });
  }
  useEffect(() => {
    if (!active) return;
    if (held.since === null) {
      const id = setTimeout(() => setHeld((h) => ({ ...h, since: Date.now() })), 0);
      return () => clearTimeout(id);
    }
    if (held.label === wanted) return;
    const id = setTimeout(() => setHeld({ label: wanted, since: Date.now() }), labelWait(held.since, Date.now()));
    return () => clearTimeout(id);
  }, [wanted, active, held]);
  return active ? held.label : wanted;
}

/** A soft lighter band that slides across the working button, over and over (transform only). Left out when the phone asks for less motion. */
function Sweep({ width }: { width: number }) {
  const [x] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(x, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [x]);
  const band = Math.max(80, Math.round(width * 0.4));
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        bottom: 0,
        width: band,
        backgroundColor: colors.orange,
        opacity: 0.55,
        transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-band, width] }) }],
      }}
    />
  );
}

/** A small arc that turns while the gift goes through; a still arc when the phone asks for less motion. */
function Working() {
  const [turn] = useState(() => new Animated.Value(0));
  const [calm] = useState(() => reduceMotion());
  useEffect(() => {
    if (calm) return;
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [turn, calm]);
  return (
    <Animated.View style={{ width: 30, height: 30, transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }] }}>
      <Svg width={30} height={30} viewBox="0 0 30 30">
        <Circle cx={15} cy={15} r={RING} stroke={colors.navy} strokeOpacity={0.22} strokeWidth={3.5} fill="none" />
        <Circle cx={15} cy={15} r={RING} stroke={colors.navy} strokeWidth={3.5} fill="none" strokeLinecap="round" strokeDasharray={`${CIRC * 0.28} ${CIRC}`} />
      </Svg>
    </Animated.View>
  );
}

/** The tick, which pops in once (still when the phone asks for less motion). */
function Tick() {
  const [pop] = useState(() => new Animated.Value(reduceMotion() ? 1 : 0.4));
  useEffect(() => {
    if (reduceMotion()) return;
    Animated.spring(pop, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }).start();
  }, [pop]);
  return (
    <Animated.View style={{ transform: [{ scale: pop }] }}>
      <CheckIcon size={26} color={colors.navy} />
    </Animated.View>
  );
}

/**
 * The Give button, held rather than tapped (11/11/2026): press and hold, a ring fills and the button fills with it,
 * soft ticks along the way and a firm thump at the end, and then it gives. Letting go early takes it back, so a
 * gift is never an accident: lifting, sliding off, a cancelled touch or the app going to the background only stop
 * it. Everyone can still give without holding: a screen reader's double tap, the keyboard's Enter, and a second quick
 * tap after the hint (a release inside the button) all give at once.
 *
 * After the thump the button shows what is really happening (12/11/2026): a calm sweep across it and the words of the
 * current stage (busyLabel changes with the stage; each stays up at least a moment). The tick and the small burst show
 * only when `confirmed` is true, which the caller sets only once the payment provider has said the gift is paid. A
 * phone set to reduce motion gets the same words with a still arc and a still tick.
 *
 * With `oneTap` (07/12/2026, lib/one-tap.ts: the person chose "Give with one tap", or the phone's screen reader is on)
 * one tap gives at once: no fill, no hint. The caller's label then says "Give" rather than "Hold to give", and the
 * amount still shows on it. Each touch is judged by how the button was when it went down (lib/give-press.ts): one that
 * went down while the button was busy never gives when it lifts.
 */
export function HoldToGive({ label, busyLabel, busy, disabled, ready = true, confirmed, oneTap = false, onConfirm }: { label: string; busyLabel: string; busy: boolean; disabled?: boolean; ready?: boolean; confirmed?: boolean; oneTap?: boolean; onConfirm: () => void | Promise<unknown> }) {
  const [progress] = useState(() => new Animated.Value(0));
  const [phase, setPhase] = useState<"idle" | "holding" | "done">("idle");
  const [hint, setHint] = useState(false);
  const run = useRef<Animated.CompositeAnimation | null>(null);
  const done = useRef(false);
  const mounted = useRef(true);
  /** The current touch, as it was when it went down (lib/give-press.ts); null once released. */
  const touch = useRef<Press | null>(null);
  /** The physical finger on the button (the phone's own touch start and end), so sliding off and back is one touch. */
  const finger = useRef<Finger>({ count: 0, down: false });
  /** The fill is running (a ref, so a touch ending reads it as it is now). */
  const holdingNow = useRef(false);
  const ticks = useRef(0);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyNow = useRef(busy);
  const confirmNow = useRef(onConfirm);
  useEffect(() => {
    busyNow.current = busy;
    confirmNow.current = onConfirm;
  });

  // A faint tick a third and two thirds of the way round.
  useEffect(() => {
    const id = progress.addListener(({ value }) => {
      const step = value >= 0.67 ? 2 : value >= 0.34 ? 1 : 0;
      if (step > ticks.current) {
        ticks.current = step;
        haptic.tap();
      }
    });
    return () => progress.removeListener(id);
  }, [progress]);

  const reset = () => {
    holdingNow.current = false;
    done.current = false;
    ticks.current = 0;
    setPhase("idle");
    Animated.timing(progress, { toValue: 0, duration: 160, useNativeDriver: false }).start();
  };
  const stopHolding = () => {
    holdingNow.current = false;
    run.current?.stop();
    if (!done.current) reset();
  };

  // Leaving the screen mid-hold never goes on to give: the fill stops and nothing is confirmed.
  useEffect(() => {
    const animation = run;
    return () => {
      mounted.current = false;
      animation.current?.stop();
      if (hintTimer.current) clearTimeout(hintTimer.current);
    };
  }, []);
  // The app going to the background mid-hold (a call, the home swipe) stops the hold too.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") stopHolding();
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Once the payment attempt ends (busy goes back to false) the button is ready again.
  useEffect(() => {
    if (!busy && done.current) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  const off = Boolean(disabled) || busy || Boolean(confirmed);
  // Not ready (no amount yet, 01/12/2026): the button looks quiet and does not fill, and a tap goes straight to the
  // give check, which says what is missing. Nothing can be given from here until the amount is there.
  const waiting = !off && !ready;
  const complete = () => {
    if (done.current || off) return;
    done.current = true;
    holdingNow.current = false;
    // The touch that gave (its fill finished) can never give again, even if the button comes back before it lifts.
    touch.current = pressGave(touch.current);
    setPhase("done");
    setHint(false);
    haptic.firm();
    // When the give step finishes without starting a payment (a field to fix, no connection), the button comes
    // straight back; while a payment is under way it waits for busy to end.
    void Promise.resolve()
      .then(() => confirmNow.current())
      .catch(() => undefined)
      .finally(() => {
        if (mounted.current && !busyNow.current) reset();
      });
  };

  const pressIn = (e: GestureResponderEvent) => {
    const kind = (e?.nativeEvent as { type?: string } | undefined)?.type ?? "";
    touch.current = startPress({ off, waiting, done: done.current, oneTap }, Date.now(), kind.startsWith("key"), finger.current, touch.current);
    if (!touch.current.fills) return;
    holdingNow.current = true;
    ticks.current = 0;
    setPhase("holding");
    haptic.soft();
    run.current?.stop();
    run.current = Animated.timing(progress, { toValue: 1, duration: HOLD_MS, easing: Easing.linear, useNativeDriver: false });
    run.current.start(({ finished }) => finished && complete());
  };
  // Lifting the finger, sliding it off, or the phone cancelling the touch: never gives, and a running fill always
  // stops (even if one tap was switched on meanwhile).
  const pressOut = () => {
    const ended = endPress(touch.current, Date.now(), holdingNow.current && !done.current);
    touch.current = ended.press;
    if (ended.stopFill) stopHolding();
  };
  // Only a release inside the button arrives here (lib/give-press.ts). A short one is a tap: the first explains, a
  // second gives (for anyone who can't hold). A screen reader's double tap and switch control can arrive with no touch
  // just before. On one tap, a release gives at once.
  const press = () => {
    const step = onRelease(touch.current, { off, waiting, done: done.current, oneTap, hint }, Date.now());
    touch.current = null;
    if (step === "check") {
      void Promise.resolve().then(() => confirmNow.current()).catch(() => undefined);
      return;
    }
    if (step === "give") return complete();
    if (step !== "show-hint") return;
    setHint(true);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(false), SECOND_TAP_MS);
  };

  const working = busy && phase === "done";
  const quiet = (off || waiting) && phase !== "done";
  const face = confirmed || quiet ? (confirmed ? { bg: colors.orange, text: colors.navy, edge: colors.orangeEdge } : { bg: colors.lilacSoft, text: colors.muted, edge: colors.hairline }) : { bg: colors.orange, text: colors.navy, edge: colors.orangeEdge };
  const holding = phase === "holding";
  const stageWords = useHeldLabel(busyLabel, busy);
  const text = confirmed ? "Gift confirmed" : busy ? stageWords : holding ? "Keep holding…" : phase === "done" ? stageWords : label;
  const [width, setWidth] = useState(0);
  const calm = reduceMotion();
  // Said aloud by a screen reader at each step, and when the gift is confirmed (iOS needs the announcement; Android reads the live region).
  useEffect(() => {
    if (confirmed) AccessibilityInfo.announceForAccessibility("Gift confirmed");
    else if (busy) AccessibilityInfo.announceForAccessibility(stageWords);
  }, [confirmed, busy, stageWords]);
  return (
    <View style={{ gap: 6 }}>
      {/* The phone's own touch start and end, delivered here wherever the finger lifts (lib/give-press.ts). */}
      <View
        onTouchStart={() => {
          const started = touchStarted(finger.current, touch.current);
          finger.current = started.finger;
          touch.current = started.press;
        }}
        onTouchEnd={() => (finger.current = touchEnded(finger.current))}
        onTouchCancel={() => (finger.current = touchEnded(finger.current))}
      >
      <Pressable
        onPressIn={pressIn}
        onPressOut={pressOut}
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={confirmed ? "Gift confirmed" : busy ? stageWords : label}
        accessibilityHint={giveButtonHint(oneTap, !waiting)}
        accessibilityState={{ disabled: off, busy: busy && !confirmed }}
        accessibilityActions={[{ name: "activate", label }]}
        onAccessibilityAction={() => (waiting ? void confirmNow.current() : complete())}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        style={[styles.base, { backgroundColor: face.bg, borderBottomColor: face.edge, borderBottomWidth: holding ? 2 : 5, marginTop: holding ? 3 : 0 }]}
      >
        {confirmed || !quiet ? <Animated.View pointerEvents="none" style={[styles.fill, { transform: [{ scaleX: busy || phase === "done" || confirmed ? 1 : progress }] }]} /> : null}
        {working && !calm && width > 0 ? <Sweep width={width} /> : null}
        <View style={styles.inner} pointerEvents="none">
          {confirmed ? (
            <Tick />
          ) : quiet ? null : working ? (
            <Working />
          ) : (
            <Svg width={30} height={30} viewBox="0 0 30 30" style={{ transform: [{ rotate: "-90deg" }] }}>
              <Circle cx={15} cy={15} r={RING} stroke={colors.navy} strokeOpacity={0.22} strokeWidth={3.5} fill="none" />
              <AnimatedCircle cx={15} cy={15} r={RING} stroke={colors.navy} strokeWidth={3.5} fill="none" strokeLinecap="round" strokeDasharray={CIRC} strokeDashoffset={progress.interpolate({ inputRange: [0, 1], outputRange: [CIRC, 0] })} />
            </Svg>
          )}
          {/* One line, always: a long total ("Hold to give R1 034 511.79") shrinks to fit instead of breaking mid-number
              (22/11/2026, 320 wide). The phone apps shrink it themselves; the web build is given a smaller size. */}
          <Text style={[type.button, { color: face.text, flexShrink: 1 }, buttonTextFit(text, width, type.button.fontSize)]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} accessibilityLiveRegion="polite">{text}</Text>
        </View>
      </Pressable>
      {/* The drops rise from the button's top edge, clear of its words. */}
      {confirmed ? (
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 1 }}>
          <DropBurst compact />
        </View>
      ) : null}
      </View>
      {hint && !oneTap ? (
        <Text variant="label" style={styles.hint} accessibilityLiveRegion="polite">
          Press and hold the button to give. Or tap it twice.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 58, borderRadius: radius.control, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, overflow: "hidden" },
  fill: { position: "absolute", left: 0, top: 0, bottom: 0, right: 0, backgroundColor: colors.orangeEdge, transformOrigin: "left center" } as object,
  inner: { flexDirection: "row", alignItems: "center", gap: 10, maxWidth: "100%" },
  hint: { textAlign: "center" },
});
