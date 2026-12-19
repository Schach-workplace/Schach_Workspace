// T036: an opened meeting reminder lands here, on the reminded occurrence
// with Join. The meeting is re-read for this session; a different company or
// a signed-out session never shows it.
import { Redirect, useLocalSearchParams, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView } from "react-native";
import { Text } from "../../GluestackUI";
import { useWorkspace } from "../../Workspace";
import { MeetingOccurrenceScreen } from "../../MeetingsSection";
import { copy as copyStyle } from "../../copy";
export default function MeetingRoute() {
  const w = useWorkspace();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const p = useLocalSearchParams<{ id: string; occurrence: string; company: string; panel?: "join" | "lobby" }>();
  if (!focused) return null;
  if (w.restoring) return <Text style={copyStyle.text}>Checking session…</Text>;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== p.company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground) return <Text style={copyStyle.text}>Checking current company access…</Text>;
  return (
    <ScrollView contentContainerStyle={copyStyle.stack}>
      <MeetingOccurrenceScreen
        key={w.company + ":" + w.session.user.id + ":" + w.policyEpoch + ":" + p.id + ":" + p.occurrence + ":" + (p.panel ?? "")}
        meetingId={p.id}
        occurrenceId={p.occurrence}
        initialPanel={p.panel === "join" || p.panel === "lobby" ? p.panel : undefined}
      />
    </ScrollView>
  );
}
