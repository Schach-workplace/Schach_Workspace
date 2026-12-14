import { initializeReportTemps } from "../reportClient";
import { getItemAsync, setItemAsync } from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { WorkspaceProvider, useWorkspace } from "../Workspace";
import { FeedbackProvider } from "../FeedbackBanner";
import { ActiveCall } from "../CallRuntime";
import IncomingCall from "../IncomingCall";
import WelcomeScreen from "../WelcomeScreen";
import { colors } from "../mobileTheme";

export const unstable_settings = { anchor: "index" };
const welcomeKey = "schach.welcome.completed";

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
    <WorkspaceProvider>
      <WorkspaceRoutes />
    </WorkspaceProvider>
  );
}

function WorkspaceRoutes() {
  const { session, foreground, company, policyEpoch } = useWorkspace();
  const [welcome, setWelcome] = useState<"checking" | "show" | "saving" | "complete">("checking");
  const continueToWorkspace = useCallback(() => {
    setWelcome("saving");
    // Save before revealing Workspace. Unavailable device storage must not block entry.
    void saveWelcomeCompletion().catch(() => {}).finally(() => setWelcome("complete"));
  }, []);
  const showWelcome = welcome === "show" || welcome === "saving";
  const hideWorkspace = welcome !== "complete";
  const scope = session ? JSON.stringify([session.user.id, company, policyEpoch]) : null;

  useEffect(() => {
    let mounted = true;
    void readWelcomeCompletion().then(
      (value) => { if (mounted) setWelcome(value === "1" ? "complete" : "show"); },
      () => { if (mounted) setWelcome("complete"); },
    );
    return () => { mounted = false; };
  }, []);

  return (
    <FeedbackProvider scope={scope} enabled={foreground}>
      <StatusBar style="dark" />
      <View style={{ flex: 1, backgroundColor: colors.canvas }}>
        {/* Route and restore beneath Welcome so continuing keeps the resolved destination. */}
        <View
          style={{ flex: 1, opacity: hideWorkspace ? 0 : 1 }}
          accessibilityElementsHidden={hideWorkspace}
          importantForAccessibility={hideWorkspace ? "no-hide-descendants" : "auto"}
          pointerEvents={hideWorkspace ? "none" : "auto"}
        >
          <Stack screenOptions={{ headerShown: false, gestureEnabled: true }}>
            <Stack.Screen name="ai-chat" options={{ presentation: "modal" }} />
          </Stack>
        </View>
        {showWelcome && <WelcomeScreen onContinue={continueToWorkspace} saving={welcome === "saving"} />}
      </View>
      <ActiveCall />
      <IncomingCall />
    </FeedbackProvider>
  );
}
