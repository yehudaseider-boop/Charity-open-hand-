import { Image, StyleSheet, View, type ImageStyle, type ViewStyle } from "react-native";
import { colors } from "@/theme/tokens";

/*
 * The fleece look (trial on the try/plush-look branch, 06/12/2026; Yehuda picked "Fleece" from three mock-ups): the
 * app's surfaces share the characters' soft fur, as on the website (src/app/globals.css, "Fleece look"). Two small
 * fibre tiles, white on transparent, repeated and tinted with Givezy colours at low strength; a splash shape with a
 * furry edge for the blobs. Pictures, not live effects, so scrolling costs nothing extra.
 */
const FINE = require("../../assets/fleece/fibre-fine.png");
const COARSE = require("../../assets/fleece/fibre-coarse.png");
const BLOB = require("../../assets/fleece/blob.png");

export type FleeceTone = "blue" | "light" | "lilac" | "peach";

type Layer = { src: number; tint: string; opacity: number };

const LAYERS: Record<FleeceTone, Layer[]> = {
  /** Blue blocks, blue and navy buttons: white fibres over deep-blue fibres. */
  blue: [
    { src: COARSE, tint: colors.blueEdge, opacity: 0.45 },
    { src: FINE, tint: colors.onInk, opacity: 0.3 },
  ],
  /** Orange buttons and lavender: white fibres. */
  light: [{ src: FINE, tint: colors.onInk, opacity: 0.3 }],
  /** Pale lilac cards: lavender fibres. */
  lilac: [{ src: FINE, tint: colors.lilac, opacity: 0.55 }],
  /** Peach cards: orange fibres. */
  peach: [{ src: FINE, tint: colors.orange, opacity: 0.3 }],
};

/** The fibre texture, filling its parent (give the parent overflow: "hidden" and its own corner radius). */
export function Fleece({ tone }: { tone: FleeceTone }) {
  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: "none" }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {LAYERS[tone].map((l, i) => (
        <Image key={i} source={l.src} resizeMode="repeat" style={[StyleSheet.absoluteFill, { tintColor: l.tint, opacity: l.opacity, width: "100%", height: "100%" }]} />
      ))}
    </View>
  );
}

/** A splash with a furry edge, in one colour (replaces a flat round shape). */
export function FuzzySplash({ color, style }: { color: string; style?: ImageStyle }) {
  return <Image source={BLOB} resizeMode="stretch" style={[{ tintColor: color }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

/** A soft halo, like fur catching the light, round a button or card of this colour. */
export function fleeceHalo(color: string, strength = 0.45): ViewStyle {
  return { boxShadow: `0 0 10px 2px ${hexToRgba(color, strength)}` } as ViewStyle;
}

function hexToRgba(hex: string, a: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** The tone of fibre for a background colour, or null where the surface stays plain (white). */
export function fleeceToneFor(bg: string): FleeceTone | null {
  if (bg === colors.blue || bg === colors.navy) return "blue";
  if (bg === colors.orange || bg === colors.lilac) return "light";
  if (bg === colors.lilacSoft) return "lilac";
  if (bg === colors.peach) return "peach";
  return null;
}
