import KeyboardFrame from "./KeyboardFrame";
import { FeedbackLayer } from "./FeedbackBanner";
import { CallOutlet } from "./calls/stage/callOutlet";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { useState, type ReactNode, type ComponentPropsWithRef } from "react";
import { Modal, ScrollView, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { Avatar, Box, Button, Dialog, Text } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
// Dismiss and inline message controls stay text-style; every other action
// renders as a visible button (iOS shows bare text otherwise).
const QUIET_TITLES = new Set([
  "Close",
  "Details",
  "Reply",
  "Thread",
  "More",
]);
export function isQuietAction(title: string) {
  return QUIET_TITLES.has(title);
}
export function Action({
  buttonRef,
  title,
  onPress,
  disabled = false,
  primary = false,
  selected = false,
  busy = false,
  expanded,
  accessibilityLabel,
  testID,
  quiet,
  centered = false,
  style,
}: {
  buttonRef?: ComponentPropsWithRef<typeof Button>["ref"];
  title: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  selected?: boolean;
  busy?: boolean;
  expanded?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  quiet?: boolean;
  centered?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [focused, setFocused] = useState(false);
  const plain = quiet ?? (!primary && !selected && isQuietAction(title));
  const unavailable = disabled || busy;
  return (
    <Button
      ref={buttonRef}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: unavailable, selected, busy, expanded }}
      isDisabled={unavailable}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        ui.action,
        !plain && !primary && !selected && ui.secondary,
        primary && ui.primary,
        selected && ui.selected,
        centered && ui.centeredAction,
        style,
        pressed && (primary && !selected ? ui.primaryPressed : ui.pressed),
        unavailable && ui.disabled,
        focused && !unavailable && (primary ? ui.primaryFocus : ui.actionFocus),
      ]}
    >
      <Button.Text
        style={[
          ui.actionText,
          !plain && !primary && !selected && ui.secondaryText,
          plain && ui.quietText,
          primary && ui.primaryText,
          selected && ui.quietText,
          unavailable && ui.disabledText,
        ]}
      >
        {title}
      </Button.Text>
    </Button>
  );
}
export function PersonAvatar({ name }: { name: string }) {
  return (
    <Avatar style={ui.avatar}>
      <Avatar.FallbackText style={ui.avatarText}>{name}</Avatar.FallbackText>
    </Avatar>
  );
}
export function Sheet({
  title,
  onClose,
  onBack = onClose,
  children,
  keyboard = true,
  scroll = true,
  busy = false,
  swipeToDismiss = false,
  footer,
  visible = true,
  onDismiss,
  compact = false,
}: {
  title: string;
  onClose: () => void;
  onBack?: () => void;
  children: ReactNode;
  keyboard?: boolean;
  scroll?: boolean;
  busy?: boolean;
  swipeToDismiss?: boolean;
  footer?: ReactNode;
  visible?: boolean;
  onDismiss?: () => void;
  compact?: boolean;
}) {
  const contents = (
    <>
      <Box layout="row" style={[ui.header, ui.sheetHeader]}>
        <Text style={[ui.title, ui.sheetTitle]} accessibilityRole="header">{title}</Text>
        <Action title="Close" disabled={busy} onPress={onClose} />
      </Box>
      {scroll ? (
        <ScrollView
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={ui.sheetBody}
        >
          {children}
        </ScrollView>
      ) : (
        <Box style={[ui.sheetBody, { flex: 1 }]}>{children}</Box>
      )}
      {footer && <Box style={ui.sheetFooter}>{footer}</Box>}
    </>
  );
  if (compact) {
    return (
      <Dialog
        isOpen={visible}
        onClose={busy ? undefined : onClose}
        isKeyboardDismissable={!busy}
        closeOnOverlayClick={!busy}
        useRNModal
        animationPreset="slide"
        style={ui.sheetBackdrop}
      >
        <Dialog.Backdrop style={StyleSheet.absoluteFill} accessible={false} />
        <Dialog.Content accessibilityLabel={title} style={ui.compactSheet}>
          <SafeAreaView edges={["bottom", "left", "right"]}>
            {contents}
            <FeedbackLayer sheet />
          </SafeAreaView>
        </Dialog.Content>
        <CallOutlet sheet />
      </Dialog>
    );
  }
  return (
    <Modal
      visible={visible}
      animationType="none"
      presentationStyle="pageSheet"
      allowSwipeDismissal={swipeToDismiss && !busy}
      onDismiss={onDismiss}
      onRequestClose={() => {
        if (!busy) onBack();
      }}
    >
      <SafeAreaView style={ui.sheet} accessibilityViewIsModal>
        <Box style={ui.sheetContent}>
          <KeyboardFrame enabled={keyboard}>{contents}</KeyboardFrame>
          <FeedbackLayer sheet />
        </Box>
        <CallOutlet sheet />
      </SafeAreaView>
    </Modal>
  );
}
export const ui = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.surface },
  sheetBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.38)" },
  compactSheet: {
    maxHeight: "84%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: metrics.radius,
    borderTopRightRadius: metrics.radius,
  },
  sheetContent: { flex: 1 },
  sheetBody: {
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxForm,
    padding: metrics.gutter,
    paddingBottom: space.xxl,
    gap: space.lg,
  },
  sheetHeader: {
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxForm,
    flexWrap: "nowrap",
    paddingHorizontal: metrics.gutter,
    paddingTop: space.lg,
  },
  sheetTitle: { flex: 1, minWidth: 0 },
  sheetFooter: {
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxForm,
    paddingHorizontal: metrics.gutter,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 12,
    flexWrap: "wrap",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontSize: typeScale.title,
    fontWeight: "700",
    color: colors.text,
    flexShrink: 1,
  },
  subtitle: {
    fontSize: typeScale.support,
    color: colors.secondary,
    lineHeight: leading.support,
  },
  action: {
    minHeight: metrics.touch,
    minWidth: metrics.touch,
    flexShrink: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: "transparent",
  },
  actionText: {
    fontSize: typeScale.support,
    fontWeight: "600",
    flexShrink: 1,
    textAlign: "center",
    color: colors.secondary,
  },
  centeredAction: { alignItems: "center" },
  primary: { backgroundColor: colors.accent },
  primaryPressed: { backgroundColor: colors.accentPressed },
  primaryText: { color: colors.onAccent },
  primaryFocus: { borderColor: colors.text },
  actionFocus: { borderColor: colors.focus },
  pressed: { backgroundColor: colors.accentSoft },
  disabled: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
  },
  disabledText: { color: colors.disabled },
  selected: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  secondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.controlBorder,
  },
  secondaryText: { color: colors.text },
  quietText: { color: colors.accent },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accentSoft,
  },
  avatarText: {
    fontSize: typeScale.meta,
    fontWeight: "700",
    color: colors.accent,
  },
  conversation: {
    paddingVertical: 16,
    paddingHorizontal: 12,
    flexDirection: "row",
    gap: 13,
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  name: { fontSize: typeScale.body, fontWeight: "600", color: colors.text },
  empty: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 30,
    gap: 13,
  },
  input: {
    minHeight: metrics.input,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    backgroundColor: colors.surface,
    borderRadius: metrics.radius,
    padding: 12,
    fontSize: typeScale.body,
    color: colors.text,
    marginVertical: 8,
  },
  composer: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  history: { flex: 1 },
  historyBody: { paddingVertical: 14, gap: 16 },
  message: { flexDirection: "row", gap: 10 },
  bubble: {
    borderRadius: 12,
    borderTopLeftRadius: 0,
    backgroundColor: colors.surfaceMuted,
    padding: 13,
    marginTop: 6,
  },
  ownBubble: { backgroundColor: colors.accentSoft },
  body: {
    fontSize: typeScale.body,
    lineHeight: leading.body,
    color: colors.text,
  },
  metadata: { fontSize: typeScale.meta, color: colors.secondary },
  error: {
    color: colors.error,
    backgroundColor: colors.errorSurface,
    borderRadius: metrics.radius,
    padding: 12,
    fontSize: 13,
  },
  badge: {
    backgroundColor: colors.attention,
    borderRadius: 12,
    paddingHorizontal: 7,
    paddingVertical: 3,
    color: colors.onAccent,
    fontSize: 13,
  },
  section: { gap: 10, paddingVertical: 12 },
  quote: {
    padding: 12,
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  day: {
    textAlign: "center",
    fontSize: 13,
    color: colors.secondary,
    paddingVertical: 8,
  },
});
