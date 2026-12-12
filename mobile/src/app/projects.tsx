import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";
import { copy as copyStyle } from "../copy";
import { Page, useWorkspace } from "../Workspace";
import { Action, ui } from "../ConnectUI";
import { NativeProjects } from "../ExecutionControls";
export default function Route() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  if (w.restoring)
    return (
      <Text accessibilityRole="progressbar" style={copyStyle.text}>
        Checking your session…
      </Text>
    );
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company)
    return <Redirect href="/(tabs)/more" />;
  return (
    <Page safeBottom>
      <View style={ui.row}>
        <Action
          title="‹ Back"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(tabs)/more");
          }}
        />
      </View>
      <NativeProjects />
    </Page>
  );
}
