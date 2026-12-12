import { useState } from "react";
import { View, type ViewStyle, type TextStyle } from "react-native";
import { Action } from "./ConnectUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

/** Secondary actions stay available without taking space from message history. */
export function ConversationTools({
  disabled,
  onSearch,
  onRecords,
  onMentions,
  onCall,
}: {
  disabled: boolean;
  onSearch: () => void;
  onRecords: () => void;
  onMentions: () => void;
  onCall: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={connectStyle.tools}>
      <Action
        title={expanded ? "Hide conversation tools" : "Conversation tools"}
        expanded={expanded}
        quiet
        onPress={() => setExpanded((v) => !v)}
      />
      {expanded && (
        <View style={connectStyle.toolActions}>
          <Action title="Search & pins" onPress={onSearch} />
          <Action title="Records" onPress={onRecords} />
          <Action title="Audio / video" disabled={disabled} onPress={onCall} />
          <Action title="Mentions in loaded history" onPress={onMentions} />
        </View>
      )}
    </View>
  );
}
// Scoped presentation: no permission, cache, send or publication behavior lives here.
export const connectStyle = {
  heading: {
    paddingVertical: space.lg,
    gap: space.xs,
    flexShrink: 1,
    minWidth: 0,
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
  chatHeader: { paddingVertical: space.sm, borderBottomWidth: 0 } as ViewStyle,
  chatIdentity: { flex: 1, flexBasis: 140, minWidth: 0 } as ViewStyle,
  tools: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    marginBottom: space.sm,
  } as ViewStyle,
  toolActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingBottom: space.sm,
    gap: space.sm,
  } as ViewStyle,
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
