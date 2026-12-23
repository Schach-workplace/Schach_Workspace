// M4-T11.2: one deadline under a day of the calendar. The clipboard tells it from a meeting.
import type { AgendaTask } from "../../deadlineAgenda";
import { taskStatus } from "../../taskPresentation";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Meta } from "../../ui/Meta";
import { statusLook, type StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";

const STATUS: Readonly<Record<string, StatusName | undefined>> = {
  backlog: "backlog",
  todo: "todo",
  in_progress: "inProgress",
  blocked: "blocked",
  in_review: "review",
  done: "done",
  cancelled: "cancelled",
};

export type DeadlineRowProps = {
  task: Pick<AgendaTask, "id" | "title" | "status">;
  time: string; // "16:30" in company time, "" for the whole day
  owner: string;
  onPress: () => void;
  first?: boolean;
};

export function DeadlineRow({ task, time, owner, onPress, first }: DeadlineRowProps) {
  const status = STATUS[task.status];
  const statusWord = status ? statusLook[status].label : taskStatus(task.status).label;
  const when = time ? `Due ${time}` : "All day";
  return (
    <ListRow
      testID={`deadline-${task.id}`}
      first={first}
      lead={<IconBox icon={icons.tasks} />}
      title={task.title}
      second={
        <>
          {status ? <StatusWord of={status} withIcon /> : <Meta icon={icons.noStatus}>{statusWord}</Meta>}
          <Meta icon={icons.time}>{when}</Meta>
          <Meta icon={icons.person}>{owner}</Meta>
        </>
      }
      spokenLabel={[task.title, statusWord, when, owner].join(", ")}
      onPress={onPress}
    />
  );
}
