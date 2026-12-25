// One fixed copy of a report, or its file (features/reports/ReportCopyScreen.tsx).
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ReportCopyScreen } from "../../features/reports/ReportCopyScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function ReportRoute() {
  const w = useWorkspace();
  const p = useLocalSearchParams<{ id: string; company: string; kind?: string }>();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (w.company !== p.company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/report/[id]" id={p.id} title="Report copy" offlineTitle="This copy needs internet">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  const kind = p.kind ?? (p.id.startsWith("rj_") ? "job" : "snapshot");
  return (
    <ReportCopyScreen
      key={[w.company, w.session.user.id, p.id].join(":")}
      id={p.id}
      kind={kind === "job" ? "job" : "snapshot"}
    />
  );
}
