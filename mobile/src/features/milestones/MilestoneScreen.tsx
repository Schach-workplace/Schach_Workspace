// No drawing: follows TaskDetail and TaskReview
// M11-T21.2 and .3: one milestone. The owner sends it for review, the reviewer approves it or sends it back.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactGrid, type Fact } from "../../ui/FactGrid";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { StatusBox } from "../../ui/StatusBox";
import { Timeline } from "../../ui/Timeline";
import { border, color, size, space, stroke, text, tone } from "../../ui/theme";
import type { TopBarAction } from "../../ui/TopBar";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { deadlineText, statusLookOf, statusWordOf } from "../tasks/taskDetailWords";
import { MilestoneStatus, milestoneWord } from "./MilestoneStatus";
import {
  changedLines,
  firstDate,
  isLate,
  milestoneHistory,
  namesAre,
  type DatedMilestone,
  type MilestoneTask,
} from "./milestoneWords";
import { SendMilestoneSheet } from "./SendMilestoneSheet";
import { useMilestone, type MilestoneAnswer, type MilestoneDecisions } from "./useMilestone";

const PAGE = "/milestone/[id]";
const NO_INTERNET = "No internet. Nothing was sent. Your text stays here.";
const REASON_MOST = 4000; // the server refuses more

export function MilestoneScreen({ id }: { id: string }) {
  const w = useWorkspace();
  const decisions = useMilestone(id);
  const { milestone, detail, denied, error, reload } = decisions;
  if (milestone && w.work)
    return (
      <MilestonePage
        // Another milestone, person, company or right: open sheets of before go away
        key={[w.company, w.session?.user.id, w.policyEpoch, id].join(":")}
        milestone={milestone}
        decisions={decisions}
      />
    );
  return (
    <PageFrame page={PAGE} id={id} title="Milestone" subtitle={detail?.project.name}>
      {denied ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot open this milestone"
          detail="It is not there any more, or you cannot see its project. Ask the owner of the project."
        />
      ) : error ? (
        <ScreenState
          icon={icons.failed}
          title="We could not load the milestone"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: reload }}
        />
      ) : (
        <Loading label="Loading the milestone" />
      )}
    </PageFrame>
  );
}

type SheetName = "send" | "approve" | "sendBack" | "menu" | "reopen" | "changed" | null;

function MilestonePage({ milestone, decisions }: { milestone: DatedMilestone; decisions: MilestoneDecisions }) {
  const { company, work } = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const [now] = useState(() => new Date());
  const [sheet, setSheet] = useState<SheetName>(null);
  const [failure, setFailure] = useState("");
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<MilestoneTask[]>([]);
  const [stillOpen, setStillOpen] = useState<string[]>([]);
  const [changes, setChanges] = useState<string[] | null>(null);
  const [pulled, setPulled] = useState(false);
  if (pulled && !decisions.loading) setPulled(false);
  const steps = useRowsInSteps(milestone.taskIds);
  if (!work) return null;

  const { detail, words, busy, unknown } = decisions;
  const zone = work.company.timezone || "Asia/Kolkata";
  const nameOf = (id: string) => work.people.find((person) => person.id === id)?.name;
  const reviewer = nameOf(milestone.reviewerId) ?? "The reviewer";
  const tasks = milestone.taskIds.map((id) => ({ id, task: work.tasks.find((one) => one.id === id) }));
  const finished = tasks.filter(({ task }) => task?.status === "done").length;
  const late = isLate(milestone, zone, now);
  const first = firstDate(milestone, zone, now);
  const history = milestoneHistory(milestone, nameOf, zone, now);
  const outdated = milestone.state === "in_review" && !milestone.basisCurrent;
  const notice = milestone.basisNotice?.trim() || "Something changed after this milestone was sent for review.";

  const facts: Fact[] = [
    { icon: icons.person, label: "Owner", value: nameOf(milestone.ownerId) ?? "Not in the company any more" },
    { icon: icons.reviewer, label: "Reviewer", value: nameOf(milestone.reviewerId) ?? "Not in the company any more" },
    ...(first ? [{ icon: icons.date, label: "First end date", value: first }] : []),
  ];

  const open = (name: SheetName) => {
    setFailure("");
    setSheet(name);
  };
  const offline = () => {
    if (!phoneOffline(connection)) return false;
    if (sheet) setFailure(NO_INTERNET);
    else say({ kind: "failed", title: "No internet", detail: "Try again when you are online." });
    return true;
  };

  async function startSending() {
    if (checking || offline()) return;
    setStillOpen([]);
    setChecking(true);
    const found = await decisions.checkTasks();
    setChecking(false);
    if (found.kind === "open") setStillOpen(found.names);
    else if (found.kind === "failed") say({ kind: "failed", title: "Not sent", detail: found.text });
    else if (found.kind === "ready") {
      setChecked(found.tasks);
      open("send");
    }
  }

  async function decide(send: () => Promise<MilestoneAnswer>, title: string, detail: string) {
    if (busy || offline()) return;
    setFailure("");
    const answer = await send();
    if (answer.kind === "refused") setFailure(answer.text);
    else setSheet(null); // after a lost answer the page itself says it
    if (answer.kind === "saved") say({ kind: "done", title, detail });
  }

  async function showChanges() {
    setChanges(null);
    open("changed");
    const found = await decisions.readSubmitted();
    if (found) setChanges(changedLines(milestone.submittedTasks, found));
    else setFailure("We could not read the tasks. Check your internet, then try again.");
  }

  const actions: TopBarAction[] = [
    ...(milestone.canEdit
      ? [
          {
            icon: icons.edit,
            label: "Edit milestone",
            testID: "milestone-edit",
            onPress: () =>
              router.push({ pathname: "/milestone/[id]", params: { company, id: milestone.id, edit: "1" } }),
          },
        ]
      : []),
    ...(milestone.canReopen
      ? [{ icon: icons.moreActions, label: "More", testID: "milestone-more", onPress: () => open("menu") }]
      : []),
  ];

  const strip = unknown ? (
    <ActionStrip aboveTabs note="No answer yet">
      <Button label="Discard" icon={icons.close} testID="milestone-discard" onPress={decisions.dropAttempt} />
      <Button
        kind="primary"
        label="Send again"
        icon={icons.retry}
        testID="milestone-again"
        onPress={() => void decide(decisions.sendAgain, "Saved", "It was saved only once.")}
      />
    </ActionStrip>
  ) : milestone.canSubmit ? (
    <ActionStrip aboveTabs note={`${finished} of ${tasks.length} tasks done`} noteIcon={icons.checklist}>
      <Button
        kind="primary"
        label="Send for review"
        icon={icons.send}
        busy={checking}
        busyLabel="Checking…"
        testID="milestone-submit"
        onPress={() => void startSending()}
      />
    </ActionStrip>
  ) : milestone.canReview ? (
    <ActionStrip aboveTabs>
      <Button label="Send back" icon={icons.undo} testID="milestone-send-back" onPress={() => open("sendBack")} />
      <Button
        kind="primary"
        label="Approve"
        icon={icons.check}
        testID="milestone-approve"
        onPress={() => {
          if (outdated) say({ kind: "missing", title: "Send it back first", detail: notice });
          else open("approve");
        }}
      />
    </ActionStrip>
  ) : undefined;

  return (
    <PageFrame
      page={PAGE}
      id={milestone.id}
      title={milestone.title}
      subtitle={detail?.project.name ?? "Milestone"}
      actions={actions}
      onRefresh={() => {
        setPulled(true);
        decisions.reload();
      }}
      refreshing={pulled}
      strip={strip}
    >
      <View testID="milestone" style={styles.top}>
        {/* The name, whole: the bar can cut it */}
        <Text style={styles.name}>{milestone.title}</Text>
        <View style={styles.state}>
          <MilestoneStatus state={milestone.state} />
          <Text style={[styles.date, late && styles.late]}>
            {`${late ? "Late, ended" : "Ends"} ${deadlineText(milestone, zone, now)}`}
          </Text>
        </View>
        <FactGrid facts={facts} />
        {milestone.deadlineChangeReason?.trim() && first ? (
          <Text style={styles.why}>{`Why the date changed: ${milestone.deadlineChangeReason.trim()}`}</Text>
        ) : null}
      </View>

      {unknown ? (
        <View style={styles.notice}>
          <Notice kind="red" text="We do not know if this was saved. Send again is safe: it is never saved twice." />
        </View>
      ) : null}
      {decisions.error ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="We could not load the newest version."
            action={{ label: "Try again", onPress: decisions.reload }}
          />
        </View>
      ) : null}
      {outdated ? (
        <View style={styles.notice}>
          <Notice kind="red" text={notice} action={{ label: "Show what changed", onPress: () => void showChanges() }} />
        </View>
      ) : null}
      {stillOpen.length && milestone.canSubmit ? (
        <View style={styles.notice}>
          <Notice kind="red" text={`${namesAre(stillOpen)} not finished yet. Every task must be done before the review.`} />
        </View>
      ) : null}

      {milestone.description.trim() ? (
        <>
          <SectionTitle title="Description" />
          <Text style={styles.description}>{milestone.description.trim()}</Text>
        </>
      ) : null}

      <SectionTitle title="What must be true" />
      <View style={styles.lines}>
        {milestone.criteria.map((one) => {
          const statement = milestone.assertions?.find(({ criterionId }) => criterionId === one.id)?.statement;
          const Mark = milestone.state === "accepted" ? icons.done : icons.record;
          return (
            <View key={one.id} style={styles.line}>
              <View aria-hidden>
                <Mark size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
              </View>
              <View style={styles.words}>
                <Text style={styles.criterion}>{one.text}</Text>
                {statement ? <Text style={styles.statement}>{statement}</Text> : null}
              </View>
            </View>
          );
        })}
      </View>

      <SectionTitle title="Tasks" />
      {tasks.slice(0, steps.rows.length).map(({ id, task }, index) =>
        task ? (
          <ListRow
            key={id}
            first={index === 0}
            title={task.title}
            lead={<StatusBox of={statusLookOf(task.status)} />}
            second={statusWordOf(task.status)}
            spokenLabel={[task.title, statusWordOf(task.status), nameOf(task.ownerId)].filter(Boolean).join(", ")}
            testID="milestone-task"
            onPress={() => router.push({ pathname: "/task/[id]", params: { company, id } })}
          />
        ) : (
          <ListRow
            key={id}
            first={index === 0}
            title="A task you cannot open"
            second="Ask the owner of the project"
            lead={<StatusBox of="closed" />}
          />
        ),
      )}

      <LoadMore more={steps.more} load={steps.showMore} testID="milestone-tasks-more" />
      {/* Only under the last task, so that new rows push nothing away */}
      {history.length && !steps.more ? (
        <>
          <SectionTitle title="What happened" />
          <Timeline items={history} />
        </>
      ) : null}
      <View style={styles.end} />

      <SendMilestoneSheet
        open={sheet === "send" && milestone.canSubmit}
        reviewer={reviewer}
        criteria={milestone.criteria}
        statements={words.statements}
        onWrite={(id, said) => decisions.write({ statements: { ...words.statements, [id]: said } })}
        busy={busy}
        error={failure || undefined}
        onSend={() =>
          void decide(() => decisions.submit(checked), "Sent for review", `${reviewer} can decide now.`)
        }
        onClose={() => setSheet(null)}
      />
      <ConfirmSheet
        open={sheet === "approve" && milestone.canReview}
        title="Approve this milestone?"
        detail="It is accepted then, and everybody in the project can see it."
        confirmLabel="Approve milestone"
        confirmIcon={icons.check}
        busy={busy}
        busyLabel="Approving…"
        error={failure || undefined}
        onConfirm={() => void decide(decisions.approve, "Milestone approved", "The owner can see it now.")}
        onClose={() => setSheet(null)}
      >
        <Field
          label="Note"
          help="You can leave it empty."
          multiline
          maxLength={REASON_MOST}
          value={words.note}
          onChangeText={(note) => decisions.write({ note })}
          editable={!busy}
        />
      </ConfirmSheet>
      <ReasonSheet
        open={sheet === "sendBack" && milestone.canReview}
        title="Send this back?"
        label="What should change?"
        confirmLabel="Send back"
        confirmIcon={icons.undo}
        danger={false}
        maxLength={REASON_MOST}
        busy={busy}
        busyLabel="Sending…"
        error={failure || undefined}
        draft={words.sendBack}
        onDraft={(sendBack) => decisions.write({ sendBack })}
        onConfirm={(reason) =>
          void decide(() => decisions.sendBack(reason), "Sent back", "The owner can see what to change.")
        }
        onClose={() => setSheet(null)}
      />
      <Sheet open={sheet === "menu"} title="Milestone" onClose={() => setSheet(null)}>
        <MenuRow
          icon={icons.retry}
          label="Open again"
          detail="It is not accepted any more, and can be changed"
          testID="milestone-reopen"
          onPress={() => open("reopen")}
        />
      </Sheet>
      <ReasonSheet
        open={sheet === "reopen" && milestone.canReopen}
        title="Open this milestone again?"
        label="Why is it opened again?"
        detail={`Now it is "${milestoneWord(milestone.state)}". It must be sent for review again after this.`}
        confirmLabel="Open again"
        confirmIcon={icons.retry}
        maxLength={REASON_MOST}
        busy={busy}
        busyLabel="Opening…"
        error={failure || undefined}
        draft={words.reopen}
        onDraft={(reopen) => decisions.write({ reopen })}
        onConfirm={(reason) =>
          void decide(() => decisions.reopen(reason), "Milestone opened again", "It can be changed now.")
        }
        onClose={() => setSheet(null)}
      />
      <Sheet
        open={sheet === "changed"}
        title="What changed"
        onClose={() => setSheet(null)}
        error={failure || undefined}
        actions={
          failure ? (
            <Button kind="primary" label="Try again" icon={icons.retry} onPress={() => void showChanges()} />
          ) : undefined
        }
      >
        {changes ? (
          <View style={styles.changes}>
            {changes.map((line, index) => (
              <Text key={index} style={styles.criterion}>
                {line}
              </Text>
            ))}
            <Text style={styles.statement}>
              {"Send the milestone back, so that the owner looks at it and sends it again."}
            </Text>
          </View>
        ) : failure ? null : (
          <Loading label="Reading the tasks" />
        )}
      </Sheet>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  top: {
    padding: space.lg,
    gap: space.md,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  name: { ...text.workTitle, color: color.ink },
  state: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.lg, rowGap: space.xs },
  date: { ...text.note, color: color.sub, flexShrink: 1 },
  late: { color: tone.red[0] },
  why: { ...text.note, color: color.ink },
  notice: { paddingHorizontal: space.lg, paddingTop: space.md },
  description: {
    ...text.longText,
    color: color.ink,
    padding: space.lg,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  lines: { borderTopWidth: border.line, borderTopColor: color.line },
  line: {
    minHeight: size.tickRow,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
  },
  words: { flex: 1, minWidth: 0, gap: space.xs },
  criterion: { ...text.body, color: color.ink },
  statement: { ...text.note, color: color.sub },
  changes: { paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.xl, gap: space.md },
  end: { height: space.xl },
});
