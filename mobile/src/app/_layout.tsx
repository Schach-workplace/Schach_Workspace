import { initializeReportTemps } from "../reportClient";
import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { WorkspaceProvider } from "../Workspace";
import { ActiveCall } from "../CallRuntime";
export default function Layout() {
  useEffect(() => {
    void initializeReportTemps().catch(() => {});
  }, []);
  return (
    <WorkspaceProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="ai-chat" options={{ presentation: "modal" }} />
      </Stack>
      <ActiveCall />
    </WorkspaceProvider>
  );
}
