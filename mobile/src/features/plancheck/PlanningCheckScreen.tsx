// No drawing: follows Reports
// M11-T23.3 and .4: what is wrong in the plan, in simple sentences. A tap shows the tasks behind it, and from there
// their dates can be moved.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { PlanningDrill } from "../../../../shared/planning/types";
import { BarRow } from "../../ui/BarRow";
import { FactGrid } from "../../ui/FactGrid";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { border, color, space, text } from "../../ui/theme";
import { LocalHelp } from "../ai/localhelp/LocalHelp";
import { useExplainOffered } from "../goals/useGoal";
import { clockWords } from "../projects/planWords";
import { periodWords } from "../reports/reportWeeks";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { instantDay } from "../tasks/taskDetailWords";
import { PlanningFiltersSheet } from "./PlanningFiltersSheet";
import { PlanningTasksSheet, type PlanningTasksOpen } from "./PlanningTasksSheet";
import { onceEach, planningWarningText, warningKey } from "./planningWarningText";
import { usePlanningCheck } from "./usePlanningCheck";

export function PlanningCheckScreen({ project }: { project?: string }) {
  const w = useWorkspace();
  return (
    <PlanningCheckPage key={[w.company, w.session?.user.id, w.policyEpoch, project].join(":")} project={project} />
  );
}

const SHOWN = 30; // a plan can have thousands of warnings: the rest comes on demand
const hoursOf = (hours: number) => Math.round(hours * 10) / 10;

function PlanningCheckPage({ project }: { project?: string }) {
  const { company, work } = useWorkspace();
  const plan = usePlanningCheck(project);
  const canExplain = useExplainOffered();
  const { view, problem, warningsProblem, filters, zone, reload } = plan;
  const warnings = plan.warnings && onceEach(plan.warnings);
  const [now] = useState(() => new Date());
  const [filtering, setFiltering] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [open, setOpen] = useState<PlanningTasksOpen | null>(null);
  const [shown, setShown] = useState(SHOWN);
  const [pulled, setPulled] = useState(false);
  if (pulled && !plan.loading) setPulled(false);

  const nameIn = (list: readonly { id: string; name: string }[], id: string) => list.find((one) => one.id === id)?.name;
  const personName = (id: string) => nameIn(work?.people ?? [], id);
  const filterWords = [
    periodWords(filters),
    filters.ownerId && personName(filters.ownerId),
    filters.departmentId && nameIn(plan.departments, filters.departmentId),
    filters.projectId && (nameIn(plan.projects, filters.projectId) ?? "One project"),
  ]
    .filter(Boolean)
    .join(", ");
  const behind: { count: number; about: string; category: PlanningDrill["category"] }[] = view
    ? [
        { count: view.coverage.undated, about: "without a date", category: "undated" },
        { count: view.coverage.missingEstimate ?? view.coverage.recordedZeroEstimate, about: "without hours", category: view.coverage.missingEstimate === undefined ? "zero_estimate" : "missing_estimate" },
        { count: view.coverage.invalidInterval, about: "with wrong dates", category: "invalid" },
      ]
    : [];
  const most = Math.max(1, ...(view?.weeks ?? []).map((week) => Math.max(week.remainingHours, week.positiveCapacityHours)));

  return (
    <PageFrame
      page="/planning-check"
      title="Check the plan"
      actions={[
        { icon: icons.filters, label: "Time and filters", onPress: () => setFiltering(true), testID: "plan-filter" },
      ]}
      onRefresh={() => {
        setPulled(true);
        reload();
      }}
      refreshing={pulled}
    >
      <Text testID="plan-period" style={styles.period}>
        {filterWords}
      </Text>

      {problem === "refused" ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot open this plan"
          detail="Your access may have changed. Ask an admin of your company if you need it."
        />
      ) : problem === "tooBig" ? (
        <ScreenState
          icon={icons.planDates}
          title="Choose a shorter time"
          detail="These are too many tasks to check together."
          action={{ label: "Change the time", icon: icons.filters, onPress: () => setFiltering(true) }}
        />
      ) : problem ? (
        <ScreenState
          icon={icons.failed}
          title={problem === "changed" ? "The plan changed meanwhile" : "We could not load the plan"}
          detail={problem === "changed" ? "Load it again to see the newest numbers." : "Check your internet, then try again."}
          action={{ label: problem === "changed" ? "Load again" : "Try again", icon: icons.retry, onPress: reload }}
        />
      ) : !view ? (
        <Loading label="Checking the plan" />
      ) : !view.coverage.visibleTasks ? (
        <ScreenState
          icon={icons.planning}
          title="No open tasks here"
          detail="Choose another time or other filters."
          action={{ label: "Change filters", icon: icons.filters, onPress: () => setFiltering(true) }}
        />
      ) : (
        <>
          <View style={styles.facts}>
            <FactGrid
              facts={[
                { icon: icons.effort, label: "Hours left", value: `${hoursOf(view.coverage.uniqueSelectedRemainingHours)} h` },
                { icon: icons.date, label: "Without a date", value: String(view.coverage.undated) },
                { icon: icons.time, label: "Without hours", value: String(view.coverage.missingEstimate ?? view.coverage.recordedZeroEstimate) },
                { icon: icons.person, label: "Without an owner", value: String(view.coverage.missingOwner) },
                { icon: icons.missing, label: "Wrong dates", value: String(view.coverage.invalidInterval) },
              ]}
            />
            {behind
              .filter(({ count }) => count > 0)
              .map(({ count, about, category }) => (
                <TextButton
                  key={category}
                  small
                  label={`Show ${count === 1 ? "1 task" : `${count} tasks`} ${about}`}
                  testID={`plan-${category}`}
                  style={styles.explain}
                  onPress={() => setOpen({ title: `Tasks ${about}`, drill: { category } })}
                />
              ))}
            {canExplain ? (
              <TextButton
                small
                icon={icons.askAi}
                label="Explain these numbers"
                testID="plan-explain"
                style={styles.explain}
                onPress={() => setExplaining(true)}
              />
            ) : null}
          </View>

          <SectionTitle title="What needs attention" />
          {warningsProblem ? (
            <View style={styles.around}>
              <Notice
                kind="red"
                text={
                  warningsProblem === "changed" ? "The plan changed meanwhile." : "We could not load what needs attention."
                }
                action={{ label: warningsProblem === "changed" ? "Load again" : "Try again", onPress: reload }}
              />
            </View>
          ) : !warnings ? (
            <Loading label="Looking for problems" />
          ) : !warnings.length ? (
            <View style={styles.around}>
              <Notice kind="green" text="Nothing needs attention in this time." />
            </View>
          ) : (
            <>
              {warnings.slice(0, shown).map((warning, index) => {
                const sentence = planningWarningText(warning, personName);
                return (
                  <ListRow
                    key={warningKey(warning)}
                    first={index === 0}
                    title={sentence}
                    lead={<IconBox icon={icons.missing} of="red" />}
                    spokenLabel={`${sentence}, Show the tasks`}
                    testID="plan-warning"
                    onPress={() => setOpen({ title: sentence, drill: warning.drill, first: warning.taskId })}
                  />
                );
              })}
              {warnings.length > shown ? (
                <View style={styles.around}>
                  <TextButton
                    label={`Show more, ${warnings.length - shown} left`}
                    onPress={() => setShown(shown + SHOWN)}
                  />
                </View>
              ) : null}
            </>
          )}

          <SectionTitle title="Weeks" />
          <View style={styles.weeks}>
            {view.weeks.map((week) => {
              const label = periodWords({ from: week.selectedFrom, to: week.selectedTo }, { short: true });
              const tooMuch = week.positiveCapacityEffort > week.positiveCapacityHours;
              const hours = `${hoursOf(week.remainingHours)} of ${hoursOf(week.positiveCapacityHours)} h`;
              return (
                <BarRow
                  key={week.from}
                  label={label}
                  value={week.remainingHours}
                  max={most}
                  icon={tooMuch ? icons.failed : undefined}
                  tone={tooMuch ? "red" : "grey"}
                  valueText={hours}
                  spokenLabel={[label, `${hours} planned`, tooMuch && "too much work", "Show the tasks"]
                    .filter(Boolean)
                    .join(", ")}
                  testID="plan-week"
                  onPress={() => setOpen({ title: `Tasks, ${label}`, drill: week.drill })}
                />
              );
            })}
          </View>
          <Text style={styles.note}>
            {`Numbers from ${instantDay(view.generatedAt, view.timezone, now)}, ${clockWords(Date.parse(view.generatedAt), view.timezone)}`}
          </Text>
        </>
      )}

      <PlanningFiltersSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        filters={filters}
        onShow={(next) => {
          setShown(SHOWN);
          plan.choose(next);
        }}
        onClear={plan.clear}
        zone={zone}
        people={plan.owners}
        departments={plan.departments}
        projects={plan.projects}
      />
      {work ? (
        <PlanningTasksSheet
          open={open}
          work={work}
          query={plan.query}
          basis={plan.basis}
          zone={zone}
          now={now}
          onReload={reload}
          onClose={() => setOpen(null)}
          onOpenTask={(id) => {
            setOpen(null);
            router.push({ pathname: "/task/[id]", params: { company, id } });
          }}
          onMove={(ids) => {
            setOpen(null);
            router.push({ pathname: "/move-dates", params: { company, tasks: ids.join(","), ...filters } });
          }}
        />
      ) : null}
      {explaining && canExplain && view ? (
        <LocalHelp
          operation="report_explanation"
          onClose={() => setExplaining(false)}
          sourceRead={{ ready: true, denied: false }}
          choices={[
            {
              label: "Current capacity projection",
              source: {
                kind: "planning_projection",
                id: view.projectionBasis,
                selectedFieldSet: "capacity",
                filters: { ...filters },
              },
            },
          ]}
        />
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  period: { ...text.note, color: color.sub, paddingTop: space.md, paddingHorizontal: space.lg },
  facts: {
    marginTop: space.md,
    padding: space.lg,
    gap: space.sm,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  explain: { alignSelf: "flex-start" },
  around: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  // A BarRow has no space at its sides: the same block as in the summary of Finance
  weeks: {
    paddingVertical: space.snug,
    paddingHorizontal: space.lg,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  note: { ...text.meta, color: color.sub, padding: space.lg },
});
