// T036: an opened meeting reminder lands here, on the reminded occurrence
// with Join. The meeting is re-read for this session; a different company or
// a signed-out session never shows it.
import { Redirect, router, useLocalSearchParams, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "../../GluestackUI";
import { Page, useWorkspace } from "../../Workspace";
import { Action } from "../../ConnectUI";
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
  if (w.restoring) return <Page safeBottom showCompanyHeader={false}><Text style={copyStyle.text}>Checking session…</Text></Page>;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== p.company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground) return <Page safeBottom showCompanyHeader={false}><Text style={copyStyle.text}>Checking current company access…</Text></Page>;
  return (
    <Page safeBottom showCompanyHeader={false}>
      <Action title="Back" variant="tertiary" style={{ alignSelf: "flex-start" }} onPress={() => {
        if (router.canGoBack()) router.back();
        else router.replace("/calendar");
      }} />
      <MeetingOccurrenceScreen
        key={w.company + ":" + w.session.user.id + ":" + w.policyEpoch + ":" + p.id + ":" + p.occurrence + ":" + (p.panel ?? "")}
        meetingId={p.id}
        occurrenceId={p.occurrence}
        initialPanel={p.panel === "join" || p.panel === "lobby" ? p.panel : undefined}
      />
    </Page>
  );
}
