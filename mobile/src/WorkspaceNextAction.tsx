import { router } from "expo-router";
import { Action } from "./ConnectUI";
import { SectionHeading, Surface, mobileUI } from "./MobileUI";
import { Text } from "./GluestackUI";
import { useWorkspace } from "./Workspace";
import { compareTasks } from "../../shared/taskFilters";
import { workspaceHomeView } from "../../shared/workspaceNavigation";
import { workFocusReasons } from "./workFocus";

export default function WorkspaceNextAction() {
  const w = useWorkspace();
  if (!w.foreground || !w.work || !w.session) return null;
  const { work, company } = w;
  const actor = w.session.user.id;
  const zone = work.company.timezone;
  const review = work.tasks.find((task) =>
    task.status === "in_review" && task.reviewerId === actor && task.ownerId !== actor);
  const mine = work.tasks.filter((task) =>
    task.ownerId === actor && !["done", "cancelled", "in_review"].includes(task.status))
    .sort((a, b) => compareTasks("deadline", a, b));
  const focus = mine.find((task) => workFocusReasons(task, actor, zone)
    .some((reason) => ["Overdue", "Deadline passed", "Blocked", "Due today"].includes(reason)));
  const routing = workspaceHomeView(work.me.role);
  const expense = routing === "finance"
    ? work.expenses.find((entry) => entry.status === "submitted" && entry.createdBy !== actor)
    : undefined;
  const task = review ?? focus ?? (!expense ? mine[0] : undefined);
  const reason = task && workFocusReasons(task, actor, zone).filter((item) => item !== "Your open work");
  return (
    <Surface>
      <SectionHeading title={task || expense ? "Next action" : "Updates"} />
      {task ? (
        <>
          <Text style={mobileUI.recordTitle}>{task.title}</Text>
          {!!reason?.length && <Text style={mobileUI.secondary}>{reason.join(" · ")}</Text>}
          <Action title={review ? "Review this task" : "Open this task"} onPress={() =>
            router.push({ pathname: "/task/[id]", params: { company, id: task.id } })} />
        </>
      ) : expense ? (
        <>
          <Text style={mobileUI.recordTitle}>{expense.title}</Text>
          <Text style={mobileUI.secondary}>Submitted for approval</Text>
          <Action title="Open expense" onPress={() =>
            router.push({ pathname: "/expense/[id]", params: { company, id: expense.id } })} />
        </>
      ) : (
        <Action title="Open Inbox" onPress={() => router.push("/(tabs)/inbox")} />
      )}
    </Surface>
  );
}
