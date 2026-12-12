import type { ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import KeyboardFrame from "./KeyboardFrame";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

export default function LoginFrame({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={s.root}>
      <KeyboardFrame>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={s.body}
        >
          <View style={s.content}>
            <View style={s.wordmark} testID="workspace-wordmark">
              <View
                style={s.mark}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <Text style={s.markText} allowFontScaling={false}>
                  W
                </Text>
              </View>
              <Text style={s.brand}>Workspace</Text>
            </View>
            <View style={s.card}>{children}</View>
          </View>
        </ScrollView>
      </KeyboardFrame>
    </SafeAreaView>
  );
}
export function LoginHeading({
  title,
  description,
  accessibilityLabel,
}: {
  title: string;
  description?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View style={s.headingBlock}>
      <Text
        accessibilityRole="header"
        accessibilityLabel={accessibilityLabel}
        style={s.heading}
      >
        {title}
      </Text>
      {!!description && <Text style={s.intro}>{description}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  body: { flexGrow: 1, padding: metrics.gutter, justifyContent: "center" },
  content: {
    width: "100%",
    maxWidth: metrics.maxForm,
    alignSelf: "center",
    minWidth: 0,
    gap: space.lg,
  },
  card: {
    padding: metrics.gutter,
    gap: space.lg,
    borderRadius: metrics.panelRadius,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  wordmark: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.md,
  },
  mark: {
    width: 40,
    height: 40,
    flexShrink: 0,
    borderRadius: metrics.radius,
    backgroundColor: colors.accent,
    justifyContent: "center",
    alignItems: "center",
  },
  markText: {
    fontSize: typeScale.title,
    fontWeight: "800",
    color: colors.onAccent,
  },
  brand: {
    flexShrink: 1,
    fontSize: typeScale.title,
    fontWeight: "700",
    color: colors.text,
  },
  headingBlock: { gap: space.sm, minWidth: 0 },
  heading: {
    fontSize: typeScale.heading,
    fontWeight: "700",
    lineHeight: leading.heading,
    color: colors.text,
  },
  intro: {
    fontSize: typeScale.body,
    color: colors.secondary,
    lineHeight: leading.body,
  },
});

export const loginUI = StyleSheet.create({
  field: { gap: space.sm },
  label: { fontSize: typeScale.support, color: colors.text, fontWeight: "600" },
  input: { marginVertical: 0 },
  form: { gap: space.lg },
  actions: { gap: space.sm },
  feedback: { borderRadius: metrics.radius },
  status: {
    backgroundColor: colors.accentSoft,
    borderRadius: metrics.radius,
    padding: space.md,
    gap: space.sm,
  },
  server: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: space.md,
    gap: space.xs,
  },
  success: { backgroundColor: colors.successSurface },
});
