import { router } from "expo-router";
import { StyleSheet, View } from "react-native";
import type { Charity } from "@/data/sample";
import { haptic } from "@/lib/haptics";
import { causeList } from "@/lib/directory";
import { campaignPercent } from "@/lib/live-charities";
import { colors, fonts, radius } from "@/theme/tokens";
import { CharityImage } from "./charity-image";
import { CheckIcon } from "./icons";
import { PressableScale } from "./pressable-scale";
import { LiveBar } from "./live-bar";
import { Text } from "./text";
import { CauseObject } from "./character";

/** "Checked · s18A receipts" on the photo, or "Checked by Givezy" when the charity doesn't issue s18A receipts. */
export function CheckedBadge({ issues18a, style }: { issues18a: boolean; style?: object }) {
  return (
    <View style={[styles.badge, style]}>
      <CheckIcon size={14} color={colors.sage} />
      <Text style={styles.badgeText}>{issues18a ? "Checked · s18A receipts" : "Checked by Givezy"}</Text>
    </View>
  );
}

/**
 * A charity as a photo story card, in the For charities page's soft look (30/10/2026): a pale lilac card
 * holding its cover photo (inset, with the checked badge), the cause and area as a small blue label, the
 * name, its one-line description, and (when it is raising for a campaign) an orange progress bar, with a
 * small Give button. `width` for the sideways row on Home; full width on Discover.
 */
export function CharityPhotoCard({ charity, live, width, onGive }: { charity: Charity; live: boolean; width?: number; onGive?: (c: Charity) => void }) {
  const campaign = charity.campaigns?.[0];
  const pct = campaign?.targetCents ? campaignPercent(campaign) : null;
  const causeName = causeList().find((c) => c.id === charity.causeId)?.label;
  const kicker = [causeName, charity.area].filter(Boolean).join(" · ");
  // The whole card is one button for screen readers, so the small Give button inside it is offered as an action on the card.
  const give = onGive
    ? () => {
        haptic.tap();
        onGive(charity);
      }
    : undefined;
  return (
    <PressableScale
      onPress={() => router.push(`/charity/${charity.slug}`)}
      // Press and hold a card to give without opening it.
      onLongPress={give ? () => { haptic.firm(); give(); } : undefined}
      delayLongPress={450}
      accessibilityRole="button"
      accessibilityLabel={`${charity.nameEn}. ${charity.cause}`}
      accessibilityActions={give ? [{ name: "give", label: `Give to ${charity.nameEn}` }] : undefined}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "give") give?.();
      }}
      style={width ? { ...styles.card, width } : styles.card}
      to={0.98}
    >
      <View style={styles.photoWrap}>
        <CharityImage charity={charity} live={live} rounded={false} bare style={styles.photo} />
        <CheckedBadge issues18a={charity.issues18a} style={styles.badgeOnPhoto} />
      </View>
      <View style={styles.body}>
        {kicker ? (
          <View style={styles.kickerRow}>
            {causeName ? <CauseObject label={causeName} size={24} /> : null}
            <Text style={[styles.kicker, styles.kickerText]} numberOfLines={1}>{kicker}</Text>
          </View>
        ) : null}
        <Text style={styles.name} numberOfLines={2}>{charity.nameEn}</Text>
        <Text variant="bodyMuted" numberOfLines={2} style={styles.line}>{charity.cause}</Text>
        {pct !== null ? (
          <View style={styles.progress}>
            <LiveBar percent={pct} trackStyle={styles.track} fillStyle={styles.fill} />
            <View style={styles.footer}>
              <Text style={styles.progressText} numberOfLines={1}>{campaign!.title} · {pct}% of goal</Text>
              {give ? <SmallGive charity={charity} onGive={give} /> : null}
            </View>
          </View>
        ) : give ? (
          <View style={[styles.footer, { marginTop: 8 }]}>
            <View />
            <SmallGive charity={charity} onGive={give} />
          </View>
        ) : null}
      </View>
    </PressableScale>
  );
}

function SmallGive({ charity, onGive }: { charity: Charity; onGive: () => void }) {
  return (
    <PressableScale
      onPress={onGive}
      accessibilityRole="button"
      accessibilityLabel={`Give to ${charity.nameEn}`}
      style={styles.give}
    >
      <Text style={styles.giveText}>Give</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // The cause object (Givezy characters, 06/12/2026) beside the cause name, when the cause has one.
  kickerRow: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 24 },
  kickerText: { flexShrink: 1 },
  card: { backgroundColor: colors.lilacSoft, borderRadius: radius.card, padding: 8, overflow: "hidden" },
  photoWrap: { borderRadius: radius.card - 6, overflow: "hidden" },
  photo: { height: 150, width: "100%", borderRadius: 0 },
  badgeOnPhoto: { position: "absolute", left: 10, top: 10 },
  badge: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: colors.surface, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  badgeText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.navy },
  body: { paddingHorizontal: 10, paddingTop: 14, paddingBottom: 10, gap: 4 },
  kicker: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
  name: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, letterSpacing: -0.3, color: colors.navy },
  line: { fontSize: 15, lineHeight: 21 },
  progress: { gap: 8, marginTop: 10 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.surface, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.orange },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  progressText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.muted },
  give: { minHeight: 44, paddingHorizontal: 20, borderRadius: radius.control, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center", borderBottomWidth: 3, borderBottomColor: colors.blueEdge },
  giveText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.onInk },
});
