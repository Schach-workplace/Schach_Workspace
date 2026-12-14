import { useRef, useState, type ReactNode } from "react";
import { Platform, View, type ViewStyle, type TextStyle } from "react-native";
import { Action, Sheet } from "./ConnectUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import type { Conversation } from "./Workspace";

export function conversationType(conversation: Conversation) {
  if (conversation.archived) return "Archived";
  if (conversation.kind === "dm") return "Direct message";
  if (conversation.public) return "Company channel";
  return conversation.kind === "channel" ? "Private channel" : "Private group";
}

/** Keep secondary actions out of the conversation header until requested. */
export function ConversationTools({
  trailing,
  disabled,
  onSearch,
  onRecords,
  onMentions,
  onCall,
}: {
  trailing?: ReactNode;
  disabled: boolean;
  onSearch: () => void;
  onRecords: () => void;
  onMentions: () => void;
  onCall: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const destination = useRef<(() => void) | null>(null);
  function prepareDestination(open: () => void) {
    if (Platform.OS === "ios") {
      destination.current = open;
      setDismissing(true);
    } else {
      setExpanded(false);
      open();
    }
  }
  return (
    <View style={connectStyle.chatUtilities}>
      {trailing}
      <Action
        title="Tools"
        accessibilityLabel="Conversation tools"
        expanded={expanded}
        quiet
        onPress={() => setExpanded(true)}
      />
      {expanded && (
        <Sheet
          title="Conversation tools"
          visible={!dismissing}
          onClose={() => setExpanded(false)}
          onDismiss={() => {
            const open = destination.current;
            destination.current = null;
            setDismissing(false);
            setExpanded(false);
            open?.();
          }}
        >
          {[
            { title: "Search & pins", open: onSearch },
            { title: "Mentions in loaded history", open: onMentions },
            { title: "Conversation records", open: onRecords },
            { title: "Audio / video", open: onCall, disabled },
          ].map(({ title, open, disabled }) => (
            <Action
              key={title}
              title={title}
              disabled={disabled}
              onPress={() => prepareDestination(open)}
            />
          ))}
        </Sheet>
      )}
    </View>
  );
}
// Scoped presentation: no permission, cache, send or publication behavior lives here.
export const connectStyle = {
  directoryHeader: { gap: space.lg, paddingTop: space.sm } as ViewStyle,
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
    alignItems: "center",
    paddingBottom: space.sm,
  } as ViewStyle,
  search: {
    backgroundColor: colors.surface,
    marginVertical: space.xs,
  } as ViewStyle,
  field: { gap: space.xs } as ViewStyle,
  conversation: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    marginBottom: space.sm,
    paddingVertical: space.md,
    minHeight: metrics.touch,
  } as ViewStyle,
  unread: {
    backgroundColor: colors.accentSoft,
  } as ViewStyle,
  pressed: { backgroundColor: colors.surfaceMuted } as ViewStyle,
  conversationText: { flex: 1, minWidth: 0, gap: space.xs } as ViewStyle,
  navigation: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: space.sm,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  } as ViewStyle,
  chatHeader: {
    paddingVertical: space.sm,
    gap: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  } as ViewStyle,
  chatIdentityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  } as ViewStyle,
  chatIdentity: { flex: 1, minWidth: 0, gap: space.xs } as ViewStyle,
  chatUtilities: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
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
  messageRow: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: space.sm,
  } as ViewStyle,
  bubble: {
    borderRadius: metrics.radius,
    padding: space.md,
    minHeight: metrics.touch,
    justifyContent: "center",
    marginTop: 0,
  } as ViewStyle,
  receivedBubble: { borderTopLeftRadius: space.xs } as ViewStyle,
  sentBubble: { borderTopRightRadius: space.xs } as ViewStyle,
  bubbleBody: { flexShrink: 1, minWidth: 0 } as TextStyle,
  composerGroup: { gap: space.sm } as ViewStyle,
  composerInput: { marginVertical: 0, maxHeight: 120, textAlignVertical: "top" } as TextStyle,
  readOnlyComposer: { paddingVertical: space.md } as ViewStyle,
  sheetSection: { gap: space.sm } as ViewStyle,
};
