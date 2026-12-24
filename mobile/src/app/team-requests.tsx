// Team requests (features/requests/RequestsScreen.tsx). Two parts wait for their drawing, so the old ones are still used
// here: the form for a new request (RequestForm) and the timeline after Accept (RequestTimeline).
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { BackHandler, Platform } from "react-native";
import { RequestsScreen } from "../features/requests/RequestsScreen";
import { splitSentence } from "../features/shell/messages";
import { icons } from "../ui/icons";
import { Loading } from "../ui/Loading";
import { TextButton } from "../ui/TextButton";
import { Page, useWorkspace } from "../Workspace";
import WorkRequestsScreen, { ScheduleSheet } from "../WorkRequestsScreen";

export default function TeamRequestsRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ company?: string }>();
  const scope = `${w.company}:${w.session?.user.id}`;
  // Whose form is open, and who was there: after a switch of the company the list opens
  const [form, setForm] = useState({ scope: "", open: false });
  const was = form.scope === scope;
  const close = useCallback(() => setForm((last) => ({ ...last, open: false })), []);
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company && p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  if (was && form.open) return <OldRequests key={scope} onClose={close} />;
  return (
    <RequestsScreen
      start={was ? "from" : undefined}
      onAsk={() => setForm({ scope, open: true })}
      timeline={({ request, people, onClose, onDone }) => (
        <ScheduleSheet
          item={request}
          pipeline={people}
          onClose={onClose}
          onDone={(words) => onDone(splitSentence(words).title)}
        />
      )}
    />
  );
}

/** The old page, with the button "Request work" and its form. */
function OldRequests({ onClose }: { onClose: () => void }) {
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        onClose();
        return true;
      });
      return () => listener.remove();
    }, [onClose]),
  );
  return (
    <Page safeBottom>
      <TextButton label="Back to Team requests" icon={icons.back} onPress={onClose} testID="requests-old-back" />
      <WorkRequestsScreen />
    </Page>
  );
}
