import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import { Action, ui } from "./ConnectUI";
import { Box, Checkbox, Pressable, Text, TextInput } from "./GluestackUI";
import { SectionHeading, StatusNotice, Surface, mobileUI } from "./MobileUI";
import DeadlinePicker from "./DeadlinePicker";
import { NativeTemplates } from "./ExecutionControls";
import { businessKey } from "./businessAttempts";
import { confirmAction } from "./confirmAction";
import { colors, metrics, space } from "./mobileTheme";
import { canAdmin, ownsScope } from "./taskCollaboration";
import { taskStatus, taskPriorityLabel } from "./taskPresentation";
import { taskOwnerDefaults, type TaskCreateDraft, type taskCreateDeadline } from "./taskCreateModel";
import { companyDate, shiftDate } from "./workDates";
import type { WorkData } from "./Workspace";

type Option = { id: string; label: string };

function DropdownOptions({
  label,
  options,
  initial,
  searchable,
  multiple,
  disabled,
  onSelect,
}: {
  label: string;
  options: Option[];
  initial: string[];
  searchable: boolean;
  multiple: boolean;
  disabled: boolean;
  onSelect: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(initial);
  const pageSize = 8;
  const matches = options.filter(({ label: optionLabel }) =>
    optionLabel.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const start = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1)) * pageSize;
  return (
    <Box testID={`task-dropdown-${label.toLowerCase().replaceAll(" ", "-")}`} style={styles.dropdown}>
      {searchable && (
        <TextInput
          accessibilityLabel={`Search ${label.toLowerCase()}`}
          placeholder="Search"
          placeholderTextColor={colors.secondary}
          value={search}
          editable={!disabled}
          onChangeText={(value) => {
            setSearch(value);
            setPage(0);
          }}
          style={ui.input}
        />
      )}
      {!matches.length && <Text style={mobileUI.secondary}>No matching options.</Text>}
      {matches.slice(start, start + pageSize).map((option) => {
        const checked = selected.includes(option.id);
        return (
          <Pressable
            key={option.id}
            accessibilityRole={multiple ? "checkbox" : "button"}
            accessibilityLabel={option.label}
            accessibilityState={multiple ? { checked } : { selected: checked }}
            disabled={disabled || (!!multiple && !checked && selected.length >= 100)}
            onPress={() => {
              if (!multiple) onSelect([option.id]);
              else
                setSelected((ids) =>
                  ids.includes(option.id) ? ids.filter((id) => id !== option.id) : [...ids, option.id],
                );
            }}
            style={({ pressed }) => [
              styles.option,
              checked && styles.selectedOption,
              pressed && mobileUI.pressed,
            ]}
          >
            <Text style={styles.choiceText}>{option.label}</Text>
            {checked && (
              <Text accessible={false} style={styles.label}>
                ✓
              </Text>
            )}
          </Pressable>
        );
      })}
      {page > 0 && <Action title="Previous options" quiet onPress={() => setPage(page - 1)} />}
      {start + pageSize < matches.length && (
        <Action title="More options" quiet onPress={() => setPage(page + 1)} />
      )}
      {multiple && (
        <Action
          title={`Done · ${selected.length} selected`}
          disabled={disabled}
          primary
          onPress={() => onSelect(selected)}
        />
      )}
    </Box>
  );
}

const noDepartment = { id: "", label: "No department" };
const noReviewer = { id: "", label: "No reviewer" };
const noParent = { id: "", label: "No parent task" };
const repeat = [
  { id: "none", label: "Does not repeat" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];
const deadlineTypes = [
  { id: "all_day", label: "All day" },
  { id: "timed", label: "At a specific time" },
];
const statuses = ["todo", "backlog"].map((id) => ({ id, label: taskStatus(id).label }));
const priorities = ["critical", "high", "medium", "low"].map((id) => ({ id, label: taskPriorityLabel(id)! }));
const timezones = [
  ...new Set([
    "UTC",
    "Asia/Kolkata",
    "Asia/Dubai",
    "Asia/Singapore",
    "Europe/London",
    "America/New_York",
    "America/Los_Angeles",
    "Australia/Sydney",
    ...(Intl.supportedValuesOf?.("timeZone") ?? []),
  ]),
].filter((id) => id !== "Asia/Calcutta");

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <Box style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {!!hint && <Text style={mobileUI.secondary}>{hint}</Text>}
    </Box>
  );
}

function Choice({
  label,
  value,
  disabled,
  expanded,
  children,
  onPress,
}: {
  label: string;
  value: string;
  disabled: boolean;
  expanded: boolean;
  children?: ReactNode;
  onPress: () => void;
}) {
  return (
    <Field label={label}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        accessibilityState={{ disabled, expanded }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.choice,
          expanded && styles.expanded,
          pressed && mobileUI.pressed,
          disabled && styles.disabled,
        ]}
      >
        <Text style={styles.choiceText}>{value}</Text>
        <Text accessible={false} style={mobileUI.secondary}>
          ⌄
        </Text>
      </Pressable>
      {children}
    </Field>
  );
}

export default function TaskCreateFields({
  draft,
  work,
  deadline,
  disabled,
  onChange,
  openDropdown,
  onDropdownChange,
  onTemplateCreated,
  onProject,
}: {
  draft: TaskCreateDraft;
  work: WorkData;
  deadline: ReturnType<typeof taskCreateDeadline>;
  disabled: boolean;
  onChange: (change: Partial<TaskCreateDraft>) => void;
  openDropdown: string;
  onDropdownChange: (label: string) => void;
  onTemplateCreated: () => void;
  onProject: (id: string) => void;
}) {
  const [advanced, setAdvanced] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const pairStyle = width >= Math.max(360, 340 * fontScale) && fontScale <= 1.3 ? styles.pair : styles.stack;
  const columnStyle = pairStyle === styles.pair ? styles.column : undefined;
  const zone = work.company.timezone || "Asia/Kolkata";
  const timed = draft.deadlineMode === "timed";
  const commitmentZone = draft.timezone || zone;
  const people = work.people.filter((person) => person.active);
  const owners = people.filter((person) => person.id === draft.ownerId || ownsScope(work, person.id));
  const reviewers = people.filter((person) => person.role !== "viewer" && person.id !== draft.ownerId);
  const departments = (work.departments ?? []).filter(
    (dept) => canAdmin(work) || dept.id === work.me.departmentId || dept.id === draft.departmentId,
  );
  const departmentOptions = [
    ...(work.me.role === "head" && work.me.departmentId ? [] : [noDepartment]),
    ...departments.map(({ id, name }) => ({ id, label: name })),
  ];
  const taskOptions = useMemo(
    () =>
      work.tasks.map((task) => ({
        id: task.id,
        label: task.code ? `${task.code} · ${task.title}` : task.title,
      })),
    [work.tasks],
  );
  const personOptions = (options: typeof people) => options.map(({ id, name }) => ({ id, label: name }));
  const projects = [
    { id: "", label: "No project" },
    ...(work.projects ?? []).map(({ id, name }) => ({ id, label: name })),
  ];
  const today = companyDate(new Date(), zone);
  const criterion = draft.criterion.trim();
  const canAddCriterion =
    !disabled &&
    !!criterion &&
    draft.checklist.length < 100 &&
    new TextEncoder().encode(criterion).length <= 500;

  function dropdown(
    label: string,
    options: Option[],
    ids: string[],
    value: string,
    onSelect: (ids: string[]) => void,
    searchable = false,
    multiple = false,
  ) {
    const expanded = openDropdown === label;
    return (
      <Choice
        label={label}
        value={value}
        disabled={disabled}
        expanded={expanded}
        onPress={() => onDropdownChange(expanded ? "" : label)}
      >
        {expanded && (
          <DropdownOptions
            key={label}
            label={label}
            options={options}
            initial={ids}
            multiple={multiple}
            searchable={searchable}
            disabled={disabled}
            onSelect={(next) => {
              onDropdownChange("");
              onSelect(next);
            }}
          />
        )}
      </Choice>
    );
  }
  function choose(
    label: string,
    options: Option[],
    value: string,
    onSelect: (id: string) => void,
    searchable = false,
  ) {
    return dropdown(
      label,
      options,
      [value],
      options.find((option) => option.id === value)?.label || "Choose an option",
      ([id]) => onSelect(id),
      searchable,
    );
  }
  function chooseMany(label: string, options: Option[], ids: string[], onSelect: (ids: string[]) => void) {
    return dropdown(
      label,
      options,
      ids,
      ids.length ? `${ids.length} selected` : "None selected",
      onSelect,
      true,
      true,
    );
  }
  function addCriterion() {
    if (!canAddCriterion) return;
    onChange({
      criterion: "",
      checklist: [...draft.checklist, { id: businessKey(), text: criterion, done: false }],
    });
  }
  return (
    <>
      <SectionHeading title="Make the next step clear." />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Start from a template"
        disabled={disabled}
        accessibilityState={{ disabled, expanded: showTemplate }}
        onPress={() => {
          onDropdownChange("");
          setShowTemplate(!showTemplate);
        }}
        style={({ pressed }) => [styles.template, pressed && mobileUI.pressed, disabled && styles.disabled]}
      >
        <Box style={styles.field}>
          <Text style={styles.label}>Start from a template</Text>
          <Text style={mobileUI.secondary}>Prefill a reviewed task from an authorized template.</Text>
        </Box>
      </Pressable>
      {showTemplate && (
        <Surface>
          <NativeTemplates onDone={onTemplateCreated} />
        </Surface>
      )}
      <Field label="Task title · Required">
        <TextInput
          accessibilityLabel="Task title"
          placeholder="What needs to get done?"
          placeholderTextColor={colors.secondary}
          editable={!disabled}
          maxLength={240}
          value={draft.title}
          onChangeText={(title) => onChange({ title })}
          style={ui.input}
        />
      </Field>
      <Field label="Outcome & context" hint="Describe what a successful result looks like.">
        <TextInput
          accessibilityLabel="Outcome & context"
          placeholder="Give the owner the context they need…"
          placeholderTextColor={colors.secondary}
          editable={!disabled}
          multiline
          maxLength={6000}
          value={draft.description}
          onChangeText={(description) => onChange({ description })}
          style={[ui.input, styles.description]}
        />
      </Field>
      <Box style={pairStyle}>
        <Box style={columnStyle}>
          {choose(
            "Accountable owner",
            personOptions(owners),
            draft.ownerId,
            (id) => {
              const person = owners.find((entry) => entry.id === id);
              if (person) onChange(taskOwnerDefaults(person, work));
            },
            true,
          )}
        </Box>
        <Box style={columnStyle}>
          {choose("Status", statuses, draft.status, (status) => onChange({ status }))}
        </Box>
      </Box>
      <Box style={pairStyle}>
        <Box style={columnStyle}>
          {choose("Department", departmentOptions, draft.departmentId, (departmentId) =>
            onChange({ departmentId }),
          )}
        </Box>
        <Box style={columnStyle}>{choose("Project", projects, draft.projectId, onProject, true)}</Box>
      </Box>
      <Box style={pairStyle}>
        <Box style={columnStyle}>
          {choose("Priority", priorities, draft.priority, (priority) => onChange({ priority }))}
        </Box>
        <Box style={columnStyle}>
          <Field label="Start date">
            <DeadlinePicker
              label=""
              dateLabel="Start date"
              date={draft.startDate}
              time=""
              timezone={zone}
              calendarOnly
              pickerFirst
              disabled={disabled}
              onChange={({ date }) => onChange({ startDate: date })}
            />
            {!!draft.startDate && (
              <Action
                title="Clear start date"
                quiet
                disabled={disabled}
                onPress={() => onChange({ startDate: "" })}
              />
            )}
          </Field>
        </Box>
      </Box>
      <Field label="Deadline · Required">
        <DeadlinePicker
          label=""
          dateLabel="Deadline"
          date={draft.dueDate}
          time=""
          timezone={zone}
          calendarOnly
          pickerFirst
          disabled={disabled}
          onChange={({ date }) => onChange({ dueDate: date, instant: "" })}
        />
        <Box style={styles.pills}>
          {(
            [
              [0, "Today"],
              [1, "Tomorrow"],
              [7, "In a week"],
            ] as const
          ).map(([days, label]) => {
            const date = shiftDate(today, days);
            return (
              <Action
                key={days}
                title={label}
                selected={draft.dueDate === date}
                disabled={disabled}
                onPress={() => onChange({ dueDate: date, instant: "" })}
              />
            );
          })}
        </Box>
        {!!draft.dueDate && !!deadline.error && <StatusNotice tone="error">{deadline.error}</StatusNotice>}
      </Field>
      {choose("Deadline type", deadlineTypes, draft.deadlineMode, (value) =>
        onChange({ deadlineMode: value === "timed" ? "timed" : "all_day", instant: "" }),
      )}
      {timed && (
        <>
          <Box style={pairStyle}>
            <Box style={columnStyle}>
              <Field label="Commitment time">
                <DeadlinePicker
                  label=""
                  timeLabel="Commitment time"
                  date={draft.dueDate}
                  time={draft.wallTime}
                  timezone={commitmentZone}
                  timeOnly
                  requireTime
                  pickerFirst
                  disabled={disabled}
                  onChange={({ time }) => onChange({ wallTime: time, instant: "" })}
                />
              </Field>
            </Box>
            <Box style={columnStyle}>
              {choose(
                "Commitment timezone",
                [...new Set([zone, commitmentZone, ...timezones])].map((id) => ({ id, label: id })),
                commitmentZone,
                (timezone) => onChange({ timezone, instant: "" }),
                true,
              )}
            </Box>
          </Box>
          {deadline.choices.length > 0 &&
            choose(
              "Repeated time · Choose offset",
              deadline.choices.map((id) => ({
                id,
                label: new Intl.DateTimeFormat("en", {
                  timeZone: commitmentZone,
                  hour: "numeric",
                  minute: "2-digit",
                  timeZoneName: "shortOffset",
                }).format(new Date(id)),
              })),
              draft.instant,
              (instant) => onChange({ instant }),
            )}
        </>
      )}
      <Box style={styles.section}>
        <SectionHeading title="Review & delivery" />
        <Box style={pairStyle}>
          <Box style={columnStyle}>
            {choose(
              "Reviewer",
              [noReviewer, ...personOptions(reviewers)],
              draft.reviewerId,
              (reviewerId) => onChange({ reviewerId, requiresApproval: !!reviewerId }),
              true,
            )}
          </Box>
          <Box style={columnStyle}>
            <Field label="Estimated effort" hint="Hours">
              <TextInput
                accessibilityLabel="Estimated effort"
                keyboardType="decimal-pad"
                editable={!disabled}
                value={draft.estimatedHours}
                onChangeText={(estimatedHours) => onChange({ estimatedHours })}
                style={ui.input}
              />
            </Field>
          </Box>
        </Box>
        <Checkbox
          value="independent-approval"
          isDisabled={disabled}
          isChecked={draft.requiresApproval}
          accessibilityLabel="Require independent approval before completion"
          aria-label="Require independent approval before completion"
          onChange={(requiresApproval) => onChange({ requiresApproval })}
          style={styles.check}
        >
          <Text accessible={false} style={styles.label}>
            {draft.requiresApproval ? "☑" : "☐"}
          </Text>
          <Checkbox.Label style={styles.choiceText}>
            Require independent approval before completion
          </Checkbox.Label>
        </Checkbox>
        {draft.requiresApproval && (
          <Text style={mobileUI.secondary}>Assign a reviewer other than the owner to approve the work.</Text>
        )}
      </Box>
      <Box style={styles.section}>
        <SectionHeading
          title="Acceptance checklist"
          description={`${draft.checklist.filter((item) => item.done).length}/${draft.checklist.length} complete`}
        />
        {draft.checklist.map((item) => (
          <Box key={item.id} style={styles.item}>
            <Checkbox
              value={item.id}
              aria-label={item.text}
              isChecked={item.done}
              isDisabled={disabled}
              onChange={(done) =>
                onChange({
                  checklist: draft.checklist.map((entry) =>
                    entry.id === item.id ? { ...entry, done } : entry,
                  ),
                })
              }
              style={styles.check}
            >
              <Text accessible={false} style={styles.label}>
                {item.done ? "☑" : "☐"}
              </Text>
              <Checkbox.Label style={styles.choiceText}>{item.text}</Checkbox.Label>
            </Checkbox>
            <Action
              title="Remove"
              accessibilityLabel={`Remove ${item.text}`}
              quiet
              disabled={disabled}
              onPress={async () => {
                if (
                  await confirmAction({
                    title: "Remove checklist item?",
                    description: item.text,
                    confirmLabel: "Remove item",
                  })
                )
                  onChange({ checklist: draft.checklist.filter((entry) => entry.id !== item.id) });
              }}
            />
          </Box>
        ))}
        <Box style={styles.inline}>
          <TextInput
            accessibilityLabel="New checklist item"
            placeholder="Add an acceptance criterion"
            placeholderTextColor={colors.secondary}
            value={draft.criterion}
            editable={!disabled && draft.checklist.length < 100}
            maxLength={500}
            onChangeText={(criterion) => onChange({ criterion })}
            onSubmitEditing={addCriterion}
            returnKeyType="done"
            style={[ui.input, styles.criterion]}
          />
          <Action title="Add" disabled={!canAddCriterion} onPress={addCriterion} />
        </Box>
        {!!criterion && !canAddCriterion && !disabled && (
          <Text style={mobileUI.secondary}>Shorten the criterion or remove a checklist item.</Text>
        )}
      </Box>
      <Surface>
        <Action
          title="Dependencies, collaborators & recurring work"
          expanded={advanced}
          onPress={() => {
            onDropdownChange("");
            setAdvanced(!advanced);
          }}
        />
        {advanced && (
          <>
            {chooseMany("Depends on", taskOptions, draft.dependencies, (dependencies) =>
              onChange({ dependencies }),
            )}
            <Text style={mobileUI.secondary}>Dependencies must be complete before acceptance.</Text>
            {choose(
              "Parent task",
              [noParent, ...taskOptions],
              draft.parentId,
              (parentId) => onChange({ parentId }),
              true,
            )}
            {chooseMany("Collaborators", personOptions(people), draft.collaborators, (collaborators) =>
              onChange({ collaborators }),
            )}
            {choose("Repeat", repeat, draft.recurrence, (recurrence) => onChange({ recurrence }))}
            <Field label="Tags" hint="Separate tags with commas.">
              <TextInput
                accessibilityLabel="Tags"
                placeholder="launch, operations"
                placeholderTextColor={colors.secondary}
                editable={!disabled}
                maxLength={1830}
                value={draft.tags}
                onChangeText={(tags) => onChange({ tags })}
                style={ui.input}
              />
            </Field>
          </>
        )}
      </Surface>
    </>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.xs },
  label: { ...mobileUI.secondary, color: colors.text, fontWeight: "600" },
  template: {
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    padding: space.md,
  },
  choice: {
    flexDirection: "row",
    gap: space.sm,
    alignItems: "center",
    minHeight: metrics.touch,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    borderRadius: metrics.radius,
    padding: space.md,
  },
  expanded: { borderColor: colors.accent },
  dropdown: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    backgroundColor: colors.surface,
    gap: space.xs,
    padding: space.xs,
  },
  option: {
    minHeight: metrics.touch,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: metrics.radius,
    gap: space.xs,
    padding: space.sm,
  },
  selectedOption: { backgroundColor: colors.accentSoft },
  choiceText: { ...mobileUI.secondary, color: colors.text, flex: 1 },
  disabled: { opacity: 0.65 },
  pair: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  stack: { gap: space.lg },
  column: { flexGrow: 1, flexBasis: 0, minWidth: 0 },
  description: { minHeight: 110, textAlignVertical: "top" },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  section: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.lg, gap: space.md },
  check: { flexDirection: "row", alignItems: "center", minHeight: metrics.touch, gap: space.sm, flex: 1 },
  inline: { flexDirection: "row", alignItems: "center", gap: space.sm },
  criterion: { flex: 1, minWidth: 0 },
  item: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
