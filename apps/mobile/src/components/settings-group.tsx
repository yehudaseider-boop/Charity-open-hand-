import { Pressable, StyleSheet, View } from "react-native";
import { colors, fonts, radius, touch } from "@/theme/tokens";
import { ChevronIcon } from "./icons";
import { Text } from "./text";

export type Cell = { label: string; sub?: string; value?: string; strong?: boolean; onPress?: () => void; destructive?: boolean };

/** Component 4: a titled group of setting cells. */
export function SettingsGroup({ title, cells }: { title?: string; cells: Cell[] }) {
  return (
    <View style={{ gap: 8 }}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      <View style={styles.group}>
        {cells.map((c, i) => (
          <Pressable
            key={c.label}
            onPress={c.onPress}
            accessibilityRole="button"
            accessibilityLabel={[c.label, c.value, c.sub].filter(Boolean).join(". ")}
            style={({ pressed }) => [styles.cell, i > 0 && styles.divider, pressed && { backgroundColor: colors.lilacSoft }]}
          >
            {c.sub ? (
              <View style={{ flex: 1, gap: 2, paddingVertical: 14 }}>
                <Text style={[styles.label, styles.labelStrong]}>{c.label}</Text>
                <Text variant="label">{c.sub}</Text>
              </View>
            ) : (
              <Text style={[styles.label, c.destructive && { color: colors.danger }]}>{c.label}</Text>
            )}
            <View style={styles.right}>
              {c.value ? <Text variant="bodyMuted" style={[{ fontSize: 16 }, c.strong && styles.valueStrong]}>{c.value}</Text> : null}
              {c.destructive ? null : <ChevronIcon color={colors.blue} />}
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontFamily: fonts.display, fontSize: 18, lineHeight: 24, color: colors.navy, paddingHorizontal: 4 },
  group: { borderRadius: radius.card, borderWidth: 1.5, borderColor: colors.lightPurple, backgroundColor: colors.surface, overflow: "hidden" },
  cell: { minHeight: touch + 8, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  divider: { borderTopWidth: 1, borderTopColor: colors.hairline },
  label: { fontFamily: fonts.bodyMedium, fontSize: 17, flex: 1 },
  labelStrong: { fontFamily: fonts.bodyBold, flex: 0, lineHeight: 22, color: colors.ink },
  valueStrong: { fontFamily: fonts.bodyBold, color: colors.blue },
  right: { flexDirection: "row", alignItems: "center", gap: 6 },
});
