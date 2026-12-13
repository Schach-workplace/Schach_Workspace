import { useState, type ReactNode } from "react";
import { ScrollView, View, type ViewStyle, type TextStyle } from "react-native";
import { Action } from "./ConnectUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

/** Keep secondary actions out of the conversation header until requested. */
export function ConversationTools({
  leading,
  trailing,
  disabled,
  onSearch,
  onRecords,
  onMentions,
  onCall,
}: {
  leading?: ReactNode;
  trailing?: ReactNode;
  disabled: boolean;
  onSearch: () => void;
  onRecords: () => void;
  onMentions: () => void;
  onCall: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View>
      <View style={connectStyle.chatActions}>
        {leading}
        <View style={connectStyle.chatUtilities}>
          {trailing}
          <Action
            title="Tools"
            accessibilityLabel="Conversation tools"
            expanded={expanded}
            selected={expanded}
            quiet
            style={connectStyle.chatUtility}
            onPress={() => setExpanded((v) => !v)}
          />
        </View>
      </View>
      {expanded && (
        <ScrollView
          horizontal
          style={connectStyle.toolActions}
          contentContainerStyle={connectStyle.toolActionRow}
          keyboardShouldPersistTaps="handled"
        >
          <Action title="Search & pins" onPress={onSearch} />
          <Action title="Records" onPress={onRecords} />
          <Action title="Audio / video" disabled={disabled} onPress={onCall} />
          <Action title="Mentions in loaded history" onPress={onMentions} />
        </ScrollView>
      )}
    </View>
  );
}
// Scoped presentation: no permission, cache, send or publication behavior lives here.
export const connectStyle = {
  listHeading: {
    paddingTop: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  } as ViewStyle,
  title: {
    fontSize: typeScale.heading,
    lineHeight: leading.heading,
    fontWeight: "700",
    color: colors.text,
  } as TextStyle,
  support: {
    fontSize: typeScale.meta,
    lineHeight: leading.meta,
    color: colors.secondary,
  } as TextStyle,
  sectionTitle: {
    fontSize: typeScale.support,
    lineHeight: leading.support,
    fontWeight: "600",
    color: colors.text,
  } as TextStyle,
  summary: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: space.md,
  } as ViewStyle,
  search: {
    backgroundColor: colors.surface,
    marginVertical: 0,
  } as ViewStyle,
  filters: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingVertical: space.xs,
  } as ViewStyle,
  conversation: {
    borderBottomColor: colors.border,
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    gap: space.md,
    minHeight: metrics.touch,
  } as ViewStyle,
  unread: {
    backgroundColor: colors.accentSoft,
  } as ViewStyle,
  conversationText: { flex: 1, minWidth: 0, gap: space.xs } as ViewStyle,
  navigation: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: space.sm,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  } as ViewStyle,
  chatHeader: { paddingBottom: space.sm, gap: space.xs } as ViewStyle,
  chatActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  } as ViewStyle,
  chatIdentity: { minWidth: 0, gap: space.xs } as ViewStyle,
  chatUtilities: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  } as ViewStyle,
  chatUtility: { paddingHorizontal: space.xs } as ViewStyle,
  toolActions: { flexGrow: 0 } as ViewStyle,
  toolActionRow: { paddingVertical: space.xs, gap: space.sm } as ViewStyle,
  history: {
    paddingHorizontal: space.xs,
    paddingBottom: space.lg,
  } as ViewStyle,
  message: {
    alignSelf: "flex-start",
    maxWidth: "90%",
    paddingVertical: space.xs,
    gap: space.sm,
  } as ViewStyle,
  ownMessage: { alignSelf: "flex-end" } as ViewStyle,
  messageContent: { flexShrink: 1, minWidth: 0, gap: space.xs } as ViewStyle,
  ownRow: { justifyContent: "flex-end" } as ViewStyle,
  bubble: {
    borderRadius: metrics.radius,
    padding: space.md,
    minHeight: metrics.touch,
    justifyContent: "center",
  } as ViewStyle,
  composer: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: space.sm,
    backgroundColor: colors.surface,
  } as ViewStyle,
};
