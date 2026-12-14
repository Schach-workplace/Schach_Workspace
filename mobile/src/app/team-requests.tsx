import { Redirect, useLocalSearchParams } from "expo-router";
import { Text } from "../GluestackUI";
import { Page, useWorkspace } from "../Workspace";
import WorkRequestsScreen from "../WorkRequestsScreen";
import { copy as copyStyle } from "../copy";
export default function Route() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  if (w.restoring) return <Text style={copyStyle.text}>Checking session…</Text>;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company)
    return <Redirect href="/(tabs)/more" />;
  return (
    <Page safeBottom>
      <WorkRequestsScreen key={w.company + ":" + w.session.user.id} />
    </Page>
  );
}
