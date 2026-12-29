// M11-T27.3: one week of work for each person, against the own weekly hours of that person (D-HOME-04, D-WORK-03).
// The filter icon opens WorkloadFiltersSheet, a row opens the tasks of this person: WorkloadPersonSheet (D-WORK-01).
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { capacityBands, capacityIndex, capacityOptions, PEOPLE_PER_PAGE, type CapacityBand } from "../../../../shared/planning/workloadPeople";
import { SearchField } from "../../ui/SearchField";
// eslint-disable-next-line no-restricted-imports -- the row of a person: hours beside the name, one bar under both. No part of src/ui is like it
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../ui/Avatar";
import { usePressOnce } from "../../ui/Button";
import { FilterChip } from "../../ui/FilterChip";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import { MenuRow } from "../../ui/MenuRow";
import { Notice } from "../../ui/Notice";
import { ProgressBar } from "../../ui/ProgressBar";
import { ScreenState } from "../../ui/ScreenState";
import { TextButton } from "../../ui/TextButton";
import { border, color, size, space, stroke, text, tone } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { shiftDate } from "../../workDates";
import { clockWords } from "../projects/planWords";
import { periodWords } from "../reports/reportWeeks";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { instantDay } from "../tasks/taskDetailWords";
import { missingText, tooMuchText, workloadRows, type WorkloadRow } from "./tooMuchWork";
import { useWorkload } from "./useWorkload";
import { WorkloadFiltersSheet } from "./WorkloadFiltersSheet";
import { WorkloadPersonSheet } from "./WorkloadPersonSheet";

export function WorkloadScreen() {
  const { company, session } = useWorkspace();
  return <WorkloadPage key={`${company}:${session?.user.id}`} />;
}

/** The week in the top bar, and the same inside a sentence. */
function weekWords(from: string, thisWeek: string): { title: string; inText: string } {
  if (from === thisWeek) return { title: "This week", inText: "this week" };
  if (from === shiftDate(thisWeek, 7)) return { title: "Next week", inText: "next week" };
  const title = from === shiftDate(thisWeek, -7) ? "Last week" : `From ${periodWords({ from, to: from }, { short: true })}`;
  return { title, inText: "in this week" };
}

function WorkloadPage() {
  const { large } = useTextSize();
  const { company, work: directory } = useWorkspace();
  const work = useWorkload(1);
  const { zone, from, to, thisWeek, setFrom, view, denied, error, loading, reload, owner, department } = work;
  const [pulled, setPulled] = useState(false);
  if (pulled && !loading) setPulled(false);
  const [filtering, setFiltering] = useState(false);
  // Closing keeps the person, so that the words do not change while the sheet goes down
  const [chosen, setChosen] = useState({ id: "", open: false });
  const closePerson = () => setChosen((last) => ({ ...last, open: false }));
  const [now] = useState(() => new Date());

  const { title, inText } = weekWords(from, thisWeek);
  const week = view?.weeks[0];
  const [query, setQuery] = useState("");
  const [band, setBand] = useState<CapacityBand>("all");
  const reset = () => {
    setQuery("");
    setBand("all");
  };
  const index = useMemo(
    () => capacityIndex(view?.weeks ?? [], directory?.people ?? [], directory?.departments ?? []),
    [view, directory],
  );
  const rows = useMemo(() => {
    const ids = new Set(index.matches(query, band).map(p => p.id));
    return workloadRows((week?.people ?? []).filter(p => ids.has(p.id)));
  }, [index, query, band, week]);
  const tooMuch = tooMuchText(rows, inText);
  const missing = view ? missingText(view.coverage) : "";
  const person = week?.people.find(({ id }) => id === chosen.id);
  const row = rows.find(({ id }) => id === chosen.id);
  // The sheet goes away first: it would lie over the next page
  const leaveTo = (page: Parameters<typeof router.push>[0]) => {
    closePerson();
    router.push(page);
  };

  return (
    <PageFrame
      page="/workload"
      title="Workload"
      // Short, so that it fits beside three icons on a small phone
      subtitle={week ? `${title}, ${week.remainingHours} h left` : title}
      onRefresh={() => {
        setPulled(true);
        reload();
      }}
      refreshing={pulled}
      actions={[
        {
          icon: icons.previous,
          label: "Week before",
          onPress: () => setFrom(shiftDate(from, -7)),
          testID: "workload-previous",
        },
        { icon: icons.open, label: "Week after", onPress: () => setFrom(shiftDate(from, 7)), testID: "workload-next" },
        {
          icon: icons.filters,
          label: "Filter by person or department",
          onPress: () => setFiltering(true),
          testID: "workload-filter",
        },
      ]}
    >
      {from !== thisWeek ? (
        <View style={styles.week}>
          <Text testID="workload-week" style={styles.weekWords}>
            {periodWords({ from, to })}
          </Text>
          <TextButton
            label="This week"
            spokenLabel="Go back to this week"
            testID="workload-this-week"
            onPress={() => setFrom(thisWeek)}
          />
        </View>
      ) : null}
      {owner || department ? (
        <View testID="workload-filtered" style={styles.filters}>
          {owner ? (
            <FilterChip
              on
              label={owner.name}
              spokenLabel={`Only ${owner.name}. Tap to show everyone`}
              onPress={() => work.choose({ ownerId: "" })}
            />
          ) : null}
          {department ? (
            <FilterChip
              on
              label={department.name}
              spokenLabel={`Only ${department.name}. Tap to show all departments`}
              onPress={() => work.choose({ departmentId: "" })}
            />
          ) : null}
          <TextButton label="Clear" spokenLabel="Clear all filters" onPress={() => { reset(); work.clearFilters(); }} />
        </View>
      ) : null}

      {denied ? (
        <ScreenState
          icon={icons.lock}
          title="You do not have access to this page"
          detail="Ask an admin of your company if you need it."
        />
      ) : error ? (
        <ScreenState
          icon={icons.failed}
          title="We could not load the workload"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: reload }}
        />
      ) : !view ? (
        <Loading label="Loading the workload" />
      ) : (
        <>
          {index.total > 0 && (
            <View style={styles.search}>
              <SearchField label="Search workload" placeholder={large ? "Find a person" : "Name, employee ID or department"} value={query} onChange={setQuery} />
              <View style={styles.bands}>
                {capacityOptions.map(option => (
                  <FilterChip key={option} label={capacityBands[option]} choice="one" on={band === option}
                    onPress={() => setBand(option)} />
                ))}
                {!!(query || band !== "all") && (
                  <TextButton label="Clear" spokenLabel="Clear list filters" onPress={reset} />
                )}
              </View>
            </View>
          )}
          {rows.length ? (
            <>
              {tooMuch ? (
                <View style={styles.around}>
                  <Notice kind="red" icon={icons.failed} text={tooMuch} />
                </View>
              ) : null}
              <PeopleList
                key={JSON.stringify([from, owner?.id, department?.id, query, band])}
                rows={rows}
                onOpen={id => setChosen({ id, open: true })}
              />
            </>
          ) : (
            <ScreenState
              icon={icons.workload}
              title={index.total ? "No people match these filters" : `Nobody has work ${inText}`}
              detail={
                index.total ? "Clear the search or choose another workload." : owner || department
                  ? "The filters may hide people. Clear them to see everybody."
                  : "Open tasks with a date in the week show here."
              }
            />
          )}
          {missing ? (
            <View style={styles.around}>
              <Notice text={missing} />
            </View>
          ) : null}
          <View style={styles.menu}>
            <MenuRow
              icon={icons.planning}
              label="Check the plan"
              detail="Missing dates, missing hours and too much work"
              testID="workload-check-plan"
              onPress={() => router.push({ pathname: "/planning-check", params: { company } })}
            />
          </View>
          <View style={styles.notes}>
            <Text style={styles.note}>
              {"Each week shows your share of the hours planned for that week. Progress reduces the hours left."}
            </Text>
            <Text style={styles.note}>
              {`Numbers from ${instantDay(view.generatedAt, view.timezone, now)}, ${clockWords(Date.parse(view.generatedAt), view.timezone)}`}
            </Text>
          </View>
        </>
      )}
      <WorkloadFiltersSheet
        open={filtering}
        filters={{ ownerId: owner?.id ?? "", departmentId: department?.id ?? "" }}
        owners={work.owners}
        departments={work.departments}
        onShow={next => { reset(); work.choose(next); }}
        onClose={() => setFiltering(false)}
      />
      {row && person ? (
        <WorkloadPersonSheet
          key={row.id}
          open={chosen.open}
          row={row}
          week={title}
          path={work.tasksPath(person)}
          zone={zone}
          now={now}
          onReload={reload}
          onOpenTask={(id) => leaveTo({ pathname: "/task/[id]", params: { company, id } })}
          onOpenProfile={() => leaveTo({ pathname: "/people/[id]", params: { id: row.id, company } })}
          onCheckPlan={() => leaveTo({ pathname: "/planning-check", params: { company } })}
          onClose={closePerson}
        />
      ) : null}
    </PageFrame>
  );
}

function PeopleList({ rows, onOpen }: { rows: WorkloadRow[]; onOpen: (id: string) => void }) {
  const steps = useRowsInSteps(rows, PEOPLE_PER_PAGE);
  return (
    <>
      <Text style={styles.count}>{rows.length === 1 ? "1 person" : `Showing ${steps.rows.length} of ${rows.length} people`}</Text>
      {steps.rows.map((row, index) => (
        <PersonRow key={row.id} row={row} first={index === 0} onPress={() => onOpen(row.id)} />
      ))}
      <LoadMore more={steps.more} load={steps.showMore} testID="workload-more" />
    </>
  );
}

function PersonRow({ row, first, onPress }: { row: WorkloadRow; first: boolean; onPress: () => void }) {
  const { large } = useTextSize();
  const { id, name, hours, left, weekly, red, spoken } = row;
  const press = usePressOnce(onPress);
  const title = <Text style={[styles.name, !large && styles.nameBeside]}>{name}</Text>;
  const number = (
    <View style={styles.hours}>
      {red ? <icons.failed size={size.metaIcon + space.xxs} color={tone.red[0]} strokeWidth={stroke.icon} /> : null}
      <Text style={[styles.number, red && styles.red]}>{hours}</Text>
    </View>
  );
  // Not a ListRow: the hours stand on the line of the name, and the bar has the whole width under both
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      testID="workload-person"
      style={({ pressed }) => [styles.row, first && styles.first, pressed && styles.pressed]}
    >
      <Avatar person={{ id, name }} decorative />
      <View style={styles.words}>
        {large ? (
          <>
            {title}
            {number}
          </>
        ) : (
          <View style={styles.head}>
            {title}
            {number}
          </View>
        )}
        {weekly === null ? (
          <Text style={[styles.noHours, red && styles.red]}>No working hours saved</Text>
        ) : (
          // Full is the whole week of this person
          <ProgressBar decorative value={left} max={weekly} of={red ? "red" : "grey"} spokenLabel={name} />
        )}
      </View>
      <View aria-hidden>
        <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  week: {
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  weekWords: { ...text.meta, color: color.sub, flexShrink: 1 },
  filters: {
    paddingTop: space.md,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
  },
  around: { padding: space.lg },
  search: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.md },
  bands: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, alignItems: "center" },
  count: { ...text.meta, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.sm },
  row: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  first: { borderTopWidth: border.line, borderTopColor: color.line },
  pressed: { backgroundColor: color.soft },
  words: { flex: 1, minWidth: 0, gap: space.sm }, // 7 in the design
  head: { flexDirection: "row", gap: space.sm },
  name: { ...text.rowTitle, color: color.ink },
  nameBeside: { flex: 1, minWidth: 0 },
  hours: { flexDirection: "row", alignItems: "center", gap: space.snug },
  number: { ...text.rowTitle, color: color.ink, flexShrink: 1 },
  noHours: { ...text.meta, color: color.sub },
  red: { color: tone.red[0] },
  menu: { borderBottomWidth: border.line, borderBottomColor: color.line },
  notes: { paddingTop: space.md, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.xs },
  note: { ...text.meta, color: color.sub },
});
