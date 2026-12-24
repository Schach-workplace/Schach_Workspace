import { router } from "expo-router";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Sheet } from "../../ui/Sheet";
import { notSentMessage } from "../shell/keepForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkTask } from "../shell/workspaceTypes";
import { useShareTasks } from "./useTaskFile";

export type TaskToolsSheetProps = {
  open: boolean;
  onClose: () => void;
  tasks: WorkTask[]; // exactly the tasks that stand in the list now
  canCreate: boolean; // a viewer may share, but not import or change templates
};

const counted = (tasks: readonly unknown[]) => (tasks.length === 1 ? "1 task" : `${tasks.length} tasks`);

// M4-T10.2: the More icon of the task list. Import and templates have their own pages.
export function TaskToolsSheet({ open, onClose, tasks, canCreate }: TaskToolsSheetProps) {
  const { company } = useWorkspace();
  const { busy, share } = useShareTasks();
  const say = useMessage();

  function go(pathname: "/task/import" | "/task/templates") {
    onClose();
    router.push({ pathname, params: { company } });
  }

  async function shareList() {
    if (!tasks.length) {
      say({ kind: "missing", title: "No tasks to share", detail: "The list is empty. Change the filters first." });
      return;
    }
    const result = await share(tasks);
    if (result.shared) {
      onClose();
      // The phone does not tell whether the file was really sent
      say({ kind: "done", title: "File is ready", detail: `It has ${counted(tasks)}.` });
    } else if (result.error)
      say(notSentMessage(result.error, { title: "List not shared", tryAgain: () => void shareList() }));
  }

  return (
    <Sheet open={open} title="More for tasks" onClose={onClose} busy={busy}>
      <MenuRow
        icon={icons.share}
        label="Share this list as a file"
        detail={busy ? "Getting the file ready…" : `A table with ${counted(tasks)}, as the list shows them now`}
        testID="task-list-share"
        onPress={() => void shareList()}
      />
      {canCreate ? (
        <>
          <MenuRow
            icon={icons.sheetFile}
            label="Add tasks from a file"
            detail="Up to 200 tasks from a table"
            testID="task-list-import"
            onPress={() => go("/task/import")}
          />
          <MenuRow
            icon={icons.template}
            label="Task templates"
            detail="Use, make or change a template"
            testID="task-list-templates"
            onPress={() => go("/task/templates")}
          />
        </>
      ) : null}
    </Sheet>
  );
}
