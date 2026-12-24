// No drawing: follows Workload
// M11-T27.4 (G-WORK-A01, D-WORK-01): why a person has this much work: the tasks of the week, then the profile.
import { StyleSheet, Text, View } from "react-native";
import type { PlanningTask } from "../../../../shared/planning/types";
import { useExecutionRead } from "../../execution";
import { Avatar } from "../../ui/Avatar";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Meta } from "../../ui/Meta";
import { Notice } from "../../ui/Notice";
import { ProgressBar } from "../../ui/ProgressBar";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { color, space, text, tone } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { deadlineText } from "../tasks/taskDetailWords";
import { hoursText } from "../tasks/timeRules";
import type { WorkloadRow } from "./tooMuchWork";

export type WorkloadPersonSheetProps = {
  open: boolean;
  row: WorkloadRow;
  week: string; // "This week"
  path: string; // of the tasks behind the numbers of this person
  zone: string;
  now: Date;
  onReload: () => void; // the numbers changed on the server: read them again too
  onOpenTask: (id: string) => void;
  onOpenProfile: () => void;
  onCheckPlan: () => void;
  onClose: () => void;
};

const isLate = ({ deadlineMode, dueAt, dueDate }: PlanningTask, zone: string, now: Date) =>
  deadlineMode === "timed" && dueAt ? Date.parse(dueAt) < now.getTime() : !!dueDate && dueDate < companyDate(now, zone);

export function WorkloadPersonSheet({
  open, row, week, path, zone, now, onReload, onOpenTask, onOpenProfile, onCheckPlan, onClose,
}: WorkloadPersonSheetProps) {
  const { data, error, ready, retry } = useExecutionRead<{ tasks: PlanningTask[] }>(path, open);
  const { id, name, left, weekly, red, tooMuch } = row;
  const tasks = data?.tasks ?? [];
  const hours = weekly === null ? `${hoursText(left)} left` : `${left} of ${hoursText(weekly)}`;

  return (
    <Sheet open={open} title={name} onClose={onClose}>
      <View testID="workload-person-sheet">
        <View style={styles.head}>
          <Avatar person={{ id, name }} decorative />
          <View style={styles.numbers}>
            <Text style={[styles.hours, red && styles.red]}>{tooMuch ? `${hours}, too much work` : hours}</Text>
            {weekly === null ? (
              <Text style={styles.quiet}>No working hours saved</Text>
            ) : (
              <ProgressBar decorative value={left} max={weekly} of={red ? "red" : "grey"} spokenLabel={name} />
            )}
          </View>
        </View>
        <ListRow
          first
          title="Open profile"
          lead={<IconBox icon={icons.person} />}
          testID="workload-open-profile"
          onPress={onOpenProfile}
        />
        <SectionTitle title={`Tasks, ${week.charAt(0).toLowerCase()}${week.slice(1)}`} />
        {error ? (
          <View style={styles.around}>
            <Notice
              kind="red"
              text="We could not load the tasks. Check your internet, then try again."
              action={{
                label: "Try again",
                spokenLabel: "Try again, tasks of the week",
                onPress: () => {
                  onReload();
                  retry();
                },
              }}
            />
          </View>
        ) : !ready ? (
          <Loading label="Loading the tasks" />
        ) : tasks.length ? (
          tasks.map((task, index) => {
            const late = isLate(task, zone, now);
            const day = deadlineText(task, zone, now);
            const due = day ? (late ? `Late since ${day}` : `Due ${day}`) : "No date";
            const rest = `${hoursText(Math.round(task.remainingHours * 10) / 10)} left`;
            return (
              <ListRow
                key={task.id}
                first={index === 0}
                title={task.title}
                testID="workload-task"
                second={
                  <>
                    <Meta icon={icons.effort}>{rest}</Meta>
                    <Meta icon={late ? icons.late : icons.date} late={late}>
                      {due}
                    </Meta>
                  </>
                }
                spokenLabel={[task.title, rest, due].join(", ")}
                onPress={() => onOpenTask(task.id)}
              />
            );
          })
        ) : (
          <View style={styles.around}>
            <Text style={styles.quiet}>No tasks that you can see.</Text>
          </View>
        )}
        <View style={styles.plan}>
          <TextButton label="Check the plan" icon={icons.planning} testID="workload-check-plan" onPress={onCheckPlan} />
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: {
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  numbers: { flex: 1, minWidth: 0, gap: space.snug },
  hours: { ...text.rowTitle, color: color.ink },
  red: { color: tone.red[0] },
  quiet: { ...text.note, color: color.sub },
  around: { paddingHorizontal: space.lg, paddingVertical: space.md },
  plan: { paddingTop: space.md, paddingHorizontal: space.lg, alignItems: "flex-start" },
});
