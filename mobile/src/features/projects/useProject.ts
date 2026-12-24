// M11-T22.1: one project with its milestones, read from the server as ProjectScreen.tsx did.
// Changing the project is useProjectSettings in useProjectForm.ts.
import { useState } from "react";
import {
  useExecutionRead,
  type ExecutionProject,
  type MilestoneView,
  type ProjectDetail,
} from "../../execution";
import { useWorkspace } from "../../Workspace";

/** The start date is optional, and an older server does not send it. */
export type DatedProject = ExecutionProject & { startDate?: string };
export type DatedDetail = Omit<ProjectDetail, "project"> & { project: DatedProject };

/** Only for the sheets of before (ProjectTools in ProjectScreen.tsx). No page opens them any more: they go together. */
export type ProjectTool =
  | { kind: "settings" | "moveDates" | "newMilestone" }
  | { kind: "milestone"; id: string };
export type ProjectToolsProps = {
  tool: ProjectTool;
  id: string; // the project
  detail: DatedDetail | undefined; // the last answer of the server
  ready: boolean; // the access to the project is sure now
  onClose: () => void;
  onDone: () => void; // something was saved
};

/**
 * The app reads again with every news. The last answer stays on the page meanwhile, for the same access only.
 * @param scope whose data it is. Empty: the access is not sure, so nothing old is shown.
 */
export function useKept<T>(scope: string, fresh: T | undefined, denied: boolean): T | undefined {
  const [kept, setKept] = useState<{ scope: string; data: T }>();
  // Denied goes first: one list can be denied while the answer of the other is still here
  if (denied) {
    if (kept) setKept(undefined);
    return undefined;
  }
  if (fresh !== undefined && (kept?.data !== fresh || kept.scope !== scope)) setKept({ scope, data: fresh });
  return fresh ?? (scope && kept?.scope === scope ? kept.data : undefined);
}

export function useProject(id: string) {
  const w = useWorkspace();
  const read = useExecutionRead<DatedDetail>(`/projects/${id}`);
  const milestones = useExecutionRead<{ milestones: MilestoneView[] }>(`/projects/${id}/milestones`, read.ready);
  const live = w.foreground ? w.work : null;
  const scope = live ? [w.company, w.session?.user.id, w.policyEpoch, live.readBasis, id].join(":") : "";
  const refused = !!read.denied;
  return {
    /** The answers of the server themselves: loading, error, denied, ready, retry. */
    read,
    milestones,
    detail: useKept(scope, read.data, refused),
    /** undefined: there is no list yet. */
    milestoneList: useKept(scope, milestones.data?.milestones, refused || !!milestones.denied),
  };
}
