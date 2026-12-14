import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import Calls from "../CallRuntime";
import { Page, useWorkspace } from "../Workspace";
export default function CallScreen() {
  const w = useWorkspace();
  const { company, conversation, kind } = useLocalSearchParams<{ company?: string; conversation?: string; kind?: string }>();
  const scopedConversation = company === w.company ? conversation : undefined;
  const callKind = scopedConversation && (kind === "audio" || kind === "video") ? kind : undefined;
  const [focused, setFocused] = useState(false);
  // Refresh active calls only while this screen is shown.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!w.restoring && !w.session) return <Redirect href="/login" />;
  if (!w.restoring && !w.session?.companies.length) return <Redirect href="/(tabs)/home" />;
  return (
    <Page showsVerticalScrollIndicator={false}>
      <Calls
        key={w.company + ":" + w.session?.user.id + ":" + w.policyEpoch}
        focused={focused}
        initialConversation={scopedConversation}
        initialKind={callKind}
      />
    </Page>
  );
}
