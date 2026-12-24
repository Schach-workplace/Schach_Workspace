// M11-T22: one project. ?milestone=... opens a milestone of it. Its settings, milestones and dates are still the old sheets.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ProjectDetailScreen } from "../../features/projects/ProjectDetailScreen";
import { PageFrame } from "../../features/shell/PageFrame";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { ProjectTools } from "../../ProjectScreen";
import { Loading } from "../../ui/Loading";

export default function ProjectRoute() {
  const w = useWorkspace();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const { id = "", company, milestone } = useLocalSearchParams<{ id?: string; company?: string; milestone?: string }>();
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (!id || w.company !== company) return <Redirect href="/(tabs)/work" />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/project/[id]" id={id} title="Project" offlineTitle="This project needs internet">
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return (
    <ProjectDetailScreen
      key={[w.company, w.session.user.id, w.policyEpoch, id, milestone].join(":")}
      id={id}
      milestone={milestone || undefined}
      tools={(props) => <ProjectTools {...props} />}
    />
  );
}
