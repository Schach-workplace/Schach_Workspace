// No drawing: follows NewTask
// M9-T15.4 (RecapEdit, G-MEET-C29): choose parts of the transcript, let the AI write a draft, check every line, choose who
// can read it, approve. The server lets only the author in.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { selectionLabel, unselectableLabel, segmentLine } from "../../../../../shared/communication/meetingRecap";
import { taskPriorityLabel } from "../../../taskPresentation";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useAutoMore } from "../../../ui/loadMore";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { border, color, space, text } from "../../../ui/theme";
import { TextButton } from "../../../ui/TextButton";
import { Tick } from "../../../ui/Tick";
import { NamedField } from "../../reports/NamedField";
import { notAvailableText } from "../../shell/accessRule";
import { PageFrame } from "../../shell/PageFrame";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { MAX_STEPS, canWriteRecap, noRecapText, recapMissing, recapNotice, type RecapEdit } from "./recapWords";
import { SourceLines } from "./SourceLines";
import { useRecap, type RecapState } from "./useRecap";
import { useMeetingNames } from "../useCompanyPeople";

const PAGE = "/meeting/recap";
const PRIORITIES = ["low", "medium", "high", "critical"].map((value) => ({ value, label: taskPriorityLabel(value) ?? value }));

export type RecapEditScreenProps = {
  call: string;
  recapId?: string; // a draft that is there already. Without it the person chooses parts for a new one
};

export function RecapEditScreen({ call, recapId = "" }: RecapEditScreenProps) {
  const { company, foreground } = useWorkspace();
  const say = useMessage();
  const state = useRecap({ company, call, foreground, pick: () => recapId });
  const { status, sources, recap, edit, working } = state;
  const [tried, setTried] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const linesSent = useUnsavedForm(state.chosen.length > 0);
  const draftSent = useUnsavedForm(state.changed);

  const nameOf = useMeetingNames();
  const name = (id: string) => nameOf(id) ?? "Company member";
  const missing = edit ? recapMissing(edit) : [];
  const choosing = status === "ready" && !recap;
  const drafting = status === "ready" && recap?.state === "draft" && recap.mine && !!edit;

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: PAGE, params: { company, call } });
  };
  async function write() {
    if (!state.chosen.length) {
      say({ kind: "missing", title: "Choose at least one line", detail: "The AI writes only from the lines that you choose." });
      return;
    }
    if (!state.fits) {
      say({ kind: "missing", title: "That is too much for one recap", detail: "Choose fewer lines, or write two recaps." });
      return;
    }
    if (await state.create()) linesSent();
  }
  async function check() {
    setTried(true);
    if (missing.length) {
      say({ kind: "missing", title: missing[0].text.replace(/\.$/, "") });
      return;
    }
    await state.check();
  }
  async function approve() {
    if (!(await state.approve())) return;
    draftSent();
    say({ kind: "done", title: "Recap approved", detail: "Now you can make tasks from it." });
    close();
  }
  async function discard() {
    if (!(await state.discard())) return;
    draftSent();
    setDiscarding(false);
    say({ kind: "done", title: "Draft discarded" });
    close();
  }

  const about = recap ? recapNotice(recap) : null;
  const canWrite = canWriteRecap(sources);
  return (
    <PageFrame
      page={PAGE}
      title={drafting ? "Check the recap" : "Write a recap"}
      offlineTitle="Writing a recap needs internet"
      strip={
        choosing && canWrite && sources ? (
          <ActionStrip aboveTabs note={`${state.chosen.length} of ${sources.limits.segments} lines chosen`} noteIcon={icons.document}>
            <Button
              kind="primary"
              label="Write a draft"
              icon={icons.askAi}
              busy={working === "create"}
              busyLabel="Starting…"
              testID="recap-draft"
              onPress={() => void write()}
            />
          </ActionStrip>
        ) : drafting ? (
          <ActionStrip aboveTabs note={(tried ? missing[0]?.text : undefined) ?? (state.preview?.blockedUserIds.length ? "Somebody did not take part, see above" : undefined)} noteIcon={icons.missing}>
            <Button label="Discard draft" icon={icons.remove} testID="recap-discard" onPress={() => { state.clearProblem(); setDiscarding(true); }} />
            <Button
              kind="primary"
              label="Approve"
              icon={icons.check}
              spokenLabel="Approve this recap"
              busy={working === "check"}
              busyLabel="Checking…"
              testID="recap-approve"
              onPress={() => void check()}
            />
          </ActionStrip>
        ) : undefined
      }
    >
      {status === "loading" ? (
        <Loading label="Loading the transcript" />
      ) : status === "failed" ? (
        <ScreenState
          icon={icons.failed}
          title="The transcript did not load"
          detail="Check your connection, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void state.load() }}
        />
      ) : status !== "ready" ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot write a recap here"
          detail={status === "refused" ? notAvailableText : "There is no transcript here for you."}
          action={{ label: "Go back", icon: icons.back, onPress: close }}
        />
      ) : choosing && !canWrite ? (
        <ScreenState
          icon={icons.document}
          title="You cannot write a recap here"
          detail={sources && (!sources.available || !sources.transcripts.some(({ complete }) => complete)) ? noRecapText(sources) : "You do not have the right for it, or no line of the transcript can be used."}
          action={{ label: "Go back", icon: icons.back, onPress: close }}
        />
      ) : (
        <>
          <View style={styles.notices}>
            {state.problem ? <Notice kind="red" text={state.problem} /> : null}
            {drafting ? (
              <Notice icon={icons.askAi} text={`Written by AI, check every line. Compare it with the words of the meeting under it.${leftOut(recap.draft?.dropped ?? 0)}`} />
            ) : about ? (
              <Notice {...about} icon={recap?.state === "generating" ? icons.working : undefined} />
            ) : recap ? (
              <Notice text="This recap is approved. Nobody can change it any more." />
            ) : null}
            {recap && (recap.state === "failed" || recap.state === "stale") && canWrite ? (
              <Button label="Choose the lines again" icon={icons.retry} testID="recap-again" onPress={state.startAgain} style={styles.start} />
            ) : null}
          </View>
          {choosing ? <Lines state={state} /> : null}
          {drafting && edit ? <Draft state={state} edit={edit} problemAt={(at) => (tried ? missing.find((one) => one.at === at)?.text : undefined)} name={name} /> : null}
        </>
      )}
      <View style={styles.end} />

      <ConfirmSheet
        open={!!state.preview?.reviewHash && foreground}
        title="Approve this recap?"
        detail={
          edit?.recipientIds.length
            ? `${edit.recipientIds.map(name).join(", ")} can read it then. No task is made yet.`
            : "You share it with nobody else. No task is made yet."
        }
        confirmLabel="Approve recap"
        confirmIcon={icons.check}
        busy={working === "approve"}
        busyLabel="Approving…"
        error={state.problem || undefined}
        onConfirm={() => void approve()}
        onClose={state.closePreview}
      />
      <ConfirmSheet
        open={discarding && foreground}
        title="Discard this draft?"
        confirmLabel="Discard draft"
        confirmIcon={icons.remove}
        danger
        final
        busy={working === "discard"}
        busyLabel="Discarding…"
        error={state.problem || undefined}
        onConfirm={() => void discard()}
        onClose={() => setDiscarding(false)}
      />
    </PageFrame>
  );
}

const leftOut = (count: number) =>
  count ? ` ${count === 1 ? "1 part was" : `${count} parts were`} left out, because nothing in the transcript stands behind it.` : "";

/** Step 1: the lines of the transcript. */
function Lines({ state }: { state: RecapState }) {
  const { sources, chosen, choose, size, fits, linesState } = state;
  const more = () => void state.more();
  useAutoMore({
    more: sources?.nextOffset !== undefined,
    busy: linesState === "loading",
    failed: linesState === "failed",
    load: more,
  });
  if (!sources) return null;
  return (
    <>
      {sources.notice ? <Text style={styles.intro}>{sources.notice}</Text> : null}
      <SectionTitle
        title="Choose the parts"
        end={
          <TextButton
            label={chosen.length ? "Choose none" : "Choose all"}
            spokenLabel={chosen.length ? "Choose no line" : "Choose all lines that fit"}
            testID="recap-choose-all"
            onPress={() => (chosen.length ? choose([]) : state.chooseAll())}
          />
        }
      />
      {size.segments > 0 && !fits ? (
        <View style={styles.tooMuch}>
          <Notice kind="red" text={selectionLabel(size, sources.limits)} />
        </View>
      ) : null}
      {sources.segments.map((line) =>
        line.selectable ? (
          <Tick
            key={line.segmentId}
            label={segmentLine(line)}
            on={chosen.includes(line.segmentId)}
            onChange={(on) => choose(on ? [...chosen, line.segmentId] : chosen.filter((id) => id !== line.segmentId))}
          />
        ) : (
          <Text key={line.segmentId} style={styles.unusable}>
            {unselectableLabel(line)}
          </Text>
        ),
      )}
      {sources.nextOffset !== undefined ? (
        <View style={styles.after}>
          <Button label="Show more lines" busy={linesState === "loading"} busyLabel="Loading…" onPress={more} />
        </View>
      ) : null}
    </>
  );
}

type DraftProps = {
  state: RecapState;
  edit: RecapEdit;
  problemAt: (at: string) => string | undefined;
  name: (id: string) => string;
};

/** Step 2: the draft of the AI, line by line. */
function Draft({ state, edit, problemAt, name }: DraftProps) {
  const { work } = useWorkspace();
  const { recap, preview, change, changeStep } = state;
  const [adding, setAdding] = useState(false);
  if (!recap) return null;
  const able = (work?.people ?? [])
    .filter(({ id }) => recap.eligibleUserIds.includes(id))
    .map(({ id, name: full }) => ({ id, name: id === recap.createdBy ? `${full} (you)` : full }));
  const blocked = preview?.blockedUserIds ?? [];
  return (
    <>
      {blocked.length ? (
        <View style={styles.tooMuch}>
          <Notice
            kind="red"
            text={`${blocked.map(name).join(", ")} did not take part, so they cannot read the recap or get a step. Choose somebody else.`}
          />
        </View>
      ) : null}
      <SectionTitle title="What we agreed" />
      <View style={styles.form}>
        {edit.summary.map((point, i) => (
          <View key={i} style={styles.entry}>
            <Field
              label={`Point ${i + 1}`}
              multiline
              maxLength={2000}
              value={point.text}
              help={point.uncertain ? "The AI is not sure about this one." : undefined}
              testID={`recap-point-${i + 1}`}
              onChangeText={(words) => change({ summary: edit.summary.map((one, n) => (n === i ? { ...one, text: words } : one)) })}
            />
            <SourceLines of={`point ${i + 1}`} ids={point.segmentIds} sources={recap.sources} />
            <TextButton
              label="Remove"
              spokenLabel={`Remove point ${i + 1}`}
              style={styles.start}
              onPress={() => change({ summary: edit.summary.filter((_, n) => n !== i) })}
            />
          </View>
        ))}
        {problemAt("points") ? <Notice kind="red" text={problemAt("points") ?? ""} /> : null}
      </View>

      <SectionTitle title="Next steps" />
      <View style={styles.form}>
        {edit.actions.map((step, i) => (
          <View key={i} style={styles.entry}>
            <Text accessibilityRole="header" style={styles.step}>{`Step ${i + 1}`}</Text>
            <Field
              label="Title"
              accessibilityLabel={`Title of step ${i + 1}`}
              required
              maxLength={240}
              value={step.title}
              error={problemAt(`title:${i}`)}
              testID={`recap-step-title-${i + 1}`}
              onChangeText={(title) => changeStep(i, { title })}
            />
            <Field
              label="Text"
              accessibilityLabel={`Text of step ${i + 1}`}
              multiline
              maxLength={4000}
              value={step.description}
              onChangeText={(description) => changeStep(i, { description })}
            />
            <PersonPicker
              label="Who"
              required
              people={able}
              value={step.ownerId ? [step.ownerId] : []}
              error={problemAt(`who:${i}`)}
              onChange={([ownerId = ""]) => changeStep(i, { ownerId })}
            />
            <View>
              <DateChoice
                label="By when"
                timeZone={work?.company.timezone ?? "UTC"}
                value={step.dueDate}
                onChange={(dueDate) => changeStep(i, { dueDate })}
              />
              {step.dueDate ? (
                <TextButton
                  label="No date"
                  spokenLabel={`Take the date away from step ${i + 1}`}
                  style={styles.start}
                  onPress={() => changeStep(i, { dueDate: "" })}
                />
              ) : null}
            </View>
            <PersonPicker
              label="Reviewer"
              people={able}
              none="No reviewer"
              value={step.reviewerId ? [step.reviewerId] : []}
              onChange={([reviewerId = ""]) => changeStep(i, { reviewerId })}
            />
            <NamedField
              label="Department"
              all="No department"
              icon={icons.people}
              rows={work?.departments ?? []}
              value={step.departmentId}
              onChange={(departmentId) => changeStep(i, { departmentId })}
            />
            <View style={styles.group}>
              <View aria-hidden>
                <Text style={styles.label}>Priority</Text>
              </View>
              <ChoiceSwitch
                label={`Priority of step ${i + 1}`}
                options={PRIORITIES}
                value={step.priority}
                onChange={(priority) => changeStep(i, { priority })}
              />
            </View>
            <SourceLines of={`step ${i + 1}`} ids={step.segmentIds} sources={recap.sources} />
            <TextButton
              label="Remove"
              spokenLabel={`Remove step ${i + 1}`}
              style={styles.start}
              onPress={() => change({ actions: edit.actions.filter((_, n) => n !== i) })}
            />
          </View>
        ))}
        {edit.actions.length < MAX_STEPS ? (
          <Button label="Add next step" icon={icons.add} testID="recap-add-step" style={styles.start} onPress={() => setAdding(true)} />
        ) : null}
      </View>

      <SectionTitle title="Who can read it" />
      <View style={styles.form}>
        <PersonPicker
          label="People"
          multiple
          people={able.filter(({ id }) => id !== recap.createdBy)}
          value={edit.recipientIds}
          placeholder="Only you"
          help="Only people who took part are in the list. Company admins can open an approved recap too, but not of a call between two people."
          error={problemAt("readers")}
          onChange={(recipientIds) => change({ recipientIds })}
        />
      </View>
      <AddStepSheet
        open={adding}
        state={state}
        onClose={() => setAdding(false)}
      />
    </>
  );
}

/** A step of the person also needs the words of the meeting that it comes from. */
function AddStepSheet({ open, state, onClose }: { open: boolean; state: RecapState; onClose: () => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const [asked, setAsked] = useState(false);
  const close = () => {
    setIds([]);
    setAsked(false);
    onClose();
  };
  return (
    <Sheet
      open={open}
      title="Where does it come from?"
      onClose={close}
      error={asked && !ids.length ? "Choose at least one line." : undefined}
      actions={
        <>
          <Button label="Go back" icon={icons.back} onPress={close} />
          <Button
            kind="primary"
            label="Add step"
            icon={icons.add}
            testID="recap-add-step-confirm"
            onPress={() => {
              if (!ids.length) return setAsked(true);
              state.addStep(ids);
              close();
            }}
          />
        </>
      }
    >
      {state.recap?.sources.map((line) => (
        <Tick
          key={line.segmentId}
          label={segmentLine(line)}
          on={ids.includes(line.segmentId)}
          onChange={(on) => setIds(on ? [...ids, line.segmentId] : ids.filter((id) => id !== line.segmentId))}
        />
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  notices: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  tooMuch: { paddingHorizontal: space.lg, paddingBottom: space.md },
  intro: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingTop: space.md },
  unusable: {
    ...text.meta,
    color: color.sub,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  after: { paddingHorizontal: space.lg, paddingTop: space.lg, alignItems: "flex-start" },
  form: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.block },
  entry: { gap: space.wide },
  group: { gap: space.sm },
  label: { ...text.label, color: color.ink },
  step: { ...text.rowTitle, color: color.ink },
  start: { alignSelf: "flex-start" },
  end: { height: space.lg },
});
