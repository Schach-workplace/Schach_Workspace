// M8-T04 to T06: everything a call between two shows while it is on the full page: first that it rings, then
// the call. It is drawn inside <RunningCallSurface>, so it does not exist while the call is small.
import { useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VideoTrack, isTrackReference } from "@livekit/react-native";
import { qualityIndicator } from "../../../../../shared/communication/callVideo";
import { useNativeStage } from "../../../calls/stage/useNativeStage";
import { CallNotice } from "../../../ui/CallNotice";
import type { CallPerson } from "../../../ui/CallerCard";
import { color } from "../../../ui/theme";
import { PresentingLayer } from "../../meetings/room/PresentingLayer";
import { PresentQuestion } from "../../meetings/room/PresentQuestion";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallRoom } from "../engine/callRoomContext";
import type { CallFacts } from "../engine/useCallFacts";
import { useCallMedia } from "../engine/useCallMedia";
import type { CallRequests } from "../engine/useCallRequests";
import { CallControls } from "../parts/CallControls";
import { firstName, useCallClock } from "../parts/callTime";
import type { CallPanel } from "../parts/CallToolPanel";
import { useCallNotices } from "../parts/useCallNotices";
import { useNewMessages } from "../parts/useNewMessages";
import { CaptionLines, RecordingLine } from "../sheets/CallSigns";
import { CallToolSheets } from "../sheets/CallToolSheets";
import type { CallTools } from "../sheets/useCallTools";
import { callErrorText } from "../start/callErrors";
import { CallScreen } from "./CallScreen";
import { RingingScreen } from "./RingingScreen";
import { useOpenChat } from "./useOpenChat";
import { VideoStage } from "./VideoStage";
import { VoiceStage } from "./VoiceStage";

export type OneCallPageProps = {
  person: CallPerson;
  facts: CallFacts | null;
  /** I called and nobody talks yet. */
  ringing: boolean;
  /** Presenting, video in a voice call, "turn on your microphone". */
  requests: CallRequests;
  /** Recording and captions. */
  tools: CallTools;
  /** End, or Cancel while it rings. */
  onEnd: () => void;
};

export function OneCallPage({ person, facts, ringing, requests, tools, onEnd }: OneCallPageProps) {
  const w = useWorkspace();
  const room = useCallRoom();
  const { video, publish, connection, interruption, reconnecting } = room;
  const { conversationId = "" } = connection.call;
  const { present, instead, askUnmute, turnOnVideo } = requests;
  const media = useCallMedia(room);
  const { view, dispatch, memory, setMinimized } = room.window;
  const stage = useNativeStage({ view, dispatch, memory, media: room.media, prioritizeShare: true });
  const [panel, setPanel] = useState<CallPanel>("");
  const [told, setTold] = useState("");
  const [asksInstead, setAsksInstead] = useState(false);
  const [cameraWorked, setCameraWorked] = useState(false);
  const clock = useCallClock(facts?.answeredAt);
  const news = useNewMessages(room.company, conversationId);
  const openChat = useOpenChat();
  if (media.cameraOn && !cameraWorked) setCameraWorked(true);

  const name = firstName(person.name);
  const people = [...stage.people.values()];
  const own = people.find((one) => one.local && one.source === "camera");
  const other = people.find((one) => !one.local && one.source === "camera");
  const presents =
    people.some((one) => !one.local && one.source === "screen_share" && one.hasVideo) ||
    (!!person.id && facts?.presenterId === person.id);
  const screen = people.find((one) => !one.local && one.source === "screen_share" && one.hasVideo);
  // The screen of the other person over the whole phone
  const [full, setFull] = useState(false);
  const { top } = useSafeAreaInsets();
  if (full && !screen) setFull(false);
  const muted = !!other?.micOff;
  const may = (source: string) => !publish || publish.sources.includes(source);
  const warning = connection.prejoin?.warning ?? "";
  const cameraBlocked = !cameraWorked && warning.startsWith("Camera access is off");

  const onAskUnmute = muted && person.id && askUnmute ? () => void askUnmute(person.id, name) : undefined;
  const turnOn = (on: boolean, change: () => Promise<void>) => {
    if (!on && !media.changing) void change();
  };

  const notices = useCallNotices({
    other: name,
    video,
    microphoneOn: media.microphoneOn,
    maySpeak: may("microphone"),
    cameraOn: media.cameraOn,
    cameraBlocked,
    onMicrophone: () => turnOn(media.microphoneOn, media.toggleMicrophone),
    onCamera: () => turnOn(media.cameraOn, media.toggleCamera),
    onSettings: () => void Linking.openSettings(),
    reconnecting,
    otherMuted: muted,
    onAskUnmute,
    presenter: presents ? name : undefined,
    askedBy: requests.askedBy,
    askedAt: requests.askedAt,
    videoIsNew: requests.videoIsNew ? `${name} turned on video. Your camera stays off.` : undefined,
    told: [
      told,
      requests.told,
      cameraBlocked ? "" : warning,
      present.state.notice,
      room.media.notice,
      room.deviceNotice,
      interruption.notice,
      tools.recording.error ? callErrorText(tools.recording.error) : "",
    ],
    problems: [room.error, media.problem, requests.problem],
  });
  const toPanel = (next: CallPanel) => () => setPanel((now) => (now === next ? "" : next));
  const toChat = () => {
    openChat(conversationId);
    setMinimized(true);
  };

  const tool = (
    <>
      <CallToolSheets
        open={panel}
        onClose={() => setPanel("")}
        onChat={toChat}
        onSwitchCamera={media.canSwitchCamera ? () => void media.switchCamera() : undefined}
        tools={tools}
        onLeave={onEnd}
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
    </>
  );
  const controls = (
    <CallControls
      media={media}
      microphone={may("microphone")}
      camera={video && may("camera")}
      onTurnOnVideo={ringing || !turnOnVideo ? undefined : () => void turnOnVideo()}
      turningOnVideo={requests.turning}
      share={requests.mayPresent && !ringing ? present : undefined}
      otherPresents={presents}
      onPresentInstead={instead ? () => setAsksInstead(true) : undefined}
      onCannotPresent={setTold}
      onSound={toPanel("sound")}
      onMore={ringing ? undefined : toPanel("more")}
      onEnd={onEnd}
      ringing={ringing}
    />
  );

  if (ringing) {
    const picture = own && stage.refs.get(own.key);
    const live = w.foreground && own?.hasVideo && picture && isTrackReference(picture) && picture.publication.track ? picture : null;
    return (
      <RingingScreen
        person={person}
        video={video}
        connecting={facts?.word === "connecting"}
        calling={!!facts?.invited?.some(({ userId, state }) => userId === person.id && state === "invited")}
        camera={
          live ? (
            <VideoTrack trackRef={live} style={StyleSheet.absoluteFill} objectFit="cover" mirror={room.facing === "user"} />
          ) : undefined
        }
        over={
          <>
            <CallNotice notices={notices} low />
            {tool}
          </>
        }
        controls={controls}
      />
    );
  }
  if (full && screen)
    return (
      <View style={styles.full}>
        {/* There is no bar here, and the red sign stays */}
        <View style={tools.recording.recording ? { paddingTop: top } : undefined}>
          <RecordingLine recording={tools.recording} />
        </View>
        <PresentingLayer
          presenter={{ name: person.name, trackRef: w.foreground ? stage.refs.get(screen.key) : undefined }}
          watchers={0}
          onStop={() => {}}
          stopping={false}
          full
          onFull={setFull}
        />
      </View>
    );
  return (
    <CallScreen
      title={person.name}
      video={video}
      clock={clock}
      reconnecting={reconnecting}
      onBack={toChat}
      people={Math.max(stage.count, 1)}
      onChat={toChat}
      news={news}
      banner={<RecordingLine recording={tools.recording} />}
      captions={<CaptionLines captions={tools.captions} />}
      stage={
        video ? (
          <VideoStage
            person={person}
            myName={w.session?.user.name}
            stage={stage}
            foreground={w.foreground}
            facing={room.facing}
            reconnecting={reconnecting}
            onOwnCamera={() => void media.toggleCamera()}
            onFullScreen={() => setFull(true)}
          />
        ) : (
          <VoiceStage
            person={person}
            clock={clock}
            speaking={!!other && stage.signals.active === other.identity}
            muted={muted}
            onAskUnmute={onAskUnmute}
            weakNetwork={!!other && !!qualityIndicator(stage.signals.quality.get(other.identity))?.weak}
            reconnecting={reconnecting}
          />
        )
      }
      notices={notices}
      panel={tool}
      controls={controls}
    />
  );
}

const styles = StyleSheet.create({ full: { flex: 1, backgroundColor: color.bar } });
