// M6-T05.4 (G-KPI-C15): the tasks behind one number of the report.
import { FlatList, StyleSheet, Text, View } from "react-native";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { dueWords } from "../tasks/taskGroups";
import { TaskRow } from "../tasks/TaskRow";
import { countWords } from "./reportPage";
import { REPORT_GROUPS, problemText, type ReportState } from "./useReport";

export type ReportTasksSheetProps = {
  list: ReportState["list"];
  ownerName: (id: string) => string | undefined; // absent: a person that this one may not see
  onOpenTask: (id: string) => void;
};

export function ReportTasksSheet({ list, ownerName, onOpenTask }: ReportTasksSheetProps) {
  const { group, report, tasks, problem, close } = list;
  // The sheet goes away first: it would lie over the page of the task
  const openTask = (id: string) => {
    close();
    onOpenTask(id);
  };
  const { title, count } = REPORT_GROUPS[group ?? "open"];
  return (
    <Sheet
      open={!!group}
      title={report ? `${title}, ${countWords(count(report.summary))}` : title}
      onClose={close}
      scroll={false}
    >
      {list.loading ? (
        <Loading label="Loading the tasks" />
      ) : problem ? (
        <View style={styles.around}>
          <Notice
            kind="red"
            text={problemText(problem)}
            action={{ label: problem.next, onPress: list.reload }}
          />
        </View>
      ) : (
        <FlatList
          testID="report-tasks"
          data={tasks}
          keyExtractor={({ id }) => id}
          initialNumToRender={12}
          renderItem={({ item, index }) => {
            // Late or not as it was when the report was made, so that the rows agree with the number
            const due = report
              ? dueWords(item, report.timezone, new Date(report.generatedAt))
              : { text: "", late: false };
            return (
              <TaskRow
                id={item.id}
                title={item.title}
                status={item.status}
                due={due.text}
                late={due.late}
                owner={ownerName(item.ownerId)}
                first={index === 0}
                onOpen={openTask}
              />
            );
          }}
          ListEmptyComponent={
            <View style={styles.around}>
              <Text style={styles.empty}>No tasks here.</Text>
            </View>
          }
        />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  around: { paddingHorizontal: space.lg, paddingVertical: space.md },
  empty: { ...text.body, color: color.sub },
});
