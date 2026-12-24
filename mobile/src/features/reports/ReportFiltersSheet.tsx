// M6-T05.4 (G-KPI-C14): time, person, department and project of the report. Nothing changes before Show.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { FilterChip } from "../../ui/FilterChip";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { PersonPicker } from "../../ui/PersonPicker";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { NamedField } from "./NamedField";
import { REPORT_TIMES, periodOf, startFilters, type ReportFilters, type ReportTime } from "./useReport";

type Named = { id: string; name: string };

export type ReportFiltersSheetProps = {
  open: boolean;
  onClose: () => void;
  filters: ReportFilters;
  onShow: (filters: ReportFilters) => void;
  today: string;
  zone: string;
  people: readonly (Named & { departmentId?: string })[];
  departments: readonly Named[];
  projects: readonly Named[];
};

const WRONG_ORDER = "The last day is before the first day.";

const timeOf = (filters: ReportFilters, today: string): ReportTime | "own" =>
  REPORT_TIMES.find(({ value }) => {
    const { from, to } = periodOf(value, today);
    return from === filters.from && to === filters.to;
  })?.value ?? "own";

export function ReportFiltersSheet({
  open,
  onClose,
  filters,
  onShow,
  today,
  zone,
  people,
  departments,
  projects,
}: ReportFiltersSheetProps) {
  const say = useMessage();
  const [draft, setDraft] = useState(filters);
  const [time, setTime] = useState(() => timeOf(filters, today));
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setDraft(filters);
      setTime(timeOf(filters, today));
    }
  }
  const set = (change: Partial<ReportFilters>) => setDraft({ ...draft, ...change });
  const wrong = draft.from > draft.to;
  const departmentNames = new Map(departments.map(({ id, name }) => [id, name]));

  function show(next: ReportFilters) {
    onShow(next);
    onClose();
  }

  return (
    <Sheet
      open={open}
      title="Time and filters"
      onClose={onClose}
      actions={
        <>
          <Button
            label="Clear"
            icon={icons.close}
            spokenLabel="Clear all filters"
            testID="report-filters-clear"
            onPress={() => show(startFilters(today))}
          />
          <Button
            label="Show"
            kind="primary"
            icon={icons.check}
            spokenLabel="Show the report"
            testID="report-filters-show"
            onPress={() => {
              if (wrong) say({ kind: "missing", title: "Check the dates", detail: WRONG_ORDER });
              else show(draft);
            }}
          />
        </>
      }
    >
      <View style={styles.body}>
        <View style={styles.time}>
          {/* The group says its own name */}
          <View aria-hidden>
            <Text style={styles.label}>Time</Text>
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel="Time" style={styles.chips}>
            {REPORT_TIMES.map(({ value, label }) => (
              <FilterChip
                key={value}
                choice="one"
                label={label}
                on={time === value}
                onPress={() => {
                  setTime(value);
                  set(periodOf(value, today));
                }}
              />
            ))}
            <FilterChip choice="one" label="Pick dates" on={time === "own"} onPress={() => setTime("own")} />
          </View>
        </View>
        {time === "own" ? (
          <>
            <DateChoice
              label="First day"
              sheetTitle="Pick the first day"
              days="back"
              timeZone={zone}
              value={draft.from}
              onChange={(from) => set({ from })}
            />
            <DateChoice
              label="Last day"
              sheetTitle="Pick the last day"
              days="back"
              timeZone={zone}
              value={draft.to}
              onChange={(to) => set({ to })}
              error={wrong ? WRONG_ORDER : undefined}
            />
          </>
        ) : null}
        <PersonPicker
          label="Person"
          people={people.map(({ id, name, departmentId }) => ({
            id,
            name,
            detail: departmentId ? departmentNames.get(departmentId) : undefined,
          }))}
          value={draft.ownerId ? [draft.ownerId] : []}
          none="Everyone"
          onChange={([ownerId = ""]) => set({ ownerId })}
        />
        <NamedField
          label="Department"
          all="All departments"
          icon={icons.people}
          rows={departments}
          value={draft.departmentId}
          onChange={(departmentId) => set({ departmentId })}
        />
        <NamedField
          label="Project"
          all="All projects"
          icon={icons.projects}
          rows={projects}
          value={draft.projectId}
          onChange={(projectId) => set({ projectId })}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    paddingBottom: space.xl,
    gap: space.fields,
  },
  time: { gap: space.sm },
  label: { ...text.label, color: color.ink },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
