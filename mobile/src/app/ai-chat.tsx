import { useCallback, useState } from "react";
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Text } from "../GluestackUI";
import AiChatScreen from "../AiChatScreen";
import { backOrReplace } from "../backNavigation";
import { client } from "../client";
import { copy } from "../copy";
import { useWorkspace } from "../Workspace";
import { CallOutlet } from "../calls/stage/callOutlet";

export default function AiChatRoute() {
  const w = useWorkspace();
  const { company, project } = useLocalSearchParams<{
    company: string;
    project?: string;
  }>();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (!w.restoring && !w.session) return <Redirect href="/login" />;
  if (!w.restoring && w.company !== company)
    return <Redirect href="/(tabs)/work" />;
  if (!w.foreground || !w.work)
    return (
      <Text accessibilityRole="progressbar" style={copy.text}>
        Checking current company access…
      </Text>
    );
  return (
    <>
      <AiChatScreen
        key={JSON.stringify([
          client.generation,
          company,
          w.policyEpoch,
          w.work.readBasis,
          project,
        ])}
        initialProject={project}
        onClose={() => backOrReplace("/(tabs)/work")}
      />
      {/* T041: a modal screen on iOS covers the app's root. */}
      <CallOutlet sheet />
    </>
  );
}
