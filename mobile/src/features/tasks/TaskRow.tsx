import { memo } from "react";
import { StyleSheet, Text } from "react-native";
import { taskStatus } from "../../taskPresentation";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Meta } from "../../ui/Meta";
import { StatusBox, statusLook, type StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { color, text, tone } from "../../ui/theme";

const LOOK: Record<string, StatusName> = {
  backlog: "backlog",
  todo: "todo",
  in_progress: "inProgress",
  blocked: "blocked",
  in_review: "review",
  done: "done",
  cancelled: "cancelled",
};

export type TaskRowProps = {
  id: string;
  title: string;
  status: string; // the word of the server: "in_review"
  due: string; // "3 days late", "Sat 26 Dec"
  late?: boolean;
  owner?: string; // absent: a person that this one may not see
  assignedBy?: string;
  first?: boolean;
  onOpen: (id: string) => void;
};

// One task in a list: shape and word of its status, date and owner. All props are plain words and
// numbers, so a row is drawn again only when something in it changes.
export const TaskRow = memo(function TaskRow({
  id,
  title,
  status,
  due,
  late = false,
  owner,
  assignedBy,
  first,
  onOpen,
}: TaskRowProps) {
  const look = LOOK[status] ?? "backlog";
  // A list says "In review", not "Waiting for review" (G-TASK-D03). The same way for a status of a newer server
  const own = look === "review" || !LOOK[status];
  const word = own ? taskStatus(status).label : statusLook[look].label;
  return (
    <ListRow
      testID="task-row"
      title={title}
      lead={<StatusBox of={look} />}
      second={
        <>
          {own ? (
            <Text style={[styles.word, { color: tone[statusLook[look].tone][0] }]}>{word}</Text>
          ) : (
            <StatusWord of={look} />
          )}
          <Meta icon={late ? icons.late : icons.date} late={late}>
            {due}
          </Meta>
          {owner ? <Meta icon={icons.person}>{owner}</Meta> : null}
          {assignedBy ? <Text style={styles.assignment}>{assignedBy}</Text> : null}
        </>
      }
      spokenLabel={[title, word, due, owner, assignedBy].filter(Boolean).join(", ")}
      first={first}
      onPress={() => onOpen(id)}
    />
  );
});

const styles = StyleSheet.create({
  word: { ...text.metaStrong, flexShrink: 1 },
  assignment: { ...text.meta, color: color.sub, flexBasis: "100%" },
});
