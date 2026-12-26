// No drawing: follows NewTask, and CheckExpense for the second step
// M11-T32.2 and .3: move the dates of several tasks. Step 1 chooses tasks, new dates and reasons, step 2 shows exactly
// what changes. Nothing moves before "Move dates" in step 2.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { StatusBox } from "../../ui/StatusBox";
import { TextButton } from "../../ui/TextButton";
import { Tick } from "../../ui/Tick";
import { border, color, space } from "../../ui/theme";
import { useLeaveQuestion } from "../milestones/useLeaveQuestion";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { deadlineText, statusLookOf } from "../tasks/taskDetailWords";
import { MovePreview } from "./MovePreview";
import { MOST_SHIFT, MOST_TASKS, shiftOf, type MoveWay } from "./moveRules";
import { MoveTaskCard } from "./MoveTaskCard";
import { useSchedule, type MoveSource, type RefusedTask } from "./useSchedule";

const PAGE = { page: "/move-dates", title: "Move dates", offlineTitle: "Moving dates needs internet" };
const WAYS = [
  { value: "days", label: "Move all by days" },
  { value: "dates", label: "Choose each date" },
] as const;
const SIDES = [
  { value: "later", label: "Later" },
  { value: "earlier", label: "Earlier" },
] as const;

export function MoveDatesScreen({ source }: { source: MoveSource }) {
  const w = useWorkspace();
  // Without internet the data can go away for a moment: the form stays
  const live = w.work?.company.id === w.company ? w.work : null;
  const [known, setKnown] = useState<WorkData | null>(live);
  if (live && live !== known) setKnown(live);
  const work = live ?? (known?.company.id === w.company ? known : null);
  if (!work)
    return (
      <PageFrame {...PAGE}>
        <Loading label="Loading the tasks" />
      </PageFrame>
    );
  return <MoveDatesPage key={[w.company, w.session?.user.id, w.policyEpoch].join(":")} source={source} work={work} />;
}

const count = (tasks: number) => (tasks === 1 ? "1 task" : `${tasks} tasks`);

function MoveDatesPage({ source, work }: { source: MoveSource; work: WorkData }) {
  const { company } = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const [now] = useState(() => new Date());
  const [tried, setTried] = useState(false); // the button was pressed: now also show what is missing
  const [refused, setRefused] = useState<{ text: string; tasks: RefusedTask[] } | null>(null);
  const [showFixed, setShowFixed] = useState(false);

  const zone = work.company.timezone || "Asia/Kolkata";
  const tasks = work.tasks.filter((task) =>
    source.kind === "project" ? task.projectId === source.projectId : source.ids.includes(task.id),
  );
  const plan = useSchedule(source, work, tasks);
  const { draft, rows, movable, fixed, problem, proposal, unknown } = plan;
  const { freePage, question } = useLeaveQuestion(plan.typed && !unknown, plan.discard);
  const project = source.kind === "project" ? work.projects?.find(({ id }) => id === source.projectId)?.name : undefined;
  const chosen = new Set(rows.map(({ task }) => task.id));
  const allChosen = chosen.size === movable.length;
  const dayProblem = tried && shiftOf(draft) === null ? `Write a whole number from 1 to ${MOST_SHIFT}.` : undefined;

  const offline = () => {
    if (!phoneOffline(connection)) return false;
    say({ kind: "failed", title: "No internet", detail: "Nothing was moved. Try again when you are online." });
    return true;
  };

  async function showChange() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", title: problem, detail: "Then you can look at the change." });
      return;
    }
    if (offline()) return;
    setRefused(null);
    const answer = await plan.preview();
    if (answer.kind === "refused") setRefused(answer);
    else if (answer.kind === "lost")
      say({ kind: "failed", title: "We could not reach Workplace", detail: "Nothing was moved. Try again." });
    else if (answer.kind === "ok") setTried(false);
  }

  /** The dates as they are typed, compared with the tasks of now. */
  async function newPreview() {
    plan.backToChoose();
    await showChange();
  }

  async function move() {
    if (offline()) return;
    setRefused(null);
    const moved = proposal?.rows.length ?? 0;
    const answer = await plan.apply(() => {
      say({
        kind: "done",
        title: moved ? `${count(moved)} moved` : "Dates moved",
        detail: "The owners can see the new dates.",
      });
      freePage();
      if (router.canGoBack()) router.back();
      else router.dismissTo({ pathname: "/planning-check", params: { company } });
    });
    if (answer.kind === "refused") setRefused(answer);
  }

  if (plan.showing) {
    const stale = plan.expired || plan.outdated.length > 0;
    return (
      <PageFrame
        {...PAGE}
        subtitle={project ?? "Look at the change"}
        strip={
          plan.proposalDenied || (!proposal && !unknown) ? undefined : (
            <ActionStrip note={unknown ? "No answer yet" : stale ? "The preview is too old" : "Nothing is moved yet"}>
              {unknown ? (
                <Button label="Discard" icon={icons.close} testID="move-discard" onPress={plan.backToChoose} />
              ) : (
                <Button label="Change" icon={icons.edit} testID="move-change-back" onPress={plan.backToChoose} />
              )}
              {stale && !unknown ? (
                <Button
                  kind="primary"
                  label="Make a new preview"
                  icon={icons.retry}
                  testID="move-new-preview"
                  onPress={() => void newPreview()}
                />
              ) : (
                <Button
                  kind="primary"
                  label={unknown ? "Send again" : "Move dates"}
                  icon={unknown ? icons.retry : icons.check}
                  busy={plan.applyBusy}
                  busyLabel="Moving…"
                  testID="move-apply"
                  onPress={() => void move()}
                />
              )}
            </ActionStrip>
          )
        }
      >
        {plan.proposalDenied ? (
          <ScreenState
            icon={icons.lock}
            title="This preview is not available any more"
            detail="Nothing was moved. Your access may have changed."
            action={{ label: "Start again", icon: icons.retry, onPress: plan.discard }}
          />
        ) : proposal ? (
          <>
            {refused && !plan.outdated.length && !plan.expired ? <Refused {...refused} /> : null}
            <MovePreview
              proposal={proposal}
              expired={plan.expired}
              outdated={plan.outdated}
              unknown={unknown}
              zone={zone}
              now={now}
            />
          </>
        ) : plan.proposalError ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the preview"
            detail="Nothing was moved. Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: plan.reloadProposal }}
            secondAction={{ label: "Change", onPress: plan.backToChoose }}
          />
        ) : (
          <Loading label="Loading the preview" />
        )}
        {question}
      </PageFrame>
    );
  }

  return (
    <PageFrame
      {...PAGE}
      subtitle={project ?? "Choose tasks and new dates"}
      strip={
        movable.length ? (
          <ActionStrip note={problem || `${count(rows.length)} chosen`} noteIcon={icons.record}>
            <Button
              kind="primary"
              label="Show the change"
              icon={icons.review}
              busy={plan.previewBusy}
              busyLabel="Comparing…"
              testID="move-show"
              onPress={() => void showChange()}
            />
          </ActionStrip>
        ) : undefined
      }
    >
      {!tasks.length ? (
        <ScreenState
          icon={icons.tasks}
          title="There are no tasks to move"
          detail={source.kind === "project" ? "This project has no tasks that you can see." : "Go back and tick a task."}
        />
      ) : (
        <View testID="move-choose" style={styles.page}>
          {refused ? <Refused {...refused} /> : null}
          {movable.length ? (
            <>
              <SectionTitle
                title="Which tasks?"
                end={
                  movable.length > 1 && movable.length <= MOST_TASKS ? (
                    <TextButton
                      small
                      label={allChosen ? "Choose none" : "Choose all"}
                      onPress={() => plan.change({ chosen: allChosen ? [] : movable.map(({ id }) => id) })}
                    />
                  ) : undefined
                }
              />
              <View style={styles.ticks}>
                {movable.map((task) => (
                  <Tick
                    key={task.id}
                    label={`${task.title}, ${deadlineText(task, zone, now) || "no date"}`}
                    on={chosen.has(task.id)}
                    onChange={(on) => plan.toggle(task.id, on)}
                  />
                ))}
              </View>
            </>
          ) : (
            <View style={styles.around}>
              <Notice text="None of these tasks can be moved by you. They are finished, or somebody else plans them." />
            </View>
          )}

          {fixed.length ? (
            <View style={styles.fixed}>
              <Notice text={`${count(fixed.length)} cannot be moved.`} />
              <TextButton
                small
                label={showFixed ? "Hide them" : "Show them"}
                spokenLabel={`${showFixed ? "Hide" : "Show"} the ${count(fixed.length)} that cannot be moved`}
                icon={showFixed ? icons.collapse : icons.expand}
                style={styles.fixedButton}
                onPress={() => setShowFixed(!showFixed)}
              />
            </View>
          ) : null}
          {showFixed
            ? fixed.map(({ task, why }, index) => (
                <ListRow
                  key={task.id}
                  first={index === 0}
                  title={task.title}
                  second={why}
                  lead={<StatusBox of={statusLookOf(task.status)} />}
                  testID="move-fixed"
                />
              ))
            : null}

          {rows.length ? (
            <View style={styles.form}>
              <ChoiceSwitch<MoveWay>
                label="How do the dates move?"
                options={WAYS}
                value={draft.way}
                onChange={(way) => plan.change({ way })}
              />
              {draft.way === "days" ? (
                <>
                  <ChoiceSwitch<"later" | "earlier">
                    label="Later or earlier"
                    options={SIDES}
                    value={draft.later ? "later" : "earlier"}
                    onChange={(side) => plan.change({ later: side === "later" })}
                  />
                  <Field
                    label="Days"
                    required
                    keyboardType="number-pad"
                    maxLength={3}
                    value={draft.days}
                    onChangeText={(days) => plan.change({ days })}
                    help="Weekends count too."
                    error={dayProblem}
                    testID="move-days"
                  />
                  {rows.some(({ byHand }) => byHand) ? (
                    <Notice text="A task with a time or without a date does not move by days. Choose its date below." />
                  ) : null}
                </>
              ) : null}
              {rows.map((row) => (
                <MoveTaskCard
                  key={row.task.id}
                  row={row}
                  zone={zone}
                  now={now}
                  tried={tried}
                  onEdit={(patch) => plan.edit(row.task.id, patch)}
                  onReasonForAll={rows.length > 1 ? () => plan.reasonForAll(row.reason) : undefined}
                />
              ))}
            </View>
          ) : null}
        </View>
      )}
      {question}
    </PageFrame>
  );
}

function Refused({ text: words, tasks }: { text: string; tasks: readonly RefusedTask[] }) {
  return (
    <View testID="move-refused" style={styles.refused}>
      <View style={styles.around}>
        <Notice kind="red" text={words} />
      </View>
      {tasks.map(({ id, title, why }, index) => (
        <ListRow key={id} first={index === 0} title={title} second={why} lead={<StatusBox of="failed" />} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.xxl },
  around: { paddingHorizontal: space.lg },
  refused: { paddingTop: space.lg, gap: space.md },
  ticks: { borderTopWidth: border.line, borderTopColor: color.line },
  fixed: { padding: space.lg, gap: space.snug },
  fixedButton: { alignSelf: "flex-start" },
  form: { paddingTop: space.lg, paddingHorizontal: space.lg, gap: space.lg },
});
