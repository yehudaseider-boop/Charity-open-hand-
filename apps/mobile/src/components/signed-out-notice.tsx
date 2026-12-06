import { router, useGlobalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccount } from "@/lib/account";
import { SIGNED_OUT_NOTICE } from "@/lib/session-end";
import { colors, fonts, radius } from "@/theme/tokens";
import { Button, TextLink } from "./button";
import { Text } from "./text";

/**
 * Said once, over whatever screen is open, when a sign-in ends without the person pressing Sign out (shared phone,
 * 06/12/2026): what happened, what is safe, and one next step. Preview: add ?demo=signed-out to any screen.
 */
export function SignedOutNotice() {
  const account = useAccount();
  const insets = useSafeAreaInsets();
  // Preview only, as the thank-you's ?demo=thanks: a link must never make the live app show this.
  const params = useGlobalSearchParams<{ demo?: string }>();
  const [demoClosed, setDemoClosed] = useState(false);
  const demo = account.status === "preview" && params.demo === "signed-out" && !demoClosed;
  if (!demo && !account.signedOutNotice) return null;
  const close = () => (demo ? setDemoClosed(true) : account.dismissSignedOutNotice());
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8 }]}>
      <View style={styles.card} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <Text style={styles.title}>{SIGNED_OUT_NOTICE.title}</Text>
        <Text style={styles.body}>{SIGNED_OUT_NOTICE.body}</Text>
        <View style={styles.actions}>
          <Button
            label="Sign in"
            onPress={() => {
              close();
              router.navigate("/account");
            }}
          />
          <TextLink label="OK" onPress={close} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 16, right: 16 },
  card: {
    gap: 10,
    padding: 18,
    borderRadius: radius.card,
    borderWidth: 1.5,
    borderColor: colors.lightPurple,
    backgroundColor: colors.lilacSoft,
    shadowColor: colors.navy,
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  title: { fontFamily: fonts.display, fontSize: 20, lineHeight: 25, color: colors.navy },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.ink },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 16 },
});
