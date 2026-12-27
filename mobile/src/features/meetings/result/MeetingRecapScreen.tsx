// M9-T15.2 (MeetingRecap, G-MEET-C30, G-MEET-C31): what we agreed, the next steps, the recording and the transcript of a
// meeting that is over. A call without a meeting has the same page.
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { captionTime } from "../../../../../shared/communication/callCaptions";
import {
  recordingDaysLeft,
  recordingFailureText,
  recordingKeptText,
  recordingLengthText,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import type { Recap, RecapItem } from "../../../../../shared/communication/meetingRecap";
import { recordingPlayUri } from "../../../callRecordingClient";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { border, color, radius, size, space, stroke, text } from "../../../ui/theme";
import { VideoPlayer } from "../../../ui/VideoPlayer";
import { NamedField } from "../../reports/NamedField";
import { notAvailableText } from "../../shell/accessRule";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useOnReturn } from "../list/useOnReturn";
import { useMeeting } from "../useMeeting";
import { deviceTimeZone } from "../useMeetingCalendar";
import { MeetingTranscriptSheet } from "./MeetingTranscriptSheet";
import { RecapTaskSheet } from "./RecapTaskSheet";
import { RecapWordsSheet } from "./RecapWordsSheet";
import { canWriteRecap, endedWords, noRecapText, recapNotice, recapSecond, recapTitle, stepSecond, todayIn } from "./recapWords";
import { useMeetingFiles } from "./useMeetingFiles";
import { useRecap, type RecapState } from "./useRecap";
import { useMeetingNames } from "../useCompanyPeople";

const PAGE = "/meeting/recap";
const PARTS = ["First part", "Second part", "Third part", "Fourth part"];
const nothing = "This is not available any more";

export type MeetingRecapScreenProps = {
  meetingId?: string; // with the date of the meeting: its title, its people and its parts
  occurrenceId?: string;
  call?: string; // only a call, from a chat or a transcript
  conversationId?: string; // the chat of that call
};

export function MeetingRecapScreen({ meetingId, occurrenceId = "", call = "", conversationId = "" }: MeetingRecapScreenProps) {
  if (meetingId)
    return <OfMeeting key={`${meetingId} ${occurrenceId}`} meetingId={meetingId} occurrenceId={occurrenceId} call={call} />;
  if (!call)
    return (
      <PageFrame page={PAGE} title="After the meeting">
        <ScreenState icon={icons.meetings} title={nothing} detail="Open the meeting again from the list." />
      </PageFrame>
    );
  return <OfCall key={call} call={call} title="After the call" conversationId={conversationId} occurrenceId="" />;
}

function OfMeeting({ meetingId, occurrenceId, call }: { meetingId: string; occurrenceId: string; call: string }) {
  const { company, work, foreground } = useWorkspace();
  const { meeting, occurrence, refused, problem, load } = useMeeting({
    company,
    meetingId,
    occurrenceId,
    fallbackZone: work?.company.timezone ?? "UTC",
    foreground,
  });
  const [chosen, setChosen] = useState(call);
  const [now] = useState(() => Date.now());
  const calls = occurrence?.callIds?.length ? occurrence.callIds : occurrence?.callId ? [occurrence.callId] : [];
  const open = calls.includes(chosen) ? chosen : calls[0];

  if (!meeting || !open)
    return (
      <PageFrame page={PAGE} title={meeting?.title || "After the meeting"}>
        {refused ? (
          <ScreenState icon={icons.lock} title={nothing} detail="You may have been taken out of this meeting." />
        ) : meeting ? (
          <ScreenState icon={icons.meetings} title="Nobody joined" detail="There is no recap, because nobody was in this meeting." />
        ) : problem ? (
          <ScreenState
            icon={icons.failed}
            title="The meeting did not load"
            detail="Check your connection, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: () => void load() }}
          />
        ) : (
          <Loading label="Loading the meeting" />
        )}
      </PageFrame>
    );
  const names = calls.map((id, i) => ({ id, name: PARTS[i] ?? `Part ${i + 1}` }));
  return (
    <OfCall
      key={open}
      call={open}
      title={meeting.title || "After the meeting"}
      subtitle={occurrence ? endedWords(occurrence, meeting.invitees.length, now) : undefined}
      conversationId={meeting.conversationId}
      occurrenceId={occurrenceId}
      parts={
        calls.length < 2 ? null : (
          <View style={styles.parts}>
            {calls.length <= PARTS.length ? (
              <ChoiceSwitch
                label="Part of the meeting"
                options={names.map(({ id, name }) => ({ value: id, label: name }))}
                value={open}
                onChange={setChosen}
              />
            ) : (
              <NamedField label="Part of the meeting" icon={icons.meetings} rows={names} value={open} onChange={setChosen} />
            )}
          </View>
        )
      }
    />
  );
}

type OfCallProps = {
  call: string;
  title: string;
  subtitle?: string;
  conversationId: string;
  occurrenceId: string;
  parts?: ReactNode;
};
// The last approved one is the result. While there is none, a person sees the own draft
const pickRecap = (recaps: readonly Recap[]) => (recaps.find(({ state }) => state === "approved") ?? recaps[0])?.id ?? "";

function OfCall({ call, title, subtitle, conversationId, occurrenceId, parts }: OfCallProps) {
  const w = useWorkspace();
  const { company, foreground, work } = w;
  const say = useMessage();
  const [now] = useState(() => Date.now());
  const zone = deviceTimeZone(work?.company.timezone ?? "UTC");
  const state = useRecap({ company, call, foreground, pick: pickRecap });
  const files = useMeetingFiles({ company, conversationId, callId: call, occurrenceId });
  const [sheet, setSheet] = useState<"more" | "words" | "withdraw" | "transcript" | null>(null);
  const [step, setStep] = useState("");
  const [playing, setPlaying] = useState("");
  useOnReturn(() => {
    void state.load();
    void files.load();
  });

  const { recap, sources, status } = state;
  const nameOf = useMeetingNames();
  const name = (id: string) => nameOf(id) ?? "Company member";
  const others = state.recaps.filter(({ id }) => id !== recap?.id);
  const canWrite = canWriteRecap(sources);
  const played = files.recordings.find((one) => one.id === playing && one.canPlay);
  const hasFiles = !!files.recordings.length || !!files.transcript;
  const hasWords = !!recap && recap.state === "approved";
  const hasMore = hasWords || others.length > 0;

  const write = (id = "") =>
    router.push({
      pathname: PAGE,
      params: { company, call, chat: conversationId, view: "edit", ...(id ? { recap: id } : {}) },
    });
  const openChat = () => {
    w.select(conversationId);
    router.push({ pathname: "/chat/[id]", params: { id: conversationId, company } });
  };
  async function makeTask() {
    const linked = state.task?.preview.outcome === "existing";
    if (await state.makeTask()) say({ kind: "done", title: linked ? "Task linked" : "Task made" });
  }
  async function withdraw() {
    if (!(await state.discard())) return;
    setSheet(null);
    say({ kind: "done", title: "Recap withdrawn", detail: "Nobody can read it any more." });
    void state.load();
  }

  const editButton =
    recap?.mine && recap.state === "draft" ? (
      <Button kind="primary" label="Edit recap" icon={icons.edit} testID="recap-edit" onPress={() => write(recap.id)} />
    ) : canWrite && (!recap || (recap.mine && recap.state !== "generating")) ? (
      <Button
        kind="primary"
        label={recap ? "New recap" : "Write a recap"}
        icon={icons.edit}
        testID="recap-write"
        onPress={() => write()}
      />
    ) : null;
  const why =
    status === "refused"
      ? notAvailableText
      : status === "none"
        ? "There is no recap or transcript here for you."
        : sources && !recap
          ? noRecapText(sources)
          : "";

  return (
    <PageFrame
      page={PAGE}
      title={title}
      subtitle={subtitle}
      actions={
        hasMore
          ? [{ icon: icons.moreActions, label: "More", testID: "recap-more", onPress: () => setSheet("more") }]
          : undefined
      }
      strip={
        conversationId || editButton ? (
          <ActionStrip aboveTabs>
            {conversationId ? <Button label="Open chat" icon={icons.chat} testID="recap-chat" onPress={openChat} /> : null}
            {editButton}
          </ActionStrip>
        ) : undefined
      }
    >
      {parts}
      {status === "loading" ? (
        <Loading label="Loading the recap" />
      ) : status === "failed" ? (
        <ScreenState
          icon={icons.failed}
          title="The recap did not load"
          detail="Check your connection, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void state.load() }}
        />
      ) : (
        <>
          <Notices state={state} />
          {hasWords ? (
            <Result
              state={state}
              recap={recap}
              name={name}
              today={todayIn(zone, now)}
              onStep={(id) => {
                setStep(id);
                setSheet("words");
              }}
              onTask={(id) => router.push({ pathname: "/task/[id]", params: { id, company } })}
            />
          ) : why && !hasFiles ? (
            <ScreenState icon={status === "refused" ? icons.lock : icons.document} title="No recap" detail={why} />
          ) : why ? (
            <View style={styles.notices}>
              <Notice text={why} />
            </View>
          ) : null}
        </>
      )}
      {hasFiles || files.failed ? (
        <>
          <SectionTitle title="From this meeting" />
          {files.recordings.map((one, i) => (
            <RecordingRow key={one.id} recording={one} first={i === 0} now={now} onPlay={() => setPlaying(one.id)} />
          ))}
          {files.transcript ? (
            <ListRow
              first={!files.recordings.length}
              lead={<IconBox icon={icons.document} box={size.fileBox} />}
              title="Transcript"
              second={files.transcript.complete ? "Written from captions" : "Written from captions, not finished yet"}
              trail="Open"
              spokenLabel="Open the transcript, written from captions"
              testID="recap-transcript"
              onPress={() => setSheet("transcript")}
            />
          ) : null}
          {files.failed ? (
            <View style={styles.notices}>
              <Notice
                kind="red"
                text="The recording and the transcript did not load."
                action={{ label: "Try again", spokenLabel: "Try again. Load the recording", onPress: () => void files.load() }}
              />
            </View>
          ) : null}
        </>
      ) : null}
      <View style={styles.end} />

      <Sheet open={sheet === "more" && foreground} title="More" onClose={() => setSheet(null)}>
        {hasWords ? (
          <MenuRow
            icon={icons.document}
            label="What was said"
            detail="The words of the transcript behind each point"
            testID="recap-words"
            onPress={() => {
              setStep("");
              setSheet("words");
            }}
          />
        ) : null}
        {hasWords && !recap.mine && canWrite ? (
          <MenuRow icon={icons.edit} label="Write your own recap" onPress={() => { setSheet(null); write(); }} />
        ) : null}
        {hasWords && recap.mine ? (
          <MenuRow
            icon={icons.undo}
            label="Withdraw recap"
            detail={
              recap.recipientIds.length ? `Now it is shared with ${recap.recipientIds.map(name).join(", ")}` : "It is shared with nobody"
            }
            danger
            testID="recap-withdraw"
            onPress={() => {
              state.clearProblem();
              setSheet("withdraw");
            }}
          />
        ) : null}
        {others.length ? (
          <>
            <SectionTitle title="Other recaps" />
            {others.map((one, i) => (
              <ListRow
                key={one.id}
                first={i === 0}
                title={recapTitle(one)}
                second={recapSecond(one, name, zone, now)}
                testID="recap-other"
                onPress={() => {
                  setSheet(null);
                  void state.open(one.id);
                }}
              />
            ))}
          </>
        ) : null}
      </Sheet>
      <ConfirmSheet
        open={sheet === "withdraw" && foreground}
        title="Withdraw this recap?"
        detail="Nobody can read it any more. Tasks that were made from it stay."
        confirmLabel="Withdraw recap"
        confirmIcon={icons.undo}
        danger
        final
        busy={state.working === "discard"}
        busyLabel="Withdrawing…"
        error={state.problem || undefined}
        onConfirm={() => void withdraw()}
        onClose={() => setSheet(null)}
      />
      <RecapWordsSheet
        open={sheet === "words" && foreground && hasWords}
        recap={recap}
        item={step || undefined}
        onClose={() => setSheet(null)}
      />
      <RecapTaskSheet state={state} visible={foreground} name={name} today={todayIn(zone, now)} onConfirm={() => void makeTask()} />
      <MeetingTranscriptSheet
        open={sheet === "transcript" && foreground && !!files.transcript}
        company={company}
        id={files.transcript?.id ?? ""}
        onClose={() => setSheet(null)}
      />
      <Sheet open={!!played && foreground} title="Recording" onClose={() => setPlaying("")}>
        <View style={styles.player}>
          {played && foreground ? (
            <VideoPlayer
              uri={recordingPlayUri(company, played.id)}
              headers={{ Authorization: `Bearer ${client.token}` }}
              name={`Recording of ${title}`}
              autoPlay
            />
          ) : null}
        </View>
      </Sheet>
    </PageFrame>
  );
}

/** The state of the recap, and what went wrong with it. */
function Notices({ state: { recap, problem, status, task, load } }: { state: RecapState }) {
  const about = recap ? recapNotice(recap) : null;
  const stuck = !!recap?.mine && recap.state === "approved" && !recap.canCreateTasks && recap.items.some(({ task: one }) => one.state === "none");
  const wrong = task || status !== "ready" ? "" : problem;
  if (!about && !stuck && !wrong) return null;
  return (
    <View style={styles.notices}>
      {wrong ? <Notice kind="red" text={wrong} action={{ label: "Load it again", onPress: () => void load() }} /> : null}
      {about ? <Notice {...about} icon={recap?.state === "generating" ? icons.working : undefined} /> : null}
      {stuck ? <Notice text="This recap cannot make tasks any more. Write a new one for that." /> : null}
      {recap?.tasks.map((one, i) =>
        one.state === "available" ? <Text key={one.id} style={styles.kept}>{`Task made from it: ${one.title}`}</Text>
        : one.state === "unavailable" ? <Text key={i} style={styles.kept}>A task was made from it that you cannot open.</Text>
        : null,
      )}
    </View>
  );
}

type ResultProps = {
  state: RecapState;
  recap: Recap;
  name: (id: string) => string;
  today: string;
  onStep: (id: string) => void;
  onTask: (id: string) => void;
};
function Result({ state, recap, name, today, onStep, onTask }: ResultProps) {
  const Check = icons.check;
  const [asked, setAsked] = useState("");
  const buttonOf = (item: RecapItem) => {
    const { task } = item;
    if (task.state === "available")
      return <Button label="Open task" spokenLabel={`Open the task: ${task.title}`} testID="recap-open-task" onPress={() => onTask(task.id)} />;
    if (task.state !== "none" || !recap.canCreateTasks) return undefined;
    return (
      <Button
        label="Make task"
        spokenLabel={`Make a task: ${item.title}`}
        busy={state.working === "checkTask" && asked === item.id}
        busyLabel="Checking…"
        testID="recap-make-task"
        onPress={() => {
          setAsked(item.id);
          void state.checkTask(item);
        }}
      />
    );
  };
  return (
    <>
      {recap.summary.length ? (
        <>
          <SectionTitle title="What we agreed" />
          <View style={styles.points}>
            {recap.summary.map((point, i) => (
              <View key={i} style={styles.point}>
                <Check size={size.fieldIcon} color={color.sub} strokeWidth={stroke.strong} />
                <Text style={styles.pointText}>{point.text}</Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
      {recap.items.length ? (
        <>
          <SectionTitle title="Next steps" />
          {recap.items.map((item, i) => (
            <ListRow
              key={item.id}
              first={i === 0}
              title={item.title}
              second={[
                stepSecond(item, name, today),
                item.task.state === "unavailable" ? "A task exists that you cannot open." : "",
              ].filter(Boolean).join(". ")}
              end={buttonOf(item)}
              testID="recap-step"
              onPress={() => onStep(item.id)}
            />
          ))}
        </>
      ) : null}
    </>
  );
}

function RecordingRow({ recording, first, now, onPlay }: { recording: CallRecordingView; first: boolean; now: number; onPlay: () => void }) {
  const Play = recording.canPlay ? icons.play : icons.record;
  const days = recordingDaysLeft(recording, now);
  const second = recording.canPlay
    ? [
        recordingLengthText(recording),
        days === null ? "" : `kept for ${days} ${days === 1 ? "day" : "days"}`,
        recordingKeptText(recording),
      ].filter(Boolean).join(", ")
    : recording.state === "failed"
      ? recordingFailureText(recording.reason)
      : recording.state === "ready"
        ? "You cannot play it"
        : "It is being prepared";
  return (
    <ListRow
      first={first}
      lead={
        <View style={styles.play}>
          <Play size={size.icon} color={color.white} strokeWidth={stroke.icon} />
        </View>
      }
      title="Recording"
      second={
        <View style={styles.recording}>
          {recording.canPlay ? <View style={styles.bar} /> : null}
          <Text style={styles.second}>{second}</Text>
        </View>
      }
      trail={recording.canPlay && recording.durationMs ? <Text style={styles.second}>{captionTime(recording.durationMs)}</Text> : <View />}
      spokenLabel={recording.canPlay ? `Play recording, ${second}` : `Recording, ${second}`}
      testID="recap-recording"
      onPress={recording.canPlay ? onPlay : undefined}
    />
  );
}

const styles = StyleSheet.create({
  parts: { paddingHorizontal: space.lg, paddingTop: space.lg },
  notices: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  kept: { ...text.note, color: color.sub },
  points: {
    paddingVertical: space.wide,
    paddingHorizontal: space.lg,
    gap: space.md,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  point: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  pointText: { ...text.body, color: color.ink, flex: 1 },
  play: {
    width: size.fileBox,
    height: size.fileBox,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.ink,
  },
  recording: { flex: 1, gap: space.xs },
  bar: { height: space.sm, borderRadius: radius.bubbleCorner, backgroundColor: color.soft },
  second: { ...text.meta, color: color.sub },
  player: { paddingHorizontal: space.lg, paddingBottom: space.xl },
  end: { height: space.lg },
});
