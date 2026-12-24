// M6-T01.3 and M6-T03: the page of one goal. Lower or higher is better, with or without a result: one page. What a
// person may not do is not shown. Edit goal opens /goals/form, the bell opens Remind me (M6-T04).
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { GoalDetail } from "../../../../shared/goals/types";
import { IntelligenceSheet } from "../../IntelligenceLauncher";
import { FactRow } from "../../ui/FactRow";
import { FloatingButton } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { dayLabel } from "../../ui/MonthGrid";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { border, color, space, text } from "../../ui/theme";
import type { TopBarAction } from "../../ui/TopBar";
import { splitSentence } from "../shell/messages";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { dueWords } from "../tasks/taskGroups";
import { TaskRow } from "../tasks/TaskRow";
import { GoalLine } from "./GoalLine";
import { lowerIsBetter } from "./goalMath";
import { GoalReminderSheet } from "./GoalReminderSheet";
import { PastResults } from "./PastResults";
import { savedMessage, UpdateResultSheet } from "./UpdateResultSheet";
import { resultsOf, useExplainOffered, useGoal, type GoalPage, type GoalResult } from "./useGoal";
import { resultForm } from "./useUpdateResult";

const PAGE = "/goals/[id]";
const NEEDS_INTERNET = "This goal needs internet";
const LONG = 140; // about three lines

export type GoalScreenProps = { id: string };

export function GoalScreen({ id }: GoalScreenProps) {
  const { work } = useWorkspace();
  const page = useGoal(id);
  if (!work) return null; // the check of the access stands in front of this page
  if (!page.detail)
    return (
      <PageFrame page={PAGE} id={id} title="Goal" offlineTitle={NEEDS_INTERNET}>
        <GoalState page={page} />
      </PageFrame>
    );
  return <OpenGoal work={work} detail={page.detail} page={page} />;
}

/** True only when the phone itself has no internet, not when the server does not answer. */
function useOffline(): boolean {
  const { strip } = useConnection();
  return isOffline(strip) && !strip?.server;
}

function GoalState({ page }: { page: GoalPage }) {
  const { company } = useWorkspace();
  const offline = useOffline();
  if (page.gone && !page.loading)
    return (
      <ScreenState
        icon={icons.lock}
        title="You cannot open this goal"
        detail="It was removed, or you have no access to it."
        action={{ label: "See all goals", onPress: () => router.dismissTo({ pathname: "/goals", params: { company } }) }}
      />
    );
  if (page.failed)
    return (
      <ScreenState
        icon={offline ? icons.offline : icons.failed}
        title="The goal did not load"
        detail={offline ? "Check your connection." : "Try again in a moment."}
        action={{ label: "Try again", icon: icons.retry, onPress: page.reload }}
      />
    );
  return <Loading label="Loading the goal" />;
}

type OpenSheet = "more" | "reminder" | "explain" | null;
type OpenGoalProps = { work: WorkData; detail: GoalDetail; page: GoalPage };

function OpenGoal({ work, detail, page }: OpenGoalProps) {
  const w = useWorkspace();
  const say = useMessage();
  const offline = useOffline();
  const explainOffered = useExplainOffered();
  const { goal, canMeasure, canEdit } = detail;
  const { company } = w;
  const [sheet, setSheet] = useState<OpenSheet>(null);
  // It stays while the sheet goes down, so that the words do not jump
  const [update, setUpdate] = useState<{ open: boolean; correction?: GoalResult }>({ open: false });
  const [pulled, setPulled] = useState(false);
  if (pulled && !page.loading && !page.historyLoading) setPulled(false);
  const [now] = useState(() => new Date());
  const zone = work.company.timezone || "Asia/Kolkata";

  const newest = page.measurements?.find((one) => one.id === goal.currentMeasurementId)?.effectiveAt;
  const { correction } = update;
  const alreadyCorrected =
    !!correction && resultsOf(page.measurements ?? []).some((one) => one.id === correction.id && one.corrected);

  const ownGoal = goal.ownerId === w.session?.user.id;
  const actions: TopBarAction[] = [];
  if (ownGoal && canMeasure)
    actions.push({ icon: icons.inbox, label: "Remind me", testID: "goal-remind", onPress: () => setSheet("reminder") });
  if (canEdit || explainOffered)
    actions.push({ icon: icons.moreActions, label: "More", testID: "goal-more", onPress: () => setSheet("more") });

  const owner = work.people.find((one) => one.id === goal.ownerId)?.name;
  const department = work.departments.find((one) => one.id === goal.departmentId)?.name;

  function saved() {
    setUpdate((old) => ({ ...old, open: false }));
    say(savedMessage);
    page.reload();
  }
  function refresh() {
    setPulled(true);
    page.reload();
    void w.refresh("attention").catch(() => undefined); // the strip tells a failure
  }

  return (
    <PageFrame
      page={PAGE}
      id={goal.id}
      title={goal.name}
      subtitle={lowerIsBetter(goal) ? "Goal, lower is better" : "Goal, higher is better"}
      actions={actions}
      offlineTitle={NEEDS_INTERNET}
      onRefresh={refresh}
      refreshing={pulled}
      floating={
        canMeasure ? (
          <FloatingButton
            main={{
              label: "Update result",
              icon: icons.edit,
              testID: "goal-update",
              onPress: () => setUpdate({ open: true }),
            }}
          />
        ) : undefined
      }
    >
      <View testID="goal-page" style={styles.card}>
        {page.failed ? (
          <View style={styles.notice}>
            <Notice
              kind="red"
              text="The goal did not load again. You see the numbers of before."
              action={{ label: "Try again", onPress: page.reload }}
            />
          </View>
        ) : null}
        <View style={styles.top}>
          <Description words={goal.description.trim()} />
          <GoalLine goal={goal} />
        </View>
        <FactRow icon={icons.person} label="Owner" value={owner ?? "Unknown person"} />
        <FactRow
          icon={goal.departmentId ? icons.factory : icons.place}
          label="For"
          value={goal.departmentId ? (department ?? "A department") : "Company"}
        />
        <FactRow icon={icons.date} label="Due" value={dayLabel(goal.dueDate)} />
      </View>

      {goal.taskIds.length ? (
        <>
          <SectionTitle title="Work that moves this number" />
          <View testID="goal-work">
            {goal.taskIds.map((taskId, at) => (
              <GoalTask key={taskId} taskId={taskId} work={work} zone={zone} now={now} first={at === 0} company={company} />
            ))}
          </View>
        </>
      ) : null}

      <PastResults
        goal={goal}
        page={page}
        company={company}
        zone={zone}
        now={now}
        onCorrect={canMeasure ? (result) => setUpdate({ open: true, correction: result }) : undefined}
      />

      {canMeasure ? (
        <UpdateResultSheet
          key={resultForm(goal.id, correction?.id)}
          open={update.open}
          goal={goal}
          correction={correction}
          alreadyCorrected={alreadyCorrected}
          newest={newest}
          zone={zone}
          now={now}
          ready={page.fresh}
          offline={offline}
          onSaved={saved}
          onReload={page.reload}
          onClose={() => setUpdate((old) => ({ ...old, open: false }))}
        />
      ) : null}

      <Sheet open={sheet === "more"} title="More" onClose={() => setSheet(null)}>
        {canEdit ? (
          <MenuRow
            icon={icons.edit}
            label="Edit goal"
            testID="goal-edit"
            onPress={() => {
              setSheet(null);
              router.push({ pathname: "/goals/form", params: { company, id: goal.id } });
            }}
          />
        ) : null}
        {explainOffered ? (
          <MenuRow
            icon={icons.askAi}
            label="Explain this"
            detail="AI puts the numbers into words"
            testID="goal-explain"
            onPress={() => setSheet("explain")}
          />
        ) : null}
      </Sheet>
      {ownGoal && canMeasure ? (
        <GoalReminderSheet
          open={sheet === "reminder"}
          goalId={goal.id}
          offline={offline}
          onSaved={(sentence) => {
            setSheet(null);
            say({ kind: "done", ...splitSentence(sentence) });
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === "explain" ? (
        <IntelligenceSheet
          operation="report_explanation"
          onClose={() => setSheet(null)}
          choices={[
            {
              label: "The numbers of this goal",
              source: { kind: "goal_fields", id: goal.id, expectedVersion: goal.version, selectedFieldSet: "measurement" },
            },
            ...(goal.currentMeasurementId
              ? [
                  {
                    label: "The newest result and its proof",
                    source: {
                      kind: "goal_measurement" as const,
                      id: goal.currentMeasurementId,
                      parentId: goal.id,
                      selectedFieldSet: "measurement_evidence",
                    },
                  },
                ]
              : []),
          ]}
        />
      ) : null}
    </PageFrame>
  );
}

function Description({ words }: { words: string }) {
  const [all, setAll] = useState(false);
  if (!words) return null;
  const long = words.length > LONG || words.split("\n").length > 3;
  return (
    <View style={styles.description}>
      <Text selectable numberOfLines={long && !all ? 3 : undefined} style={styles.words}>
        {words}
      </Text>
      {long ? <TextButton label={all ? "Show less" : "Show more"} onPress={() => setAll(!all)} /> : null}
    </View>
  );
}

type GoalTaskProps = { taskId: string; work: WorkData; zone: string; now: Date; first: boolean; company: string };

function GoalTask({ taskId, work, zone, now, first, company }: GoalTaskProps) {
  const open = () => router.push({ pathname: "/task/[id]", params: { id: taskId, company } });
  const task = work.tasks.find((one) => one.id === taskId);
  // The server lets this person see it, but the list of this phone does not have it (yet)
  if (!task)
    return (
      <ListRow title="One more task" second="Open it to see more" first={first} testID="goal-other-task" onPress={open} />
    );
  const due = dueWords(task, zone, now);
  return (
    <TaskRow
      id={task.id}
      title={task.title}
      status={task.status}
      due={due.text}
      late={due.late}
      owner={work.people.find((one) => one.id === task.ownerId)?.name}
      first={first}
      onOpen={open}
    />
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: color.card, borderBottomWidth: border.line, borderBottomColor: color.line },
  notice: { paddingHorizontal: space.lg, paddingTop: space.md },
  top: { paddingTop: space.lg + space.xxs, paddingHorizontal: space.lg, paddingBottom: space.xl }, // 18 and 20 in the design
  description: { alignItems: "flex-start", paddingBottom: space.lg },
  words: { ...text.longText, color: color.ink },
});
