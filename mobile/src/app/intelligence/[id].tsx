import { useCallback, useState } from "react";
import { Redirect, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Text } from "../../GluestackUI";
import { Page, useWorkspace } from "../../Workspace";
import IntelligenceScreen, { IntelligenceHistory } from "../../IntelligenceScreen";
import { copy as copyStyle } from "../../copy";
export default function IntelligenceRoute() {
  const w = useWorkspace();
  const params = useLocalSearchParams<{ id: string; company: string }>();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (w.restoring)
    return <Text style={copyStyle.text}>Checking your session…</Text>;
  if (!w.session) return <Redirect href="/login" />;
  if (params.company !== w.company) return <Redirect href="/(tabs)/more" />;
  if (!focused) return null;
  return (
    <Page preserveMounted safeBottom>
      {params.id === "history" ? (
        <IntelligenceHistory
          key={w.company + ":" + w.session.user.id + ":" + w.policyEpoch}
          onOpen={(id) => router.push({
            pathname: "/intelligence/[id]",
            params: { company: w.company, id },
          })}
        />
      ) : (
        <IntelligenceScreen
          key={w.company + ":" + w.session.user.id + ":" + w.policyEpoch + ":" + params.id}
          initialJob={params.id === "new" ? "" : params.id}
        />
      )}
    </Page>
  );
}
