// Every page of a running meeting, by the name of its drawing in docs/mobile-design/screens. Below them the states
// without a drawing.
import { StyleSheet, View } from "react-native";
import type { ReactNode } from "react";
import type { AppMessage } from "../../ui/Message";
import { icons } from "../../ui/icons";
import { color, space } from "../../ui/theme";
import { LeaveCallSheet } from "../calls/group/LeaveCallSheet";
import { CaptionBand } from "../calls/sheets/CaptionBand";
import { RecordingLine } from "../calls/sheets/CallSigns";
import type { RecordingTools } from "../calls/sheets/useCallRecording";
import { RecordingNoticeSheet } from "../calls/sheets/RecordingNoticeSheet";
import type { MeetingMinutes } from "../../../../shared/communication/meetingMinutes";
import { MinutesNoticeSheet } from "../meetings/minutes/MinutesNoticeSheet";
import { MinutesRow } from "../meetings/minutes/MinutesRow";
import { MinutesStatus } from "../meetings/minutes/MinutesStatus";
import { MinutesTool, StopMinutesSheet } from "../meetings/minutes/MinutesTool";
import type { useLobby } from "../meetings/useLobby";
import { OwnPicture } from "../meetings/before/OwnPicture";
import { WaitingPart } from "../meetings/before/WaitingPart";
import { MeetingPeopleSheet } from "../meetings/room/MeetingPeopleSheet";
import { MuteAllSheet } from "../meetings/room/MuteAllSheet";
import { hostActions, PersonActionsSheet } from "../meetings/room/PersonActionsSheet";
import { PresentQuestion } from "../meetings/room/PresentQuestion";
import { WhoPresentsSheet } from "../meetings/room/WhoPresentsSheet";
import { WhoWaitsSheet } from "../meetings/room/WhoWaitsSheet";
import { LeaveWithNotesSheet } from "../meetings/tools/LeaveWithNotesSheet";
import { MeetingChatScreen } from "../meetings/tools/MeetingChatScreen";
import { MeetingNotesSheet } from "../meetings/tools/MeetingNotesSheet";
import { MeetingPollsSheet } from "../meetings/tools/MeetingPollsSheet";
import { MeetingToolsSheet, type MeetingToolsSheetProps } from "../meetings/tools/MeetingToolsSheet";
import { createNoteDraft } from "../meetings/tools/noteDraft";
import { CAPTIONS, FOUR, RECORDING, SIX, WAITING, asking, lobby, meetingLive, moderation, rows, tile, me, type LiveLook } from "./callExamples";
import { MeetingExample, Say, type MeetingExampleProps } from "./CallPages";
import type { Example, Examples } from "./callScreens";
import { aditi, ananya, longPerson, nothing } from "./examples";

const styles = StyleSheet.create({
  chat: { flex: 1, backgroundColor: color.page },
  before: { flex: 1, backgroundColor: color.page, gap: space.lg, paddingTop: space.xxl * 2, paddingHorizontal: space.lg },
  after: { flex: 1, backgroundColor: color.page, paddingTop: space.xxl * 2 },
  band: { marginHorizontal: space.md, marginTop: space.sm },
});

const meeting = (props: Partial<MeetingExampleProps> = {}): Example => ({ draw: () => <MeetingExample tiles={FOUR} {...props} /> });
const TWO = [tile(aditi, { video: true, speaking: true }), tile(me, { you: true, video: true })];
const one = (props: Partial<MeetingExampleProps> = {}) => meeting({ title: aditi.name, tiles: TWO, camera: true, ...props });
const two = WAITING.map(({ id }) => id);
const sheet = (children: ReactNode, more: Partial<MeetingExampleProps> = {}) => meeting({ waiting: two, children, ...more });
const said = (message: AppMessage) => meeting({ children: <Say message={message} /> });
// The top part of the page before a meeting. The whole page asks the phone and the server, so it is not here.
const before = (part: ReactNode): Example => ({ draw: () => <View style={styles.before}>{part}</View> });
const done = async () => true;

const tools = (props: Partial<MeetingToolsSheetProps> = {}) => (
  <MeetingToolsSheet open onClose={nothing} live={meetingLive()} onPeople={nothing} onChat={nothing} onNotes={nothing} onPolls={nothing} {...props} />
);
const chat = (look: LiveLook, onGroupChat?: () => void): Example => ({
  draw: () => (
    <View style={styles.chat}>
      <MeetingChatScreen live={meetingLive(look)} title="Podium drawings review" onBack={nothing} onGroupChat={onGroupChat} />
    </View>
  ),
});
const people = (host: boolean, room: ReturnType<typeof useLobby>) => (
  <MeetingPeopleSheet
    open
    onClose={nothing}
    rows={rows}
    lobby={room}
    moderation={moderation(host)}
    nameOf={() => ""}
    canOpen={(row) => !row.you}
    onPerson={nothing}
    onLetBackIn={nothing}
    onMuteAll={nothing}
    onAllowMicrophones={nothing}
    onWhoWaits={nothing}
    onTakeOver={nothing}
    busy=""
  />
);
const notes = (words: string) => {
  const draft = createNoteDraft();
  draft.write(words);
  return draft;
};
const written = notes("Check level 4 before Monday.\nAsk Neha about the safety screens.");

export const MEETING_SCREENS: Examples = {
  ActiveCall: meeting({ waiting: two }),
  MeetSix: meeting({ tiles: SIX, camera: true }),
  MeetOne: one(),
  MeetingPeople: sheet(people(true, lobby(WAITING))),
  MeetGroupMe: meeting({ presents: "me", waiting: two }),
  MeetGroupShare: meeting({ presents: ananya, waiting: two, camera: true }),
  MeetOneMe: one({ presents: "me" }),
  MeetOneShare: one({ presents: aditi }),
  WhoPresents: sheet(<WhoPresentsSheet open onClose={nothing} onMyScreen={nothing} people={rows.slice(0, 3)} onAsk={nothing} asking="" />),
  MeetingTools: sheet(
    tools({
      onCaptions: nothing,
      recording: { running: false, onPress: nothing },
      onInvite: nothing,
      onShareLink: nothing,
      onSmallGroups: nothing,
      onAskToPresent: nothing,
    }),
  ),
  ChatInCall: chat({}, nothing),
  RecordingConsent: sheet(<RecordingNoticeSheet meeting view={RECORDING} onOk={nothing} onLeave={nothing} />),
  HostKnock: meeting({ asking: asking() }),
  HostKnockOne: one({ asking: asking() }),
  HostKnockShare: meeting({ presents: "me", asking: asking({ requests: 2 }) }),
  HostApproving: said({ kind: "working", title: "Kiran is joining", detail: "You approved the request." }),
  HostApproved: said({ kind: "done", title: "Kiran joined", detail: "Guest, microphone off." }),
  HostRejected: said({
    kind: "refused",
    title: "Kiran was not let in",
    detail: "Kiran can ask one more time.",
    action: { label: "Undo", onPress: nothing },
  }),
};

const sign = <RecordingLine recording={{ recording: true, view: RECORDING } as RecordingTools} />;
const minutes = (more: Partial<MeetingMinutes> = {}): MeetingMinutes => ({
  state: "listening",
  reason: "",
  recapId: "",
  transcriptId: "",
  summary: true,
  checked: false,
  pending: 0,
  gaps: 0,
  startedAt: "",
  endedAt: "",
  canControl: true,
  retentionDays: 90,
  ...more,
});
const minutesSign = (recording: boolean) => (
  <RecordingLine recording={{ recording, view: recording ? RECORDING : null } as RecordingTools} minutes={minutes()} />
);
const minutesTool = (more: Partial<MeetingMinutes> = {}) =>
  sheet(tools({ children: <MinutesTool minutes={minutes(more)} busy="" onStop={nothing} onStart={nothing} /> }), { banner: minutesSign(false) });
const idle = { busy: "", problem: "", retry: done } as const;
/** As the page of the meeting and its result tell it: the row above, the words below. */
const after = (more: Partial<MeetingMinutes>, alone = false): Example => ({
  draw: () => (
    <View style={styles.after}>
      <MinutesRow first tools={{ minutes: minutes(more), ...idle }} onOpen={nothing} />
      <MinutesStatus minutes={minutes(more)} tools={idle} alone={alone} />
    </View>
  ),
});
const person = (at: number) => (
  <PersonActionsSheet
    row={rows[at]}
    actions={hostActions(rows[at], moderation().me, "rohan")}
    onClose={nothing}
    onAction={done}
    onPin={nothing}
    onMessage={nothing}
    busy=""
  />
);

export const MEETING_STATES: Examples = {
  "Join-camera-off": before(<OwnPicture person={me} camera={false} title="Your camera is off" detail="Turn it on to check how you look." />),
  "Join-waiting": before(
    <WaitingPart icon={icons.approval} title="Waiting for Rohan to let you in" detail="The host can see that you are asking. Keep this page open." moving />,
  ),
  "Join-rejected": before(<WaitingPart icon={icons.rejectPerson} title="The host did not let you in" detail="You can ask again." />),
  "Meeting-hand-and-recording": meeting({ hands: ["ananya"], banner: sign }),
  "Meeting-captions": meeting({ captions: <CaptionBand live lines={CAPTIONS} style={styles.band} /> }),
  "Minutes-sign": meeting({ banner: minutesSign(false) }),
  "Minutes-and-recording": meeting({ banner: minutesSign(true) }),
  "Minutes-notice": sheet(<MinutesNoticeSheet minutes={minutes()} onOk={nothing} onLeave={nothing} />, { banner: minutesSign(false) }),
  "Minutes-tool-host": minutesTool(),
  "Minutes-tool-stopped": minutesTool({ state: "off", reason: "meeting_switch" }),
  "Minutes-tool-person": minutesTool({ canControl: false }),
  "Minutes-stop": sheet(<StopMinutesSheet open busy={false} error="" onStop={nothing} onClose={nothing} />),
  "Minutes-writing": after({ state: "writing" }, true),
  "Minutes-ready": after({ state: "ready", recapId: "r", transcriptId: "t" }),
  "Minutes-record-only": after({ state: "ready", transcriptId: "t", summary: false, gaps: 2 }),
  "Minutes-failed": after({ state: "failed", reason: "speech" }),
  "Minutes-none": after({ state: "none", reason: "nobody_spoke" }, true),
  "Meeting-long-name": meeting({ tiles: [tile(longPerson, { video: true, speaking: true }), ...FOUR.slice(1)] }),
  "People-no-right": sheet(people(false, lobby([], false))),
  "Person-host": sheet(person(0)),
  "Mute-all": sheet(<MuteAllSheet onClose={nothing} onMute={nothing} busy={false} />),
  "Who-waits": sheet(<WhoWaitsSheet lobby={lobby(WAITING)} onClose={nothing} />),
  "Meeting-leave": sheet(<LeaveCallSheet open meeting onClose={nothing} onLeave={nothing} onEnd={nothing} />),
  "Present-instead": sheet(<PresentQuestion why="instead" presenter="Ananya" onPresent={nothing} onClose={nothing} />),
  "Present-asked": sheet(<PresentQuestion why="asked" presenter="" onPresent={nothing} onClose={nothing} />),
  "Who-presents-no-right": sheet(<WhoPresentsSheet open onClose={nothing} onMyScreen={nothing} people={[]} onAsk={nothing} asking="" />),
  "Tools-no-rights": sheet(tools({ live: meetingLive({ host: false }) })),
  "Chat-empty": chat({ empty: true }),
  "Chat-failed": chat({ problem: "The message was not sent. Try again." }, nothing),
  Notes: sheet(<MeetingNotesSheet open draft={written} onClose={nothing} />),
  "Notes-leave": sheet(<LeaveWithNotesSheet open draft={written} onLeave={nothing} onClose={nothing} />),
  Polls: sheet(<MeetingPollsSheet open live={meetingLive()} onClose={nothing} />),
  "Polls-empty": sheet(<MeetingPollsSheet open live={meetingLive({ empty: true })} onClose={nothing} />),
  "Knock-more-people": meeting({ asking: asking({ company: "Podium Works" }, {}, [WAITING[1]]) }),
  "Knock-full": meeting({ asking: asking({}, { problem: { key: "kiran:1", text: "The meeting is full. Add seats to let Kiran in.", next: "seats" } }) }),
  "Knock-captions": meeting({ asking: asking({}, { problem: { key: "kiran:1", text: "Captions are on. Turn them off to let Kiran in.", next: "captions" } }) }),
};
