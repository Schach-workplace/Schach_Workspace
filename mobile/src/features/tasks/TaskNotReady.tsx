// What a page of one task shows while there is no task: it loads, it did not load, or the access is gone.
import { router } from "expo-router";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { ScreenState } from "../../ui/ScreenState";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { accessLost, answerLost, CHECK_CONNECTION, sentenceOf } from "./taskErrors";
import type { TaskDetail } from "./useTaskDetail";

export type TaskNotReadyProps = {
  page: "/task/[id]" | "/task/edit" | "/task/activity";
  id: string;
  title: string;
  detail: Pick<TaskDetail, "loading" | "failure" | "load">;
};

export function TaskNotReady({ page, id, title, detail: { loading, failure, load } }: TaskNotReadyProps) {
  const { company } = useWorkspace();
  return (
    <PageFrame page={page} id={id} title={title}>
      {loading ? (
        <Loading label="Loading the task" />
      ) : accessLost(failure) ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot open this task"
          detail="It was removed, or you have no access to it."
          action={{
            label: "Back to Tasks",
            onPress: () => router.dismissTo({ pathname: "/(tabs)/work", params: { company } }),
          }}
        />
      ) : (
        <ScreenState
          icon={icons.failed}
          title="The task did not load"
          detail={answerLost(failure) ? CHECK_CONNECTION : sentenceOf(failure)}
          action={{ label: "Try again", onPress: () => void load() }}
        />
      )}
    </PageFrame>
  );
}
