import { Linking, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EmptyState } from "@/components/states";
import { helpLine, helpMailto } from "@/lib/help";
import { colors, space } from "@/theme/tokens";
import { Text } from "./text";

/**
 * The whole app, when a store build is missing its database or website settings (setup-check.ts, 04/12/2026): what
 * happened, that nothing was lost, what to do, and a person to reach. Never the design preview's sample charities.
 * Nothing the donor can fix: an update of the app brings the settings.
 */
export function SetupMissing() {
  const insets = useSafeAreaInsets();
  const mail = helpMailto(undefined, "The Givezy app can't connect");
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.cream }} contentContainerStyle={{ paddingTop: insets.top + 40, paddingBottom: insets.bottom + 40, paddingHorizontal: space.gutter }}>
      <View accessibilityRole="alert">
        <EmptyState
          art="petal-offline"
          title="Givezy can't connect right now"
          body="This copy of the app can't reach Givezy, so it can't show charities or your giving. Nothing on your account was changed. Please update the app from the App Store or Google Play, then open it again."
          action={mail ? { label: "Email us", onPress: () => void Linking.openURL(mail).catch(() => undefined) } : undefined}
        />
        <Text variant="bodyMuted" style={styles.help}>{helpLine()}</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  help: { textAlign: "center" },
});
