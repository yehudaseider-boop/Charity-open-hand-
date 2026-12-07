import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { GIVE_IN_APP } from "@/lib/give-entry";
import { chooseOneTap, useOneTap } from "@/lib/one-tap-store";
import { colors, fonts, radius } from "@/theme/tokens";
import { SwitchRow } from "./switch-row";
import { Text } from "./text";

/**
 * "Give with one tap" on the Account tab (Yehuda, 07/12/2026; lib/one-tap.ts). Off until switched on, kept on this
 * phone. Only where gifts are given in the app: otherwise Give opens the website, which has no hold.
 */
export function OneTapSetting() {
  const { chosen, fromPhone } = useOneTap();
  // A choice the phone couldn't keep still applies now; it says so, by which way it was switched, rather than seeming
  // saved. Off not kept matters most: one tap would quietly come back next time the app opens.
  const [notKept, setNotKept] = useState<"on" | "off" | null>(null);
  if (!GIVE_IN_APP) return null;
  const choose = (on: boolean) => {
    setNotKept(null);
    // An answer about an older change (a quick off and on) is null and changes nothing on screen.
    void chooseOneTap(on).then((kept) => {
      if (kept !== null) setNotKept(kept ? null : on ? "on" : "off");
    });
  };
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.title}>Giving</Text>
      <View style={styles.group}>
        <SwitchRow
          label="Give with one tap"
          description="Tap Give once instead of pressing and holding it."
          more="For anyone who finds holding a button hard. The amount still shows on the button before you give. Kept on this phone only."
          value={chosen}
          onChange={choose}
        />
        {fromPhone && !chosen ? (
          <Text variant="label" accessibilityLiveRegion="polite">Give is already one tap on this phone while a screen reader is on.</Text>
        ) : null}
        {notKept ? (
          <Text variant="label" style={{ color: colors.danger }} accessibilityLiveRegion="polite">
            {notKept === "on"
              ? "We couldn't save this on your phone, so it only lasts until you close the app. Switch it off and on to try again."
              : "We couldn't save this on your phone, so Give may be one tap again when you next open the app. Switch it on and off to try again."}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontFamily: fonts.display, fontSize: 18, lineHeight: 24, color: colors.navy, paddingHorizontal: 4 },
  group: { borderRadius: radius.card, borderWidth: 1.5, borderColor: colors.lightPurple, backgroundColor: colors.surface, paddingHorizontal: 18, paddingVertical: 8, gap: 6 },
});
