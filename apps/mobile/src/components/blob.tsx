import { View, type ViewStyle } from "react-native";
import { FuzzySplash } from "./fleece";

/**
 * An organic splash: a rounded, slightly uneven shape in one colour, with a furry edge (the fleece look, 06/12/2026;
 * it was a flat shape with uneven corners). Purely decorative. Not the logo's splash (that is an image, see splash.tsx).
 */
export function Blob({ size, color, rotate = 0, stretch = 1, style }: { size: number; color: string; rotate?: number; stretch?: number; style?: ViewStyle }) {
  const w = size * stretch;
  return (
    <View pointerEvents="none" style={[{ position: "absolute", width: w, height: size, transform: [{ rotate: `${rotate}deg` }] }, style]}>
      <FuzzySplash color={color} style={{ width: w, height: size }} />
    </View>
  );
}
