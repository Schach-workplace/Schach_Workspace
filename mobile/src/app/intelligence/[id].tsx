// /intelligence/history is AI history (M3-T06). The other addresses open one request for AI help (M3-T07).
import { useCallback, useState } from "react";
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { AIHistoryScreen } from "../../features/ai/AIHistoryScreen";
import { LocalHelpReviewScreen } from "../../features/ai/localhelp/LocalHelpReviewScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { Loading } from "../../ui/Loading";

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
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (params.company !== w.company) return <Redirect href="/(tabs)/more" />;
  // The page starts new each time it opens, so a new question or a finished request shows
  if (!focused) return null;
  const access = w.company + ":" + w.session.user.id + ":" + w.policyEpoch;
  // AI help starts from a record, so an old link to "new" has no page of its own
  if (params.id === "history" || params.id === "new") return <AIHistoryScreen key={access} />;
  return <LocalHelpReviewScreen key={access + ":" + params.id} jobId={params.id} />;
}
