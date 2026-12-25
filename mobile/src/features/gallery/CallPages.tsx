// The pages of a running call and meeting with fixed values, from the same parts as OneCallPage.tsx,
// GroupCallScreen.tsx and MeetingLayer.tsx. Those three need a real call, so the developer page cannot open them.
import { useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { CallNotice, type CallNoticeData } from "../../ui/CallNotice";
import { useMessage, type AppMessage } from "../../ui/Message";
import { color } from "../../ui/theme";
import type { Person } from "../../ui/Avatar";
import type { GroupTile } from "../calls/group/groupModel";
import { GroupStage } from "../calls/group/GroupStage";
import { CallScreen } from "../calls/one/CallScreen";
import { RingingScreen } from "../calls/one/RingingScreen";
import { VideoStage } from "../calls/one/VideoStage";
import { VoiceStage } from "../calls/one/VoiceStage";
import { CallControls, type CallControlsProps } from "../calls/parts/CallControls";
import { firstName } from "../calls/parts/callTime";
import { CallTopBar } from "../calls/parts/CallTopBar";
import { VideoTrack } from "../calls/parts/livePicture";
import { callNotices } from "../calls/parts/useCallNotices";
import { KnockCard, type KnockCardProps } from "../meetings/guests/KnockCard";
import { peopleCount } from "../meetings/room/meetingPeople";
import { MeetingStage } from "../meetings/room/MeetingStage";
import { MeetingTopBar } from "../meetings/room/MeetingTopBar";
import { PresentingLayer } from "../meetings/room/PresentingLayer";
import { SmallTiles } from "../meetings/room/SmallTiles";
import { meetingNotices } from "../meetings/room/useMeetingNotices";
import { CLOCK, live, me, media, share, source, videoStage, type TileLook } from "./callExamples";
import { aditi, nothing } from "./examples";

type Row = Partial<CallControlsProps>;
const controls = (row: Row) => (
  <CallControls media={media(true, false)} share={share()} onSound={nothing} onMore={nothing} onEnd={nothing} {...row} />
);

export type OneCallExampleProps = {
  person?: Person;
  video?: boolean;
  microphone?: boolean; // mine
  camera?: boolean;
  other?: TileLook;
  reconnecting?: boolean;
  row?: Row;
  banner?: ReactNode;
  captions?: ReactNode;
};

export function OneCallExample({
  person = aditi,
  video = false,
  microphone = true,
  camera = video,
  other = { video, speaking: true },
  reconnecting = false,
  row,
  banner,
  captions,
}: OneCallExampleProps) {
  const notices = callNotices({
    other: firstName(person.name),
    video,
    microphoneOn: microphone,
    cameraOn: camera,
    onMicrophone: nothing,
    onCamera: nothing,
    onSettings: nothing,
    reconnecting,
    otherMuted: other.muted,
    onAskUnmute: nothing,
  });
  return (
    <CallScreen
      title={person.name}
      video={video}
      clock={CLOCK}
      reconnecting={reconnecting}
      onBack={nothing}
      people={2}
      onChat={nothing}
      news
      banner={banner}
      captions={captions}
      stage={
        video ? (
          <VideoStage
            person={person}
            myName={me.name}
            stage={videoStage(other, { video: camera, muted: !microphone }, person)}
            foreground
            facing="user"
            reconnecting={reconnecting}
            onOwnCamera={nothing}
          />
        ) : (
          <VoiceStage
            person={person}
            clock={CLOCK}
            speaking={other.speaking}
            muted={other.muted}
            onAskUnmute={nothing}
            weakNetwork={other.weak}
            reconnecting={reconnecting}
          />
        )
      }
      notices={notices}
      controls={controls({ media: media(microphone, camera), camera: video, onTurnOnVideo: nothing, ...row })}
    />
  );
}

export type RingingExampleProps = { person: Person; video?: boolean; connecting?: boolean; calling?: boolean };

export function RingingExample({ person, video = false, connecting = false, calling = false }: RingingExampleProps) {
  return (
    <RingingScreen
      person={person}
      video={video}
      connecting={connecting}
      calling={calling}
      camera={video ? <VideoTrack trackRef={undefined} style={StyleSheet.absoluteFill} /> : undefined}
      controls={controls({ media: media(true, video), camera: video, share: undefined, onMore: undefined, ringing: true })}
    />
  );
}

export type GroupCallExampleProps = {
  title: string;
  line: string;
  inCall: number;
  tiles: readonly GroupTile[];
  camera?: boolean;
  page?: number;
  notices?: readonly CallNoticeData[];
};

export function GroupCallExample({ title, line, inCall, tiles, camera = false, page = 0, notices = [] }: GroupCallExampleProps) {
  const { trackOf, shown } = source();
  return (
    <View style={styles.page}>
      <CallTopBar title={title} subtitle={line} onBack={nothing} people={inCall} onPeople={nothing} onChat={nothing} news />
      <View style={styles.stage}>
        <GroupStage tiles={tiles} page={page} onPage={nothing} onTile={nothing} onOwnTile={nothing} trackOf={trackOf} shown={shown} myName={me.name} />
        <CallNotice notices={notices} low />
      </View>
      {controls({ group: true, media: media(true, camera), camera, onTurnOnVideo: nothing })}
    </View>
  );
}

export type MeetingExampleProps = {
  title?: string;
  tiles: readonly GroupTile[];
  camera?: boolean;
  waiting?: readonly string[]; // while no card is open
  presents?: Person | "me";
  asking?: KnockCardProps["asking"];
  hands?: readonly string[];
  banner?: ReactNode;
  captions?: ReactNode;
  children?: ReactNode; // a sheet
};

export function MeetingExample({
  title = "Podium drawings review",
  tiles,
  camera = false,
  waiting = [],
  presents,
  asking,
  hands,
  banner,
  captions,
  children,
}: MeetingExampleProps) {
  const count = tiles.length;
  const notices = meetingNotices({ onMicrophone: nothing, onCamera: nothing, onWaiting: nothing, onTakeOver: nothing, waiting });
  const from = source(hands);
  return (
    <View style={styles.page}>
      <MeetingTopBar
        title={title}
        subtitle={`${CLOCK}, ${count === 2 ? "video call" : peopleCount(count)}`}
        onBack={nothing}
        people={count}
        waiting={waiting.length || (asking?.knocks.length ?? 0)}
        onPeople={nothing}
        onChat={nothing}
        news
      />
      {banner}
      <View style={styles.page}>
        {presents ? (
          <PresentingLayer
            presenter={presents === "me" ? null : { name: presents.name, trackRef: live }}
            watchers={count - 1}
            onStop={nothing}
            stopping={false}
            onPresentInstead={nothing}
            full={false}
            onFull={nothing}
          />
        ) : null}
        <View style={[styles.stage, presents && styles.below]}>
          {presents ? <SmallTiles tiles={tiles} source={from} /> : <MeetingStage tiles={tiles} source={from} page={0} onPage={nothing} />}
          <CallNotice notices={notices} low={!!presents || count !== 2} />
        </View>
        {asking ? <KnockCard asking={asking} presenting={!!presents} onSeats={nothing} onSeeAll={nothing} /> : null}
      </View>
      {captions}
      {controls({
        group: true,
        media: media(true, camera),
        camera: true,
        share: share(presents === "me" ? "sharing" : "idle"),
        otherPresents: !!presents && presents !== "me",
      })}
      {children}
    </View>
  );
}

/** A message that comes with the page. */
export function Say({ message }: { message: AppMessage }) {
  const say = useMessage();
  useEffect(() => say(message), [say, message]);
  return null;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bar },
  stage: { flex: 1 },
  below: { minHeight: 90 },
});
