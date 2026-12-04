import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { initials } from "@shared/charity/initials";
import { SHORT_LINES, isLongMessage, sentWhen, stopOnCard, type CharityMessage } from "@/lib/charity-messages";
import type { NewsStop } from "@/lib/pay-api";
import { colors, fonts, radius } from "@/theme/tokens";
import { ReportLink } from "./report-link";
import { Text } from "./text";

/**
 * One message from a charity the donor gave to (24/11/2026): who sent it and when, a "New" mark until it is read, the
 * subject and the charity's own words. A long message is shortened until "Read all" is pressed, which also marks it
 * read. "Their page" opens the charity, when it is listed.
 *
 * Under it (store-rules check, 04/12/2026, Apple guideline 1.2), like news and charity pages: "Report this" (an email to
 * a person at Givezy) and "Stop news and messages from this charity" (the email stop link's choice, with Undo on the
 * screen). What it says and offers follows the stop in place (stopOnCard): the donor's own stop says so with "Turn back
 * on"; the charity's own block says only that the charity has stopped sending; a checkout tick alone says nothing.
 */
export function MessageCard({
  message,
  today,
  onRead,
  stop = null,
  saving = false,
  onStop,
}: {
  message: CharityMessage;
  today: Date;
  onRead: (id: string) => void;
  stop?: NewsStop | null;
  saving?: boolean;
  onStop?: (stop: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const stopping = stopOnCard(stop);
  // Whether the words run past the shortened view, so a short message has no "Read all".
  const long = isLongMessage(message.body);
  const toggle = () => {
    if (!open && !message.read) onRead(message.id);
    setOpen((o) => !o);
  };
  return (
    <View style={[styles.card, !message.read && styles.unread]}>
      <View style={styles.by}>
        <View style={styles.mark}>
          <Text style={styles.markText}>{initials(message.charityName)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={2}>{message.charityName}</Text>
          <Text style={styles.meta}>{sentWhen(message, today)} · Thank-you from the charity</Text>
        </View>
        {!message.read ? (
          <View style={styles.newPill} accessibilityLabel="New message">
            <Text style={styles.newText}>New</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.subject}>{message.subject}</Text>
      <Text
        style={styles.body}
        numberOfLines={open ? undefined : SHORT_LINES}
      >
        {message.body}
      </Text>
      <View style={styles.actions}>
        {long || open ? (
          <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8} style={styles.action}>
            <Text style={styles.actionText}>{open ? "Show less" : "Read all"}</Text>
          </Pressable>
        ) : !message.read ? (
          <Pressable onPress={() => onRead(message.id)} accessibilityRole="button" hitSlop={8} style={styles.action}>
            <Text style={styles.actionText}>Mark as read</Text>
          </Pressable>
        ) : (
          <View />
        )}
        {message.slug ? (
          <Pressable onPress={() => router.push(`/charity/${message.slug}`)} accessibilityRole="link" accessibilityLabel={`${message.charityName}'s page`} hitSlop={8} style={styles.action}>
            <Text style={styles.actionText}>Their page</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.more}>
        {stopping.line ? <Text style={styles.stoppedText}>{stopping.line}</Text> : null}
        <View style={styles.moreRow}>
          <ReportLink charityName={message.charityName} slug={message.slug} messageId={message.id} />
          {onStop && message.charityId && stopping.action ? (
            saving ? (
              <Text style={styles.savingText} accessibilityLiveRegion="polite">Saving…</Text>
            ) : (
              <Pressable
                onPress={() => onStop(stopping.action === "stop")}
                accessibilityRole="button"
                accessibilityLabel={stopping.action === "restart" ? `Turn news and messages from ${message.charityName} back on` : `Stop news and messages from ${message.charityName}`}
                hitSlop={8}
                style={styles.stopLink}
              >
                <Text style={styles.moreText}>{stopping.action === "restart" ? "Turn back on" : "Stop news and messages from this charity"}</Text>
              </Pressable>
            )
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.card, borderWidth: 1.5, borderColor: colors.hairline, backgroundColor: colors.surface, paddingTop: 16, paddingHorizontal: 16, paddingBottom: 6 },
  unread: { backgroundColor: colors.lilacSoft, borderColor: colors.lightPurple },
  by: { flexDirection: "row", alignItems: "center", gap: 12 },
  mark: { width: 40, height: 40, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: colors.peach },
  markText: { fontFamily: fonts.displayBold, fontSize: 14, color: colors.blue },
  name: { fontFamily: fonts.bodyBold, fontSize: 16, lineHeight: 21, color: colors.ink },
  meta: { fontFamily: fonts.bodyMedium, fontSize: 14, lineHeight: 19, color: colors.muted },
  newPill: { borderRadius: 999, backgroundColor: colors.blue, paddingHorizontal: 10, paddingVertical: 3, alignSelf: "flex-start" },
  newText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.onInk },
  subject: { fontFamily: fonts.display, fontSize: 19, lineHeight: 24, color: colors.ink, marginTop: 12 },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.ink, marginTop: 6 },
  actions: { flexDirection: "row", justifyContent: "space-between" },
  action: { minHeight: 44, justifyContent: "center" },
  actionText: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.blue },
  more: { borderTopWidth: 1, borderTopColor: colors.hairline, marginTop: 4, paddingTop: 4 },
  moreRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 18 },
  stopLink: { minHeight: 44, justifyContent: "center", flexShrink: 1 },
  moreText: { fontFamily: fonts.bodySemibold, fontSize: 14, color: colors.muted, textDecorationLine: "underline" },
  savingText: { fontFamily: fonts.bodySemibold, fontSize: 14, color: colors.muted, minHeight: 44, textAlignVertical: "center", paddingTop: 12 },
  stoppedText: { fontFamily: fonts.bodyMedium, fontSize: 14, lineHeight: 19, color: colors.muted, paddingTop: 8 },
});
