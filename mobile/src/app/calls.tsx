import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import Calls from "../CallRuntime";
import { Page, useWorkspace } from "../Workspace";
export default function CallScreen() {
  const w = useWorkspace();
  const { company, conversation } = useLocalSearchParams<{ company?: string; conversation?: string }>();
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
        initialConversation={company === w.company ? conversation : undefined}
      />
    </Page>
  );
}
