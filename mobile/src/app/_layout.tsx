import { initializeReportTemps } from "../reportClient";
import { useCallback, useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { WorkspaceProvider, useWorkspace } from "../Workspace";
import { FeedbackProvider } from "../FeedbackBanner";
import { ActiveCall } from "../CallRuntime";
import IncomingCall from "../IncomingCall";
import WelcomeScreen from "../WelcomeScreen";

export const unstable_settings = { anchor: "index" };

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
  const [showWelcome, setShowWelcome] = useState(true);
  const continueToWorkspace = useCallback(() => setShowWelcome(false), []);
  const scope = session ? JSON.stringify([session.user.id, company, policyEpoch]) : null;

  useEffect(() => {
    let wasBackgrounded = AppState.currentState === "background";
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") wasBackgrounded = true;
      if (state === "active" && wasBackgrounded) {
        wasBackgrounded = false;
        setShowWelcome(true);
      }
    });
    return () => subscription.remove();
  }, []);

  return (
    <FeedbackProvider scope={scope} enabled={foreground}>
      <StatusBar style="dark" />
      <View style={{ flex: 1 }}>
        {/* Route and restore beneath Welcome so continuing keeps the resolved destination. */}
        <View
          style={{ flex: 1 }}
          accessibilityElementsHidden={showWelcome}
          importantForAccessibility={showWelcome ? "no-hide-descendants" : "auto"}
          pointerEvents={showWelcome ? "none" : "auto"}
        >
          <Stack screenOptions={{ headerShown: false, gestureEnabled: true }}>
            <Stack.Screen name="ai-chat" options={{ presentation: "modal" }} />
          </Stack>
        </View>
        {showWelcome && <WelcomeScreen onContinue={continueToWorkspace} />}
      </View>
      <ActiveCall />
      <IncomingCall />
    </FeedbackProvider>
  );
}
