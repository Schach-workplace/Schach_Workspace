import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";
import { TaskListScreen } from "../../features/tasks/TaskListScreen";

export default function WorkRoute() {
  const { company, create, project, view } = useLocalSearchParams<{
    company?: string;
    create?: string;
    project?: string;
    view?: string;
  }>();
  const w = useWorkspace();
  const [lateRun, setLateRun] = useState(0);
  const role = w.foreground ? w.work?.me.role : undefined;

  // Home, a project, Ask AI and old links ask for a new task with "create". The form has its own page now.
  // The request goes away first, so that Back does not open the form again.
  useFocusEffect(
    useCallback(() => {
      if (create !== "1" || !role) return;
      router.setParams({ create: "", project: "" });
      if (company === w.company && role !== "viewer")
        router.push({ pathname: "/task/new", params: { company, ...(project ? { project } : {}) } });
    }, [create, company, project, role, w.company]),
  );
  // "See all" of Late work on Home. This tab stays open, so each press starts the list again with "Late only".
  useFocusEffect(
    useCallback(() => {
      if (view !== "late" || !w.company) return;
      router.setParams({ view: "" });
      if (company === w.company) setLateRun((run) => run + 1);
    }, [view, company, w.company]),
  );
  return <TaskListScreen key={lateRun} late={lateRun > 0} />;
}
