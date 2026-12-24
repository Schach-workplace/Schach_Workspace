import { useRef, useState, type ElementRef } from "react";
import { Modal, Platform, ScrollView, useWindowDimensions, type ImageSourcePropType, type ViewStyle, type TextStyle } from "react-native";
import { Image, Pressable, Box } from "./GluestackUI";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Action } from "./ConnectUI";
import { colors, mediaColors, leading, metrics, space, typeScale } from "./mobileTheme";
import type { Conversation } from "./Workspace";
import type { CallKind } from "./features/calls/engine/callTypes";
import phoneIcon from "../assets/tabs/phone.png";
import videoIcon from "../assets/tabs/video.png";
import moreIcon from "../assets/tabs/ellipsis.png";

export function conversationType(conversation: Conversation) {
  if (conversation.archived) return "Archived";
  if (conversation.kind === "dm") return "Direct message";
  if (conversation.public) return "Company channel";
  return conversation.kind === "channel" ? "Private channel" : "Private group";
}

export function ChatCallControls({ disabled, onCall }: { disabled: boolean; onCall: (kind: CallKind) => void }) {
  return (
    <Box style={connectStyle.chatCallControls}>
      <CallIconButton label="Audio call" icon={phoneIcon} disabled={disabled} testID="chat-audio-call" onPress={() => onCall("audio")} />
      <CallIconButton label="Video call" icon={videoIcon} disabled={disabled} testID="chat-video-call" onPress={() => onCall("video")} />
    </Box>
  );
}

export function CallIconButton({ label, icon, disabled, testID, tone, onPress }: {
  label: string;
  icon: ImageSourcePropType;
  disabled?: boolean;
  testID?: string;
  tone?: "inCall" | "off" | "danger" | "answer";
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const tintColor = tone === "inCall" ? mediaColors.label
    : tone === "danger" || tone === "answer"
    ? colors.onAccent
    : disabled ? colors.disabled : colors.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        connectStyle.chatCallButton,
        tone && connectStyle.inCallButton,
        tone === "off" && connectStyle.callButtonOff,
        tone === "danger" && connectStyle.callButtonDanger,
        tone === "answer" && connectStyle.callButtonAnswer,
        pressed && connectStyle.callButtonPressed,
        disabled && connectStyle.callButtonDisabled,
        focused && (tone ? connectStyle.inCallButtonFocused : connectStyle.callButtonFocused),
      ]}
    >
      <Image
        accessible={false}
        source={icon}
        style={{ width: 23, height: 23, tintColor }}
      />
    </Pressable>
  );
}

/** Keep secondary actions out of the conversation header until requested. */
export function ConversationTools({
  actions = [],
  disabled,
  onSearch,
  onRecords,
  onMentions,
  onCall,
}: {
  actions?: { title: string; open: () => void; disabled?: boolean; testID?: string }[];
  disabled: boolean;
  onSearch: () => void;
  onRecords: () => void;
  onMentions: () => void;
  onCall: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { height, width } = useWindowDimensions();
  const safe = useSafeAreaInsets();
  const [bottom, setBottom] = useState(safe.top + metrics.touch);
  const anchor = useRef<ElementRef<typeof Box>>(null);
  const destination = useRef<(() => void) | null>(null);
  function showMenu() {
    if (!anchor.current) {
      setExpanded(true);
      return;
    }
    anchor.current.measureInWindow((_x, y, _width, height) => {
      setBottom(y + height + space.xs);
      setExpanded(true);
    });
  }
  function prepareDestination(open: () => void) {
    setExpanded(false);
    if (Platform.OS === "ios") destination.current = open;
    else open();
  }
  const top = Math.min(bottom, height - safe.bottom - metrics.touch * 2);
  return (
    <Box ref={anchor} collapsable={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Conversation menu"
        accessibilityState={{ expanded }}
        testID="chat-conversation-menu"
        style={connectStyle.chatCallButton}
        onPress={showMenu}
      >
        <Image accessible={false} source={moreIcon} style={{ width: 22, height: 22, tintColor: colors.text }} />
      </Pressable>
      <Modal
        transparent
        statusBarTranslucent
        visible={expanded}
        animationType="none"
        onRequestClose={() => setExpanded(false)}
        onDismiss={() => {
          const open = destination.current;
          destination.current = null;
          open?.();
        }}
      >
        <Box style={connectStyle.menuOverlay} accessibilityViewIsModal>
          <Pressable accessibilityLabel="Close conversation menu" onPress={() => setExpanded(false)} style={connectStyle.menuBackdrop} />
          <Box style={[connectStyle.menu, { top, width: Math.min(256, width - space.lg * 2), maxHeight: height - safe.bottom - top - space.sm }]}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {[
                ...actions,
                { title: "Search & pins", open: onSearch },
                { title: "Mentions in loaded history", open: onMentions },
                { title: "Conversation records", open: onRecords },
                { title: "Calls in progress", open: onCall, disabled },
              ].map(({ title, open, disabled, testID }) => (
                <Action key={title} title={title} testID={testID} quiet disabled={disabled} style={connectStyle.menuItem} onPress={() => prepareDestination(open)} />
              ))}
            </ScrollView>
          </Box>
        </Box>
      </Modal>
    </Box>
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
  inCallButton: { borderRadius: metrics.touch / 2, backgroundColor: "#34433b", borderColor: "#58675e" } as ViewStyle,
  inCallButtonFocused: { borderColor: mediaColors.label, borderWidth: 2 } as ViewStyle,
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
    paddingHorizontal: metrics.gutter,
    paddingVertical: space.sm,
    gap: space.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  } as ViewStyle,
  chatIdentityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  } as ViewStyle,
  chatIdentity: { flex: 1, minWidth: 0, gap: space.xs } as ViewStyle,
  chatCallControls: { flexDirection: "row", alignItems: "center", gap: space.xs } as ViewStyle,
  chatCallButton: {
    width: metrics.touch,
    height: metrics.touch,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  } as ViewStyle,
  callButtonOff: { backgroundColor: colors.accentSoft, borderColor: colors.accent } as ViewStyle,
  callButtonDanger: { backgroundColor: colors.error, borderColor: colors.error } as ViewStyle,
  callButtonAnswer: { backgroundColor: colors.success, borderColor: "#87BC9A" } as ViewStyle,
  callButtonPressed: { opacity: 0.75 } as ViewStyle,
  callButtonDisabled: { opacity: 0.65 } as ViewStyle,
  callButtonFocused: { borderColor: colors.text, borderWidth: 2 } as ViewStyle,
  menuOverlay: { flex: 1 } as ViewStyle,
  menuBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as ViewStyle,
  menu: { position: "absolute", right: space.lg, padding: space.xs, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: metrics.radius, elevation: 8, shadowColor: colors.ink, shadowOpacity: 0.16, shadowRadius: 12 } as ViewStyle,
  menuItem: { alignItems: "flex-start" } as ViewStyle,
  mediaMenu: { minWidth: metrics.touch, minHeight: metrics.touch, alignItems: "center", justifyContent: "center" } as ViewStyle,
  history: {
    paddingHorizontal: metrics.gutter,
    paddingBottom: space.lg,
  } as ViewStyle,
  message: {
    alignSelf: "flex-start",
    maxWidth: "94%",
    paddingVertical: space.xs,
    gap: space.sm,
  } as ViewStyle,
  ownMessage: { alignSelf: "flex-end" } as ViewStyle,
  messageContent: { flexShrink: 1, minWidth: 0, gap: space.xs } as ViewStyle,
  ownRow: { justifyContent: "flex-end" } as ViewStyle,
  messageReceipt: { alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: space.xs } as ViewStyle,
  receiptIcon: { width: 20, height: 20, flexShrink: 0 } as const,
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
  composerGroup: {
    gap: space.sm,
    paddingTop: space.sm,
    paddingHorizontal: space.sm,
    paddingBottom: space.sm,
    backgroundColor: colors.surface,
  } as ViewStyle,
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: space.xs } as ViewStyle,
  composerInput: { flex: 1, minWidth: 0, marginVertical: 0, backgroundColor: colors.canvas, borderRadius: metrics.panelRadius, maxHeight: 120, textAlignVertical: "center" } as TextStyle,
  attachButton: { paddingHorizontal: space.sm } as ViewStyle,
  attachIcon: { width: 24, height: 24, tintColor: colors.accent } as const,
  attachIconDisabled: { tintColor: colors.disabled } as const,
  mentionSuggestions: {
    maxHeight: 168,
    flexGrow: 0,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
  } as ViewStyle,
  mentionOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: metrics.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  } as ViewStyle,
  readOnlyComposer: { paddingVertical: space.md, paddingHorizontal: metrics.gutter } as ViewStyle,
  sheetSection: { gap: space.sm } as ViewStyle,
};
