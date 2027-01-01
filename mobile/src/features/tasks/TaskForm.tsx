// M4-T01.3: a new task, in the order of the website: the fields that most tasks need, and the folded rest under them.
import { useMemo, useState, type Ref } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { Card } from "../../ui/Card";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { DateChoice } from "../../ui/DateChoice";
import { Field, FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { TimeField, timeLabel } from "../../ui/TimeField";
import { color, radius, size, space, stroke, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import type { WorkData } from "../shell/workspaceTypes";
import { outcomeHelp } from "./OutcomeSheet";
import { NewTaskRows, type OnPlace, type TaskErrors } from "./NewTaskRows";
import { TaskChoiceSheet } from "./TaskChoiceSheet";
import { OPEN_ROWS, type TaskGroupId } from "./taskFormGroups";
import { ErrorLine, TemplateRow } from "./TaskFormParts";
import { asChoices, onlyOwnTasks, taskOwners } from "./taskPeople";
import { canRepeat, REPEAT_NEEDS_ALL_DAY } from "./taskRepeat";
import { twiceLabel, zoneChoices, zoneName } from "./timeZones";
import type { CreateTask } from "./useCreateTask";

export type TaskFormProps = {
  form: CreateTask;
  work: WorkData;
  errors: TaskErrors;
  open: readonly TaskGroupId[];
  onToggle: (group: TaskGroupId) => void;
  onTemplate: () => void;
  onPlace: OnPlace;
  titleRef: Ref<TextInputInstance>;
};

const TITLE_MOST = 240;
const COUNT_FROM = 200; // the counter comes only near the limit

export const DEADLINE_TYPES = [
  { value: "all_day", label: "All day" },
  { value: "timed", label: "At a specific time" },
] as const;
export const PRIORITIES = [
  { value: "critical", label: "Critical" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
] as const;

export function TaskForm({ form, work, errors, open, onToggle, onTemplate, onPlace, titleRef }: TaskFormProps) {
  const { draft, zone, deadline, update } = form;
  const { large } = useTextSize();
  const [zones, setZones] = useState(false);
  const [wantsTime, setWantsTime] = useState(false); // tapped while the task repeats

  const owners = taskOwners(work, draft.ownerId, draft.ownerDepartmentFilter);
  const [owner] = asChoices(work, owners);
  const timed = draft.deadlineMode === "timed";
  const timezone = draft.timezone || zone;
  const allZones = useMemo(() => (zones ? zoneChoices(zone, timezone) : []), [zones, zone, timezone]);
  const titleLength = [...draft.title.trim()].length;

  return (
    <View style={styles.form}>
      <TemplateRow name={draft.template?.name} onPress={onTemplate} />

      {/* The order of the website: who comes from there finds every field at its place */}
      <NewTaskRows form={form} work={work} errors={errors} open={open} onToggle={onToggle} onPlace={onPlace}>
        {(rows) => (
          <>
            <View ref={(view) => onPlace("title", view)} collapsable={false}>
              <Field
                ref={titleRef}
                loose
                label="Task title"
                required
                placeholder="What needs to get done?"
                value={draft.title}
                onChangeText={(title) => update({ title })}
                editable={!form.locked}
                help={titleLength > COUNT_FROM ? `${titleLength} of ${TITLE_MOST} characters` : undefined}
                error={errors.title}
                testID="task-title"
              />
            </View>

            <View ref={(view) => onPlace("outcome", view)} collapsable={false}>
              <Field
                loose
                multiline
                label="Outcome & context"
                placeholder="Give the owner the context they need…"
                value={draft.description}
                onChangeText={(description) => update({ description })}
                editable={!form.locked}
                help={outcomeHelp(draft.description)}
                error={errors.outcome}
                testID="task-outcome"
              />
            </View>

            {rows(["checklist"])}

            <View ref={(view) => onPlace("owner", view)} collapsable={false}>
              {!work.taskAssignments && onlyOwnTasks(work, owners) && draft.ownerId === work.me.id ? (
                <FieldFrame loose label="Accountable owner" required help="You can create tasks for yourself.">
                  <View style={styles.fixed}>
                    <icons.person size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
                    <Text style={styles.fixedName}>{owner.name}</Text>
                  </View>
                </FieldFrame>
              ) : (
                <PersonPicker
                  loose
                  label="Accountable owner"
                  required
                  alwaysSearch
                  people={asChoices(work, owners)}
                  value={draft.ownerId ? [draft.ownerId] : []}
                  onChange={([id]) => form.chooseOwner(id)}
                  intro={draft.ownerDepartmentFilter
                    ? "Showing people in the selected department. Choose All departments to see everyone."
                    : undefined}
                  error={errors.owner}
                />
              )}
            </View>

            {rows(OPEN_ROWS.place)}

            <View>
              <Text style={styles.label}>Priority</Text>
              <ChoiceSwitch<string>
                equal
                label="Priority"
                options={PRIORITIES}
                value={draft.priority}
                onChange={(priority) => update({ priority })}
              />
            </View>

            {rows(OPEN_ROWS.start)}

            <View ref={(view) => onPlace("deadline", view)} collapsable={false}>
              <DateChoice
                label="Deadline"
                required
                value={draft.dueDate}
                onChange={(dueDate) => update({ dueDate, instant: "" })}
                timeZone={zone}
                min={form.today}
                valueNote={timed ? draft.wallTime && timeLabel(draft.wallTime) : "end of the day"}
                sheetTitle="Pick the deadline"
                error={errors.deadline}
              />
            </View>

            <View ref={(view) => onPlace("time", view)} collapsable={false}>
              <Text style={styles.label}>Deadline type</Text>
              <ChoiceSwitch
                equal
                label="Deadline type"
                options={DEADLINE_TYPES}
                value={draft.deadlineMode}
                onChange={(deadlineMode) => {
                  const allowed = canRepeat(deadlineMode, draft.recurrence);
                  setWantsTime(!allowed);
                  if (allowed) update({ deadlineMode, instant: "" });
                }}
              />
              {wantsTime && !timed && draft.recurrence !== "none" ? (
                <View style={styles.below}>
                  <Notice
                    text={REPEAT_NEEDS_ALL_DAY}
                    action={{
                      label: "Do not repeat",
                      onPress: () => {
                        setWantsTime(false);
                        update({ recurrence: "none", deadlineMode: "timed", instant: "" });
                      },
                    }}
                  />
                </View>
              ) : null}
              {timed ? (
                <>
                  <View style={[styles.below, styles.time, large && styles.stacked]}>
                    <View style={large ? undefined : styles.clock}>
                      <TimeField
                        label="Finish by"
                        value={draft.wallTime}
                        start="16:00"
                        onChange={(wallTime) => update({ wallTime, instant: "" })}
                      />
                    </View>
                    <View style={large ? undefined : styles.zone}>
                      <SelectField
                        label="Time zone"
                        icon={icons.internet}
                        value={zoneName(timezone)}
                        onPress={() => setZones(true)}
                      />
                    </View>
                  </View>
                  <ErrorLine error={errors.time} />
                </>
              ) : null}
              {timed && deadline.choices.length ? (
                <View ref={(view) => onPlace("instant", view)} collapsable={false} style={styles.twice}>
                  <FieldFrame label="This time happens twice. Which one?" required error={errors.instant}>
                    <Card flush>
                      <View accessibilityRole="radiogroup" accessibilityLabel="This time happens twice. Which one?">
                        {deadline.choices.map((instant, index) => (
                          <RadioRow
                            key={instant}
                            label={index === 0 ? "The first one" : "The second one"}
                            detail={twiceLabel(instant, timezone)}
                            selected={draft.instant === instant}
                            onPress={() => update({ instant })}
                          />
                        ))}
                      </View>
                    </Card>
                  </FieldFrame>
                </View>
              ) : null}
            </View>
          </>
        )}
      </NewTaskRows>

      <TaskChoiceSheet
        open={zones}
        title="Time zone"
        search="Find a city"
        choices={allZones}
        value={[timezone]}
        onChange={([id]) => update({ timezone: id === zone ? "" : id, instant: "" })}
        onClose={() => setZones(false)}
      />
    </View>
  );
}

const TIME_WIDTH = 152; // of "Finish by" in the design; the time zone takes the rest

const styles = StyleSheet.create({
  form: { gap: space.xl },
  label: { ...text.label, color: color.ink, marginBottom: space.sm },
  fixed: {
    minHeight: size.field,
    paddingHorizontal: space.wide,
    paddingVertical: space.sm,
    borderRadius: radius.field,
    backgroundColor: color.soft,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  fixedName: { ...text.value, color: color.ink, flex: 1, minWidth: 0 },
  below: { marginTop: space.sm },
  time: { flexDirection: "row", gap: space.near, alignItems: "flex-start" },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  clock: { width: TIME_WIDTH },
  zone: { flex: 1, minWidth: 0 },
  twice: { marginTop: space.lg },
});
