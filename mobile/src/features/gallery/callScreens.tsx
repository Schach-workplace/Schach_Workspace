// Every page of a call, by the name of its drawing in docs/mobile-design/screens. Below them the states without a drawing.
import type { ReactNode } from "react";
import { View } from "react-native";
import { icons } from "../../ui/icons";
import type { Person } from "../../ui/Avatar";
import { CallPeopleSheet } from "../calls/group/CallPeopleSheet";
import type { AwayPerson, GroupTile } from "../calls/group/groupModel";
import { GroupPersonSheet } from "../calls/group/GroupPersonSheet";
import { LeaveCallSheet } from "../calls/group/LeaveCallSheet";
import { HoldToTalk } from "../calls/huddle/HoldToTalk";
import { VoiceRoomCard, type VoiceRoomCardProps } from "../calls/huddle/VoiceRoomCard";
import { ConsentSheet } from "../calls/incoming/ConsentSheet";
import { IncomingCallScreen, type IncomingCallScreenProps } from "../calls/incoming/IncomingCallScreen";
import { CallMiniCard, type CallMiniCardProps } from "../calls/mini/CallMiniCard";
import { CallReturnLine } from "../calls/mini/CallReturnLine";
import { CallBlockedScreen } from "../calls/one/CallBlockedScreen";
import { CallEndedScreen, type CallEndedScreenProps } from "../calls/one/CallEndedScreen";
import { CallTile } from "../calls/parts/CallTile";
import { CallToolsSheet, type CallToolsSheetProps } from "../calls/sheets/CallToolsSheet";
import { CaptionBand } from "../calls/sheets/CaptionBand";
import { RecordingLine } from "../calls/sheets/CallSigns";
import type { RecordingTools } from "../calls/sheets/useCallRecording";
import { RecordingNoticeSheet } from "../calls/sheets/RecordingNoticeSheet";
import { SoundSheet } from "../calls/sheets/SoundSheet";
import { ConversationTopBar } from "../chat/ConversationTopBar";
import { CallRow } from "../../ui/CallRow";
import { EndCall } from "../../ui/EndCall";
import { Screen } from "../../ui/Screen";
import { color, space } from "../../ui/theme";
import { CAPTIONS, CLOCK, RECORDING, SIX, live, me, neha, tile, vikram } from "./callExamples";
import { GroupCallExample, OneCallExample, RingingExample } from "./CallPages";
import { LONG_NAME, aditi, ananya, dev, kiran, longPerson, nothing } from "./examples";

/** `bare`: this page brings its own window. */
export type Example = { draw: () => ReactNode; bare?: boolean };
export type Examples = Readonly<Record<string, Example>>;

const TOWER = "Phoenix Tower, Package A";
const yes = async () => true;
const done = async () => {};
const ringing = (people: readonly Person[]): GroupTile[] => people.map((one) => tile(one, { state: "ringing" }));
const mine = (video: boolean) => tile(me, { you: true, video });
const away: AwayPerson[] = [
  { userId: "neha", name: neha.name, state: "ringing" },
  { userId: "vikram-1", name: vikram.name, state: "declined" },
];

const ended = (props: Pick<CallEndedScreenProps, "ending"> & Partial<CallEndedScreenProps>): Example => ({
  draw: () => (
    <CallEndedScreen person={aditi} talked={CLOCK} onCallAgain={nothing} onMessage={nothing} onClose={nothing} {...props} />
  ),
});
const incoming = (call: Partial<IncomingCallScreenProps["call"]>, props: Partial<IncomingCallScreenProps> = {}): Example => ({
  bare: true,
  draw: () => (
    <IncomingCallScreen
      call={{ id: "call", kind: "audio", callerName: aditi.name, conversationId: "aditi", ...call }}
      busy=""
      onAnswer={nothing}
      onDecline={nothing}
      onReply={nothing}
      {...props}
    />
  ),
});
const one = (props: Parameters<typeof OneCallExample>[0], over?: ReactNode): Example => ({
  draw: () => (
    <>
      <OneCallExample {...props} />
      {over}
    </>
  ),
});
const rings = (person: Person, more: Omit<Parameters<typeof RingingExample>[0], "person"> = {}): Example => ({
  draw: () => <RingingExample person={person} {...more} />,
});
const group = (props: Parameters<typeof GroupCallExample>[0], over?: ReactNode): Example => ({
  draw: () => (
    <>
      <GroupCallExample {...props} />
      {over}
    </>
  ),
});

export const CALL_SCREENS: Examples = {
  CallOne: one({}),
  CallMuted: one({ microphone: false }),
  CallPeerMuted: one({ other: { muted: true } }),
  CallWeak: one({ reconnecting: true }),
  CallRing: rings(aditi),
  CallRingAnanya: rings(ananya),
  CallRingDev: rings(dev),
  CallEnded: ended({ ending: "ended_by_me" }),
  CallTheyEnd: ended({ ending: "ended_by_them" }),
  CallNoAnswer: ended({ ending: "no_answer", talked: "" }),
  CallBusy: ended({ ending: "declined", talked: "" }),
  CallCut: ended({ ending: "cut" }),
  CallBlocked: { draw: () => <CallBlockedScreen name="Aditi" onCall={nothing} onMessage={nothing} onClose={nothing} /> },
  VideoRing: rings(aditi, { video: true }),
  VideoRingAnanya: rings(ananya, { video: true }),
  VideoRingDev: rings(dev, { video: true }),
  VideoMuted: one({ video: true, microphone: false }),
  VideoCamOff: one({ video: true, camera: false }),
  VideoBothOff: one({ video: true, microphone: false, camera: false }),
  VideoPeerMuted: one({ video: true, other: { video: true, muted: true } }),
  VideoPeerCamOff: one({ video: true, other: { speaking: true } }),
  VideoWeak: one({ video: true, reconnecting: true, other: { video: true } }),
  VideoCut: ended({ ending: "cut" }),
  GroupVoice: group({ title: TOWER, line: "Calling 3 people", inCall: 1, tiles: [...ringing([ananya, neha, vikram]), mine(false)] }),
  GroupVoiceMfg: group({ title: "Manufacturing", line: "Calling 2 people", inCall: 1, tiles: [...ringing([ananya, vikram]), mine(false)] }),
  GroupRing: group({ title: TOWER, line: "Calling 3 people", inCall: 1, camera: true, tiles: [...ringing([ananya, neha, vikram]), mine(true)] }),
  GroupRingMfg: group({ title: "Manufacturing", line: "Calling 2 people", inCall: 1, camera: true, tiles: [...ringing([ananya, vikram]), mine(true)] }),
  IncomingCall: incoming({}),
  IncomingVideo: incoming({ kind: "video" }),
  IncomingGroup: incoming({ kind: "video", callerName: ananya.name, conversationName: TOWER, conversationId: "tower" }),
};

const recording = (more: Partial<RecordingTools>) => more as RecordingTools;
const sign = <RecordingLine recording={recording({ recording: true, view: RECORDING })} />;
const band = <CaptionBand live lines={CAPTIONS} style={{ marginHorizontal: space.md, marginTop: space.sm }} />;
const more = (props: Partial<CallToolsSheetProps>) => <CallToolsSheet open onClose={nothing} onChat={nothing} {...props} />;
const roomState = (names: readonly string[], more: object = {}) =>
  ({
    voiceRoom: { id: "v", name: "Site office", kind: "audio", state: "open", generation: 1, version: 1 },
    session: names.length
      ? { call: { id: "c" }, roster: names.map((userId) => ({ userId, state: "media_active" })), occupied: names.length, joined: false }
      : null,
    canJoin: true,
    canManage: false,
    ...more,
  }) as unknown as VoiceRoomCardProps["state"];
const room = (state: VoiceRoomCardProps["state"]) => (
  <VoiceRoomCard
    state={state}
    me="rohan"
    nameOf={(id) => ({ aditi: "Aditi", dev: "Dev" })[id] ?? ""}
    busy={false}
    onJoin={nothing}
    onMoveHere={nothing}
  />
);
const mini = (corner: CallMiniCardProps["corner"], props: Partial<CallMiniCardProps> = {}): Example => ({
  draw: () => (
    <View style={{ flex: 1 }}>
      <Screen title="Tasks" topBar={{ onBack: nothing }}>
        <View />
      </Screen>
      <CallMiniCard
        corner={corner}
        setCorner={nothing}
        person={aditi}
        state={{ text: CLOCK, told: false }}
        microphone={{ on: true, onPress: nothing }}
        group={false}
        onOpen={nothing}
        onLeave={nothing}
        {...props}
      />
    </View>
  ),
});
const chat = (line: ReactNode, direct = true): Example => ({
  draw: () => (
    <View style={{ flex: 1, backgroundColor: color.page }}>
      <ConversationTopBar
        name={direct ? aditi.name : TOWER}
        peerId={direct ? "aditi" : undefined}
        direct={direct}
        people={6}
        offline={false}
        typists={[]}
        onBack={nothing}
        backLabel="Back"
        onDetails={nothing}
        onCall={nothing}
        onMenu={nothing}
      />
      {line}
    </View>
  ),
});
const nine = [...SIX.slice(0, 5), tile(kiran), tile({ id: "a", name: "Arjun Menon" }), tile({ id: "b", name: "Leena Das" }), SIX[5]];

export const CALL_STATES: Examples = {
  "One-peer-weak": one({ other: { weak: true } }),
  "One-long-name": one({ person: longPerson }),
  "Ring-long-name": rings(longPerson),
  "Ring-calling": rings(aditi, { calling: true }),
  "Ring-connecting": rings(aditi, { connecting: true }),
  "Ended-could-not-connect": ended({ ending: "could_not_connect", talked: "" }),
  "Ended-busy-other-call": ended({ ending: "busy", talked: "" }),
  "Ended-moved": ended({ ending: "moved" }),
  "Ended-no-right": ended({ ending: "access_ended", talked: "" }),
  "Incoming-long-group": incoming({ kind: "video", callerName: LONG_NAME, conversationName: `${TOWER}, site team and partners`, conversationId: "tower" }),
  "Incoming-connecting": incoming({}, { busy: "answer" }),
  "Incoming-failed": incoming({}, { error: "Could not answer. Check your connection, then try again.", onReply: undefined }),
  "Group-two": group({ title: "Manufacturing", line: `${CLOCK}, 2 people`, inCall: 2, camera: true, tiles: [SIX[0], SIX[5]] }),
  "Group-six": group({ title: TOWER, line: `${CLOCK}, 6 people`, inCall: 6, camera: true, tiles: SIX }),
  "Group-nine": group({ title: TOWER, line: `${CLOCK}, 9 people`, inCall: 9, camera: true, tiles: nine }),
  "Group-states": group({
    title: TOWER,
    line: `${CLOCK}, 3 people`,
    inCall: 3,
    camera: true,
    notices: [{ id: "camera-off", icon: icons.cameraOff, text: "Your camera is off. The others see your initials.", action: { label: "Turn on", onPress: nothing } }],
    tiles: [tile(aditi, { video: true, pinned: true }), tile(ananya, { weak: true, muted: true }), tile(neha, { state: "declined" }), tile(vikram, { state: "reconnecting" }), tile(longPerson, { state: "calling" }), mine(false)],
  }),
  "Group-people": group(
    { title: TOWER, line: `${CLOCK}, 6 people`, inCall: 6, camera: true, tiles: SIX },
    <CallPeopleSheet open onClose={nothing} tiles={[SIX[0], SIX[1], SIX[5]]} away={away} me={me.name} />,
  ),
  "Group-person": group(
    { title: TOWER, line: `${CLOCK}, 6 people`, inCall: 6, camera: true, tiles: SIX },
    <GroupPersonSheet tile={SIX[2]} onClose={nothing} onPin={nothing} onMessage={nothing} onAskUnmute={nothing} />,
  ),
  "Group-leave": group(
    { title: TOWER, line: `${CLOCK}, 6 people`, inCall: 6, camera: true, tiles: SIX },
    <LeaveCallSheet open onClose={nothing} onLeave={nothing} onEnd={nothing} />,
  ),
  "More-one": one({}, more({ captions: { on: false, onPress: nothing }, recording: { record: done } })),
  "More-no-rights": one({}, more({})),
  "More-group": group(
    { title: TOWER, line: `${CLOCK}, 6 people`, inCall: 6, camera: true, tiles: SIX },
    more({ onPeople: nothing, captions: { on: true, onPress: nothing }, recording: { stop: done }, onSwitchCamera: nothing, speaker: { large: false, onChange: nothing } }),
  ),
  "More-huddle": group(
    { title: TOWER, line: `Huddle, ${CLOCK}, 6 people`, inCall: 6, camera: true, tiles: SIX },
    more({ onPeople: nothing, pushToTalk: { on: true, onChange: nothing } }),
  ),
  Sound: one(
    {},
    <SoundSheet
      open
      onClose={nothing}
      routes={{
        loading: false,
        choose: yes,
        choices: [
          { route: "speaker", kind: "speaker", name: "Speaker", inUse: false },
          { route: "earpiece", kind: "earpiece", name: "Phone at the ear", inUse: true },
          { route: "bluetooth", kind: "bluetooth", name: "Bluetooth", inUse: false },
          { route: "headset", kind: "headset", name: "Headset with wire", inUse: false },
        ],
      }}
    />,
  ),
  "Recording-notice": one({ banner: sign }, <RecordingNoticeSheet view={RECORDING} onOk={nothing} onLeave={nothing} />),
  "Recording-question": one({}, <ConsentSheet inCall view={{ ...RECORDING, state: "consent_pending" }} onAnswer={nothing} />),
  "Recording-sign": one({ banner: sign, video: true }),
  Captions: one({ banner: sign, captions: band }),
  "Captions-empty": one({ captions: <CaptionBand live lines={[]} style={{ marginHorizontal: space.md }} /> }),
  "Mini-top-left": mini("top-left"),
  "Mini-top-right": mini("top-right"),
  "Mini-bottom-left": mini("bottom-left"),
  "Mini-bottom-right": mini("bottom-right", { microphone: { on: false, onPress: nothing } }),
  "Mini-video": mini("bottom-right", {
    person: { id: "tower", name: TOWER },
    group: true,
    presenting: { stopping: false, onStop: nothing },
    picture: (
      <View style={{ width: "100%", aspectRatio: 4 / 3 }}>
        <CallTile person={SIX[0].person} trackRef={live} shown speaking tileSize="small" above style={{ flex: 1 }} />
      </View>
    ),
  }),
  "Mini-weak": mini("bottom-right", { state: { text: "Weak network. Connecting again…", told: true, weak: true } }),
  ChatOneInCall: chat(<CallReturnLine callId="example" name="Aditi" video={false} onOpen={nothing} />),
  "Chat-huddle-line": chat(<CallReturnLine callId="example" name="Site office" room video={false} onOpen={nothing} />, false),
  "Room-empty": chat(room(roomState([])), false),
  "Room-two": chat(room(roomState(["aditi", "dev"])), false),
  "Room-archived": chat(room(roomState([], { voiceRoom: { ...roomState([]).voiceRoom, state: "archived" } })), false),
  "Room-only-reading": chat(room(roomState(["aditi", "dev"], { canJoin: false })), false),
  "Hold-to-talk": holding(false),
  "Hold-to-talk-pressed": holding(true),
};

function holding(talking: boolean): Example {
  return {
    draw: () => (
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: color.bar }}>
        <CallRow>
          <HoldToTalk talk={{ talking, press: yes, release: yes } as unknown as Parameters<typeof HoldToTalk>[0]["talk"]} />
          <EndCall group onPress={nothing} />
        </CallRow>
      </View>
    ),
  };
}
