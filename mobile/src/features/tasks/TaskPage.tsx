// M4-T09.6: the address /task/[id]. It reads the task once and shows the review page when the task waits for this
// person, else the task page.
import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { captureOwner } from "../../capture";
import { clearConversationDrafts } from "../../conversationDrafts";
import { keptForms } from "../shell/keepForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { statusForm } from "./ChangeStatusSheet";
import { editForm } from "./editTaskModel";
import { accessLost } from "./taskErrors";
import { TaskDetailScreen } from "./TaskDetailScreen";
import { TaskNotReady } from "./TaskNotReady";
import { TaskReviewScreen } from "./TaskReviewScreen";
import { taskFileScope } from "./useTaskFiles";
import { commentForm } from "./useTaskComments";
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
  const { task, failure } = detail;
  const lost = accessLost(failure);
  const { company, session } = w;

  useEffect(() => {
    if (!lost) return;
    // Nothing of a task stays after the access is gone, also not a text or a photo that waited to be sent
    keptForms.drop(statusForm(company, id));
    keptForms.drop(timeForm(company, id));
    keptForms.drop(reviewForm(company, id));
    keptForms.drop(commentForm(company, id));
    keptForms.drop(editForm(company, id));
    clearConversationDrafts(company, session?.user.id ?? "", reviewDraft(id));
    captureOwner(taskFileScope({ company, session }, id)).clear();
  }, [lost, company, id, session]);

  if (!task) return <TaskNotReady page="/task/[id]" id={id} title="Task" detail={detail} />;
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
