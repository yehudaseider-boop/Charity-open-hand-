import { Animated, Image, View, type ViewStyle } from "react-native";
import { useBob } from "./people";

/**
 * The Givezy characters (docs/givezy-characters.md, approved by Yehuda 06/12/2026), the same pictures as the website.
 * Plush hearts for the warm giving moments, and characters made from the logo's petals when Givezy is talking
 * (welcome, questions, help, empty, errors, offline, loading). Each sits whole on its own pale lilac or peach card,
 * saved at three times its size on screen or more. Decoration only: hidden from screen readers. It floats gently,
 * unless the phone asks for less motion.
 */
const pictures = {
  "heart-first-gift": require("../../assets/characters/heart-first-gift.webp"),
  "heart-gift-confirmed": require("../../assets/characters/heart-gift-confirmed.webp"),
  "heart-goal": require("../../assets/characters/heart-goal.webp"),
  "heart-monthly": require("../../assets/characters/heart-monthly.webp"),
  "heart-receipt": require("../../assets/characters/heart-receipt.webp"),
  "heart-thank-you": require("../../assets/characters/heart-thank-you.webp"),
  "petal-empty": require("../../assets/characters/petal-empty.webp"),
  "petal-error": require("../../assets/characters/petal-error.webp"),
  "petal-help": require("../../assets/characters/petal-help.webp"),
  "petal-loading": require("../../assets/characters/petal-loading.webp"),
  "petal-offline": require("../../assets/characters/petal-offline.webp"),
  "petal-questions": require("../../assets/characters/petal-questions.webp"),
  "petal-search": require("../../assets/characters/petal-search.webp"),
  "petal-welcome": require("../../assets/characters/petal-welcome.webp"),
} as const;

export type CharacterName = keyof typeof pictures;

export function Character({ name, width, style, float = true }: { name: CharacterName; width: number; style?: ViewStyle; float?: boolean }) {
  const y = useBob(float, 6, 3200);
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height: width, transform: [{ translateY: y }] }, style]}
    >
      <Image source={pictures[name]} style={{ width, height: width }} resizeMode="contain" />
    </Animated.View>
  );
}

/**
 * The cause objects: a soft clay object with a small heart for each cause on the launch list, no face, on a pale lilac
 * or peach card. Found by the cause's name ("Food and welfare" is food-and-welfare); a cause added later has none, and
 * shows its name alone.
 */
const causePictures: Record<string, number> = {
  "animals": require("../../assets/causes/animals.webp"),
  "arts-and-culture": require("../../assets/causes/arts-and-culture.webp"),
  "children-and-youth": require("../../assets/causes/children-and-youth.webp"),
  "disability": require("../../assets/causes/disability.webp"),
  "disaster-relief": require("../../assets/causes/disaster-relief.webp"),
  "education": require("../../assets/causes/education.webp"),
  "elderly-care": require("../../assets/causes/elderly-care.webp"),
  "environment": require("../../assets/causes/environment.webp"),
  "faith-communities": require("../../assets/causes/faith-communities.webp"),
  "food-and-welfare": require("../../assets/causes/food-and-welfare.webp"),
  "health": require("../../assets/causes/health.webp"),
  "housing-and-shelter": require("../../assets/causes/housing-and-shelter.webp"),
};

export const causeKey = (label: string) => label.trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function hasCauseObject(label: string): boolean {
  return causeKey(label) in causePictures;
}

/** A cause object at the given size, or nothing when the cause has no picture. Decoration only. */
export function CauseObject({ label, size, style }: { label: string; size: number; style?: ViewStyle }) {
  const source = causePictures[causeKey(label)];
  if (!source) return null;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={style}>
      <Image source={source} style={{ width: size, height: size }} resizeMode="contain" />
    </View>
  );
}
