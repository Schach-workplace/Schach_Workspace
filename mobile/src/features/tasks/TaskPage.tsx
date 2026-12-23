// M4-T09.6: the address /task/[id]. It reads the task once and shows the review page when the task waits for this
// person, else the task page.
import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { captureOwner } from "../../capture";
import { clearConversationDrafts } from "../../conversationDrafts";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { ScreenState } from "../../ui/ScreenState";
import { keptForms } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { statusForm } from "./ChangeStatusSheet";
import { accessLost, answerLost, CHECK_CONNECTION, sentenceOf } from "./taskErrors";
import { TaskDetailScreen } from "./TaskDetailScreen";
import { TaskReviewScreen } from "./TaskReviewScreen";
import { taskFileScope } from "./useTaskFiles";
import { useTaskDetail } from "./useTaskDetail";
import { reviewDraft, reviewForm, useTaskReview } from "./useTaskReview";
import { timeForm } from "./useTaskTime";

const DETAILS = "details";

export type TaskPageProps = { id: string };

export function TaskPage({ id }: TaskPageProps) {
  const w = useWorkspace();
  const detail = useTaskDetail(w, id, { keepShown: true });
  const review = useTaskReview(w, detail, { careful: true });
  // The reviewer looks at everything about the task. It stands in the address: the camera and an opened file take
  // this page away for a moment, and the photo waits on the page with all details
  const details = useLocalSearchParams<{ view?: string }>().view === DETAILS;
  const setDetails = (on: boolean) => router.setParams({ view: on ? DETAILS : "" });
  const { task, loading, failure, load } = detail;
  const lost = accessLost(failure);
  const { company, session } = w;

  useEffect(() => {
    if (!lost) return;
    // Nothing of a task stays after the access is gone, also not a text or a photo that waited to be sent
    keptForms.drop(statusForm(company, id));
    keptForms.drop(timeForm(company, id));
    keptForms.drop(reviewForm(company, id));
    clearConversationDrafts(company, session?.user.id ?? "", reviewDraft(id));
    captureOwner(taskFileScope({ company, session }, id)).clear();
  }, [lost, company, id, session]);

  if (!task)
    return (
      <PageFrame page="/task/[id]" id={id} title="Task">
        {loading ? (
          <Loading label="Loading the task" />
        ) : lost ? (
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
  if (review.canReview && !details)
    return <TaskReviewScreen task={task} detail={detail} review={review} onDetails={() => setDetails(true)} />;
  return (
    <TaskDetailScreen
      task={task}
      detail={detail}
      onReview={review.canReview ? () => setDetails(false) : undefined}
    />
  );
}
