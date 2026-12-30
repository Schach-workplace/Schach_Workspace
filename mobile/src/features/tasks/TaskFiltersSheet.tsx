import { useRef, useState, type ReactNode } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { taskSortOptions, type TaskSort } from "../../../../shared/taskFilters";
import { taskPriorityLabel, taskStatus } from "../../taskPresentation";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { FoldCard } from "../../ui/FoldCard";
import { icons, type AppIcon } from "../../ui/icons";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { noFilters, type ListFilters } from "./taskGroups";
import type { TaskListPerson } from "./useTaskList";

type Named = { id: string; name: string };
type Choice = { value: string; label: string };

export type TaskFiltersSheetProps = {
  open: boolean;
  onClose: () => void;
  filters: ListFilters;
  onChange: (filters: ListFilters) => void; // at once: the list behind the sheet follows each tap
  sort: TaskSort;
  onSort: (sort: TaskSort) => void;
  assignmentGrouping?: { enabled: boolean; onChange: (enabled: boolean) => void };
  me: string;
  hasTeam: boolean;
  people: readonly TaskListPerson[];
  departments: readonly Named[];
  projects: readonly Named[];
};

const STATUSES = ["backlog", "todo", "in_progress", "blocked", "in_review", "done", "cancelled"];
const PRIORITIES = ["critical", "high", "medium", "low"];
const STATUS_CHOICES: Choice[] = [
  { value: "", label: "Any status" },
  ...STATUSES.map((value) => ({ value, label: taskStatus(value).label })),
];
const PRIORITY_CHOICES: Choice[] = [
  { value: "", label: "Any priority" },
  ...PRIORITIES.map((value) => ({ value, label: taskPriorityLabel(value) ?? value })),
];
const DUE_CHOICES: Choice[] = [
  { value: "", label: "Any time" },
  { value: "overdue", label: "Late" },
  { value: "today", label: "Today" },
  { value: "soon", label: "This week" },
  { value: "none", label: "No date" },
];
const named = (all: string, rows: readonly Named[]): Choice[] => [
  { value: "", label: all },
  ...rows.map(({ id, name }) => ({ value: id, label: name })),
];

// Three switches for what most people need, and all other filters folded under them (G-TASK-C24, -C25).
export function TaskFiltersSheet({
  open,
  onClose,
  filters,
  onChange,
  sort,
  onSort,
  assignmentGrouping,
  me,
  hasTeam,
  people,
  departments,
  projects,
}: TaskFiltersSheetProps) {
  const [more, setMore] = useState(false);
  const set = (change: Partial<ListFilters>) => onChange({ ...filters, ...change });
  // The value of a switch that shows none of its choices: something else is chosen under "More filters"
  const owner = filters.team ? "team" : !filters.ownerId ? "all" : filters.ownerId === me ? "me" : "other";
  const moreCount = [
    filters.status && !["blocked", "in_progress"].includes(filters.status),
    filters.priority,
    filters.departmentId,
    filters.projectId,
    owner === "other",
    filters.due && !["overdue", "soon"].includes(filters.due),
  ].filter(Boolean).length;
  const departmentNames = new Map(departments.map(({ id, name }) => [id, name]));

  return (
    <Sheet
      open={open}
      title="Filter tasks"
      onClose={onClose}
      actions={
        <>
          <Button
            label="Clear"
            icon={icons.close}
            spokenLabel="Clear all filters"
            testID="task-filters-clear"
            onPress={() => {
              onChange(noFilters);
              onClose();
            }}
          />
          <Button
            label="Show tasks"
            kind="primary"
            icon={icons.check}
            testID="task-filters-show"
            onPress={onClose}
          />
        </>
      }
    >
      <View style={styles.body}>
        <Labelled label="Status">
          <ChoiceSwitch<string>
            label="Status"
            value={filters.status}
            onChange={(status) => set({ status })}
            options={[
              { value: "", label: "Any" },
              { value: "blocked", label: "Blocked" },
              { value: "in_progress", label: "In progress" },
            ]}
          />
        </Labelled>
        <Labelled label="Due">
          <ChoiceSwitch<string>
            label="Due"
            value={filters.due}
            onChange={(due) => set({ due })}
            options={[
              { value: "", label: "Any time" },
              { value: "overdue", label: "Late" },
              { value: "soon", label: "This week" },
            ]}
          />
        </Labelled>
        <Labelled label="Owner">
          <ChoiceSwitch<string>
            label="Owner"
            value={owner}
            onChange={(next) => set({ ownerId: next === "me" ? me : "", team: next === "team" })}
            options={[
              { value: "all", label: "Everyone" },
              { value: "me", label: "Me" },
              ...(hasTeam ? [{ value: "team", label: "My team" }] : []),
            ]}
          />
        </Labelled>
        <FoldCard
          title="More filters"
          summary={moreCount ? `${moreCount} set` : undefined}
          open={more}
          onToggle={() => setMore(!more)}
        >
          <ChoiceField
            label="Exact status"
            choices={STATUS_CHOICES}
            value={filters.status}
            onChange={(status) => set({ status })}
          />
          <ChoiceField
            label="Priority"
            icon={icons.priority}
            choices={PRIORITY_CHOICES}
            value={filters.priority}
            onChange={(priority) => set({ priority })}
          />
          <ChoiceField
            label="Department"
            icon={icons.people}
            choices={named("All departments", departments)}
            value={filters.departmentId}
            onChange={(departmentId) => set({ departmentId })}
          />
          <ChoiceField
            label="Project"
            icon={icons.projects}
            choices={named("All projects", projects)}
            value={filters.projectId}
            onChange={(projectId) => set({ projectId })}
          />
          <PersonPicker
            label="Person"
            people={people.map(({ id, name, departmentId }) => ({
              id,
              name: id === me ? `${name} (you)` : name,
              detail: departmentId ? departmentNames.get(departmentId) : undefined,
            }))}
            value={filters.ownerId ? [filters.ownerId] : []}
            none={filters.team ? undefined : "Everyone"}
            placeholder="My team"
            onChange={([ownerId = ""]) => set({ ownerId, team: false })}
          />
          <ChoiceField
            label="Deadline"
            icon={icons.date}
            choices={DUE_CHOICES}
            value={filters.due}
            onChange={(due) => set({ due })}
          />
        </FoldCard>
        {assignmentGrouping ? (
          <Labelled label="Group by">
            <ChoiceSwitch
              label="Group by"
              value={assignmentGrouping.enabled ? "assignment" : "default"}
              onChange={(value) => assignmentGrouping.onChange(value === "assignment")}
              options={[
                { value: "default", label: "Standard view" },
                { value: "assignment", label: "Assignment date" },
              ]}
            />
          </Labelled>
        ) : null}
        <ChoiceField
          label="Sort by"
          choices={taskSortOptions}
          value={sort}
          onChange={(value) => {
            const option = taskSortOptions.find((one) => one.value === value);
            if (option) onSort(option.value);
          }}
        />
      </View>
    </Sheet>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.labelled}>
      {/* The switch says its own name */}
      <View aria-hidden>
        <Text style={styles.label}>{label}</Text>
      </View>
      {children}
    </View>
  );
}

// A field that opens a sheet with one list to choose from.
function ChoiceField({
  label,
  icon,
  choices,
  value,
  onChange,
}: {
  label: string;
  icon?: AppIcon;
  choices: readonly Choice[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const field = useRef<HostInstance>(null);
  return (
    <>
      <SelectField
        ref={field}
        label={label}
        icon={icon}
        // A record that is not in the list any more, for example a closed project
        value={choices.find((one) => one.value === value)?.label ?? "Not in the list any more"}
        onPress={() => setOpen(true)}
      />
      <Sheet open={open} title={label} onClose={() => setOpen(false)} returnFocusTo={field}>
        <View accessibilityRole="radiogroup" accessibilityLabel={label}>
          {choices.map((one) => (
            <RadioRow
              key={one.value}
              label={one.label}
              selected={one.value === value}
              onPress={() => {
                onChange(one.value);
                setOpen(false);
              }}
            />
          ))}
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    paddingBottom: space.xl,
    gap: space.lg + space.xxs, // 18 in the design
  },
  labelled: { gap: space.sm },
  label: { ...text.label, color: color.ink },
});
