import type { ReactNode } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { Image, Text, Box } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
import workspaceMark from "../assets/splash-icon.png";
import KeyboardFrame from "./KeyboardFrame";
import { usePalette } from "./design/theme";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

export default function LoginFrame({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.canvas }}>
      <KeyboardFrame>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={s.body}
        >
          <Box style={s.content}>
            <Box style={s.wordmark} testID="workspace-wordmark">
              <Box
                style={s.mark}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <Image
                  source={workspaceMark}
                  style={s.markImage}
                  resizeMode="contain"
                  testID="workspace-logo"
                />
              </Box>
              <Text style={s.brand}>Schach Workspace</Text>
            </Box>
            <Box style={s.card}>{children}</Box>
          </Box>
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
    <Box style={s.headingBlock}>
      <Text
        accessibilityRole="header"
        accessibilityLabel={accessibilityLabel}
        style={s.heading}
      >
        {title}
      </Text>
      {!!description && <Text style={s.intro}>{description}</Text>}
    </Box>
  );
}

const s = StyleSheet.create({
  body: { flexGrow: 1, padding: metrics.gutter, justifyContent: "center" },
  content: {
    width: "100%",
    maxWidth: metrics.maxForm,
    alignSelf: "center",
    minWidth: 0,
    gap: space.lg,
  },
  card: {
    padding: space.lg,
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
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  // Crop the transparent splash margins within the 40-point wordmark slot.
  markImage: { width: 72, height: 72 },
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
    textAlign: "left",
  },
  intro: {
    fontSize: typeScale.body,
    color: colors.secondary,
    lineHeight: leading.body,
    textAlign: "left",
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
  success: { backgroundColor: colors.successSurface },
});
