import { initializeReportTemps } from "../reportClient";
import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { WorkspaceProvider, useWorkspace } from "../Workspace";
import { FeedbackProvider } from "../FeedbackBanner";
import { ActiveCall } from "../CallRuntime";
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
  const scope = session ? JSON.stringify([session.user.id, company, policyEpoch]) : null;
  return (
    <FeedbackProvider scope={scope} enabled={foreground}>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="ai-chat" options={{ presentation: "modal" }} />
      </Stack>
      <ActiveCall />
    </FeedbackProvider>
  );
}
