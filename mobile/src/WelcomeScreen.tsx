import { Image as ExpoImage } from "expo-image";
import { createImage } from "@gluestack-ui/core/image/creator";
import { useEffect } from "react";
import { BackHandler, ScrollView, StyleSheet, useWindowDimensions } from "react-native";
import { Text, Box } from "./GluestackUI";
import Animated, { FadeIn, FadeInUp, ReduceMotion } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import logo from "../assets/schach-logo.webp";
import illustration from "../assets/schach_workspace_orange_charcoal.svg";
import { Action } from "./ConnectUI";
import { usePalette } from "./design/theme";
import { mediaColors, colors, leading, metrics, space, typeScale } from "./mobileTheme";

const Image = createImage({ Root: ExpoImage });

const illustrationEntrance = FadeInUp.duration(240)
  .withInitialValues({ opacity: 0, transform: [{ translateY: 12 }] })
  .reduceMotion(ReduceMotion.System);
const copyEntrance = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const actionEntrance = FadeIn.duration(160).reduceMotion(ReduceMotion.System);

function WorkspaceIllustration() {
  const { height } = useWindowDimensions();

  return (
    <Image
      source={illustration}
      style={[styles.illustration, { maxWidth: Math.min(520, height * 0.62) }]}
      contentFit="contain"
      accessible
      alt="Engineering, construction and manufacturing teams around a digital work report"
      testID="workspace-welcome-illustration"
    />
  );
}

export default function WelcomeScreen({ onContinue, saving }: { onContinue: () => void; saving: boolean }) {
  const palette = usePalette();
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!saving) BackHandler.exitApp();
      return true;
    });
    return () => back.remove();
  }, [saving]);

  return (
    <SafeAreaView style={[StyleSheet.absoluteFill, { backgroundColor: palette.canvas }]} accessibilityViewIsModal>
      <ScrollView contentContainerStyle={styles.body}>
        <Box style={styles.content}>
          <Box style={styles.brand}>
            <Box style={styles.logoPlate}>
              <Image
                source={logo}
                style={styles.logo}
                contentFit="contain"
                accessible
                alt="Schach Engineers"
              />
            </Box>
            <Text style={styles.name}>Schach Workspace</Text>
          </Box>

          <Animated.View entering={illustrationEntrance} style={styles.artwork}>
            <WorkspaceIllustration />
          </Animated.View>

          <Animated.View entering={copyEntrance} style={styles.copy}>
            <Text accessibilityRole="header" style={styles.headline}>
              Your workday starts here
            </Text>
            <Text style={styles.support}>
              See what’s due, update a task or send a message to your team.
            </Text>
          </Animated.View>

          <Animated.View entering={actionEntrance} style={styles.action}>
            <Action
              title="Get Started"
              primary
              centered
              busy={saving}
              style={styles.button}
              testID="workspace-get-started"
              onPress={onContinue}
            />
          </Animated.View>
        </Box>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, justifyContent: "center", padding: metrics.gutter },
  content: {
    width: "100%",
    maxWidth: metrics.maxForm,
    alignSelf: "center",
    alignItems: "center",
    gap: space.lg,
  },
  brand: { alignItems: "center", gap: space.sm },
  logoPlate: {
    backgroundColor: mediaColors.stage,
    borderRadius: metrics.radius,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  logo: { width: 112, height: 42 },
  name: {
    color: colors.text,
    fontSize: typeScale.support,
    lineHeight: leading.support,
    fontWeight: "600",
    textAlign: "center",
  },
  artwork: { width: "100%", alignItems: "center" },
  illustration: { width: "100%", aspectRatio: 1200 / 820 },
  copy: { width: "100%", maxWidth: 400, gap: space.sm },
  headline: {
    color: colors.text,
    fontSize: typeScale.heading,
    lineHeight: leading.heading,
    fontWeight: "700",
    textAlign: "center",
  },
  support: {
    color: colors.secondary,
    fontSize: typeScale.body,
    lineHeight: leading.body,
    textAlign: "center",
  },
  action: { width: "100%", maxWidth: 360, paddingTop: space.sm },
  button: { minHeight: metrics.input },
});
