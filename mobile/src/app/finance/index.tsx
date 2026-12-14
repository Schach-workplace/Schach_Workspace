import { Text } from "../../GluestackUI";
import { Redirect, useLocalSearchParams } from "expo-router";
import { copy as copyStyle } from "../../copy";
import { useWorkspace } from "../../Workspace";
import FinanceScreen from "../../FinanceScreen";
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
  return <FinanceScreen />;
}
