import { Redirect, useLocalSearchParams, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "../../GluestackUI";
import { Page, useWorkspace } from "../../Workspace";
import IntakeQueue from "../../Intake";
import { copy as copyStyle } from "../../copy";
export default function IntakeRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ id: string; company: string }>();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (w.restoring)
    return (
      <Text accessibilityRole="progressbar" style={copyStyle.text}>
        Checking session…
      </Text>
    );
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== p.company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground || !w.work)
    return (
      <Text accessibilityRole="progressbar" style={copyStyle.text}>
        Checking current company access…
      </Text>
    );
  return (
    <Page safeBottom>
      <IntakeQueue
        key={[w.company, w.session.user.id, w.policyEpoch, p.id].join(":")}
        initialId={p.id}
      />
    </Page>
  );
}
