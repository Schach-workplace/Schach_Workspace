// M8-T08: the page of a running group call, inside <RunningCallSurface> (see GroupCall.tsx). It does not exist while
// the call is small. A voice call has the same tiles with the letters of the names.
import { useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { CallNotice } from "../../../ui/CallNotice";
import { color, space } from "../../../ui/theme";
import { PresentQuestion } from "../../meetings/room/PresentQuestion";
import { StageSheet } from "../../meetings/webinar/StageSheet";
import type { StageState } from "../../meetings/webinar/useStage";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallRoom } from "../engine/callRoomContext";
import { useCallMedia } from "../engine/useCallMedia";
import type { CallRequests } from "../engine/useCallRequests";
import { useOpenChat } from "../one/useOpenChat";
import { CallControls } from "../parts/CallControls";
import { firstName, useCallClock } from "../parts/callTime";
import type { CallPanel } from "../parts/CallToolPanel";
import { CallTopBar } from "../parts/CallTopBar";
import { useCallNotices } from "../parts/useCallNotices";
import { useNewMessages } from "../parts/useNewMessages";
import { CaptionLines, RecordingLine } from "../sheets/CallSigns";
import { CallToolSheets } from "../sheets/CallToolSheets";
import type { CallTools } from "../sheets/useCallTools";
import { callErrorText } from "../start/callErrors";
import { CallPeopleSheet } from "./CallPeopleSheet";
import { groupLine, largeTile } from "./groupModel";
import { GroupPersonSheet } from "./GroupPersonSheet";
import { GroupStage } from "./GroupStage";
import { LeaveCallSheet, useLeaveCall } from "./LeaveCallSheet";
import { useDirectChat } from "./useDirectChat";
import type { GroupPeople } from "./useGroupPeople";
import { useGroupStage } from "./useGroupStage";

export type GroupCallScreenProps = {
  group: GroupPeople;
  requests: CallRequests; // presenting, video in a voice call, "turn on your microphone"
  tools: CallTools; // recording and captions
  stageState?: StageState; // only on a stage: who speaks and who only listens
};

export function GroupCallScreen({ group, requests, tools, stageState }: GroupCallScreenProps) {
  const w = useWorkspace();
  const room = useCallRoom();
  const { video, session, onStage, publish, connection, window: place } = room;
  const { conversationId = "", mode } = connection.call;
  const { facts, people, nameOf, myName } = group;
  const { present, instead, askUnmute, turnOnVideo } = requests;
  const media = useCallMedia(room);
  const { talk } = media;
  const stage = useGroupStage({ window: place, media: room.media, people, nameOf });
  const clock = useCallClock(facts?.answeredAt);
  const news = useNewMessages(room.company, conversationId);
  const openChat = useOpenChat();
  const message = useDirectChat(() => place.setMinimized(true));
  const leaving = useLeaveCall(room);
  const [panel, setPanel] = useState<CallPanel>("");
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [chosen, setChosen] = useState("");
  const [told, setTold] = useState("");
  const [asksInstead, setAsksInstead] = useState(false);
  const [large, setLarge] = useState(false);
  const [lastSpeaker, setLastSpeaker] = useState("");
  const [cameraWorked, setCameraWorked] = useState(false);
  if (media.cameraOn && !cameraWorked) setCameraWorked(true);
  const speaks = stage.tiles.find(({ speaking, person }) => speaking && !person.local)?.key;
  if (speaks && speaks !== lastSpeaker) setLastSpeaker(speaks);

  const may = (source: string) => !publish || publish.sources.includes(source);
  const mayShow = video && may("camera");
  const warning = connection.prejoin?.warning ?? "";
  const cameraBlocked = !cameraWorked && warning.startsWith("Camera access is off");
  const presenter = stage.tiles.find(({ person }) => person.source === "screen_share" && !person.local)?.person.name;
  const turnOn = (on: boolean, change: () => Promise<void>) => {
    if (!on && !media.changing) void change();
  };
  const notices = useCallNotices({
    other: "The others",
    video: mayShow,
    microphoneOn: media.microphoneOn,
    // With push to talk the microphone is off on purpose
    maySpeak: may("microphone") && !media.talkOn,
    cameraOn: media.cameraOn,
    cameraBlocked,
    onMicrophone: () => turnOn(media.microphoneOn, media.toggleMicrophone),
    onCamera: () => turnOn(media.cameraOn, media.toggleCamera),
    onSettings: () => void Linking.openSettings(),
    reconnecting: room.reconnecting,
    presenter: presenter && firstName(presenter),
    askedBy: requests.askedBy,
    askedAt: requests.askedAt,
    videoIsNew: requests.videoIsNew ? "Somebody turned on video. Your camera stays off." : undefined,
    told: [
      told,
      requests.told,
      cameraBlocked ? "" : warning,
      present.state.notice,
      room.media.notice,
      room.deviceNotice,
      room.interruption.notice,
      tools.recording.error ? callErrorText(tools.recording.error) : "",
    ],
    problems: [room.error, media.problem, room.media.failure, requests.problem],
  }).map((notice) =>
    // The shared sentence is made for one person: "Aditi sees your initials."
    notice.id === "camera-off" ? { ...notice, text: "Your camera is off. The others see your initials." } : notice,
  );

  const kindOfRoom = onStage ? "Stage" : session ? (mode === "voice_room" ? "Voice room" : "Huddle") : "";
  const line = groupLine({
    facts,
    ringing: stage.away.filter(({ state }) => state === "ringing" || state === "calling").length,
    inCall: stage.inCall,
    clock,
    trouble: room.reconnecting || room.media.failure ? room.status : "",
    place: kindOfRoom,
  });
  const toPanel = (next: CallPanel) => () => setPanel((now) => (now === next ? "" : next));
  const canSwitch = mayShow && media.canSwitchCamera;
  const toPeople = () => setPeopleOpen(true);
  const toChat = () => {
    openChat(conversationId);
    place.setMinimized(true);
  };
  const only = large ? largeTile(stage.tiles, lastSpeaker) : undefined;

  return (
    <View testID="group-call" style={styles.page}>
      <CallTopBar
        title={room.name}
        subtitle={line}
        onBack={() => place.setMinimized(true)}
        people={stage.inCall}
        onPeople={toPeople}
        onChat={toChat}
        news={news}
      />
      <RecordingLine recording={tools.recording} />
      <View style={styles.stage}>
        <GroupStage
          tiles={only ? [only] : stage.tiles}
          page={only ? 0 : stage.page}
          onPage={(page) => place.dispatch({ type: "page", page })}
          onTile={({ key }) => setChosen(key)}
          onOwnTile={mayShow ? () => void media.toggleCamera() : undefined}
          trackOf={stage.trackOf}
          shown={stage.shown}
          facing={room.facing}
        />
        <CallNotice notices={notices} low />
      </View>
      <CaptionLines captions={tools.captions} />
      <CallControls
        group
        media={media}
        microphone={may("microphone")}
        camera={mayShow}
        onTurnOnVideo={turnOnVideo && (() => void turnOnVideo())}
        turningOnVideo={requests.turning}
        share={requests.mayPresent ? present : undefined}
        otherPresents={stage.otherPresents || !!instead}
        onPresentInstead={instead ? () => setAsksInstead(true) : undefined}
        onCannotPresent={setTold}
        onSound={toPanel("sound")}
        onMore={toPanel("more")}
        onEnd={leaving.press}
      />
      <CallToolSheets
        open={panel}
        onClose={() => setPanel("")}
        onPeople={toPeople}
        onChat={toChat}
        onSwitchCamera={canSwitch ? () => void media.switchCamera() : undefined}
        speaker={
          large || stage.tiles.length > 2
            ? {
                large,
                onChange: (next) => {
                  // The first page has the person who speaks, so their picture is received
                  place.dispatch({ type: "page", page: 0 });
                  setLarge(next);
                },
              }
            : undefined
        }
        pushToTalk={talk ? { on: media.talkOn, onChange: (on) => void talk.setEnabled(on) } : undefined}
        tools={tools}
        onLeave={room.leave}
      />
      {asksInstead && instead ? (
        <PresentQuestion
          why="instead"
          presenter={instead.name}
          onPresent={() => {
            setAsksInstead(false);
            instead.start();
          }}
          onClose={() => setAsksInstead(false)}
        />
      ) : null}
      {stageState ? (
        <StageSheet
          open={peopleOpen}
          onClose={() => setPeopleOpen(false)}
          company={room.company}
          conversation={conversationId}
          userId={w.session?.user.id ?? ""}
          stage={stageState}
          nameOf={nameOf}
        />
      ) : (
        <CallPeopleSheet
          open={peopleOpen}
          onClose={() => setPeopleOpen(false)}
          tiles={stage.tiles}
          away={stage.away}
          me={myName}
        />
      )}
      <GroupPersonSheet
        tile={stage.tiles.find(({ key }) => key === chosen) ?? null}
        onClose={() => setChosen("")}
        onPin={(key) => place.dispatch({ type: "pin", key })}
        onMessage={(userId, name) => void message(userId, name)}
        onAskUnmute={askUnmute && ((userId, name) => void askUnmute(userId, firstName(name)))}
      />
      <LeaveCallSheet {...leaving.sheet} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bar },
  stage: { flex: 1, paddingTop: space.sm },
});
