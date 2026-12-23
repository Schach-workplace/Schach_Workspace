// Everything that waits for the decision of this person (features/tasks/ReviewListScreen.tsx).
import { ReviewListScreen } from "../../features/tasks/ReviewListScreen";
import { TaskGate } from "../../features/tasks/TaskGate";

export default function TaskReviewListRoute() {
  return (
    <TaskGate page="/task/review-list" title="Requests to review">
      {() => <ReviewListScreen />}
    </TaskGate>
  );
}
