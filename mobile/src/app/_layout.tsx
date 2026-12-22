import "../../global.css";
import { initializeReportTemps } from "../reportClient";
import { getItemAsync, setItemAsync } from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { Box, GluestackUIProvider } from "../GluestackUI";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { WorkspaceProvider, useWorkspace } from "../Workspace";
import { FeedbackProvider } from "../FeedbackBanner";
import { ActiveCall } from "../CallRuntime";
import IncomingCall from "../IncomingCall";
import NativeCallHost from "../callsNative/NativeCallHost";
import IosCallKitHost from "../callsNative/IosCallKitHost";
import WelcomeScreen, { StartupIllustration } from "../WelcomeScreen";
import { colors } from "../mobileTheme";
import LoginFrame, { LoginHeading } from "../LoginFrame";
import ChangePassword from "../ChangePassword";
import { Action } from "../ConnectUI";
import { confirmAction } from "../confirmAction";
import { signOutConfirmation } from "../../../shared/auth/confirmation";

export const unstable_settings = { anchor: "index" };
const welcomeKey = "schach.welcome.completed";
const startupIllustrationMs = 4500;
const startupImageWaitMs = 2500;

async function readWelcomeCompletion() {
  return Platform.OS === "web"
    ? globalThis.localStorage.getItem(welcomeKey)
    : getItemAsync(welcomeKey);
}

async function saveWelcomeCompletion() {
  if (Platform.OS === "web") globalThis.localStorage.setItem(welcomeKey, "1");
  else await setItemAsync(welcomeKey, "1");
}

export default function Layout() {
  useEffect(() => {
    void initializeReportTemps().catch(() => {});
  }, []);
  return (
    <GluestackUIProvider>
      <WorkspaceProvider>
        <WorkspaceRoutes />
      </WorkspaceProvider>
    </GluestackUIProvider>
  );
}

function WorkspaceRoutes() {
  const { session, restoring, foreground, company, policyEpoch, reloadSession, signOut, setError } = useWorkspace();
  const locked = !!session?.passwordChangeRequired;
  const [welcome, setWelcome] = useState<"checking" | "show" | "saving" | "complete">("checking");
  const [startupFinished, setStartupFinished] = useState(false);
  const [startupImageDisplayed, setStartupImageDisplayed] = useState(false);
  const onStartupImageDisplay = useCallback(() => setStartupImageDisplayed(true), []);
  const continueToWorkspace = useCallback(() => {
    setStartupFinished(true);
    setWelcome("saving");
    // Save before revealing Workspace. Unavailable device storage must not block entry.
    void saveWelcomeCompletion().catch(() => {}).finally(() => setWelcome("complete"));
  }, []);
  const hasSession = !!session;
  const showWelcome = welcome === "show" || welcome === "saving";
  const showStartupIllustration = welcome === "complete" && !startupFinished && !restoring && hasSession;
  const hideWorkspace = welcome !== "complete" || showStartupIllustration || (!startupFinished && restoring);
  const scope = session ? JSON.stringify([session.user.id, company, policyEpoch]) : null;

  useEffect(() => {
    let mounted = true;
    void readWelcomeCompletion().then(
      (value) => { if (mounted) setWelcome(value === "1" ? "complete" : "show"); },
      () => { if (mounted) setWelcome("complete"); },
    );
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (welcome !== "complete" || restoring || startupFinished) return;
    // Wait for the image to render, with a fallback if the display event never arrives.
    const delay = startupImageDisplayed ? startupIllustrationMs : startupImageWaitMs;
    const timer = setTimeout(() => setStartupFinished(true), hasSession ? delay : 0);
    return () => clearTimeout(timer);
  }, [welcome, restoring, startupFinished, hasSession, startupImageDisplayed]);

  return (
    <FeedbackProvider scope={scope} enabled={foreground}>
      <StatusBar style="dark" />
      <Box style={{ flex: 1, backgroundColor: colors.canvas }}>
        {/* Route and restore beneath Welcome so continuing keeps the resolved destination. */}
        <Box
          style={{ flex: 1, opacity: hideWorkspace ? 0 : 1 }}
          accessibilityElementsHidden={hideWorkspace}
          importantForAccessibility={hideWorkspace ? "no-hide-descendants" : "auto"}
          pointerEvents={hideWorkspace ? "none" : "auto"}
        >
          {locked ? (
            <LoginFrame key={session?.user.id}>
              <LoginHeading title="Set your own password"
                description="Enter your temporary password and choose a new one to open Workspace." />
              <ChangePassword onRequiredChange={() => reloadSession()} />
              <Action title="Sign out" onPress={async () => {
                if (await confirmAction(signOutConfirmation))
                  await signOut().catch((e) => setError(e.message));
              }} />
            </LoginFrame>
          ) : (
            <Stack screenOptions={{ headerShown: false, gestureEnabled: true }}>
              <Stack.Screen name="ai-chat" options={{ presentation: "modal" }} />
            </Stack>
          )}
        </Box>
        {showWelcome && <WelcomeScreen onContinue={continueToWorkspace} saving={welcome === "saving"} />}
        {showStartupIllustration && <StartupIllustration onDisplay={onStartupImageDisplay} />}
      </Box>
      {!locked && <>
        <ActiveCall />
        <IncomingCall />
        <NativeCallHost />
        <IosCallKitHost />
      </>}
    </FeedbackProvider>
  );
}
