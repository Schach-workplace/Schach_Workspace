import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Button } from "../../ui/Button";
import { CallControl } from "../../ui/CallControl";
import { CallLine } from "../../ui/CallLine";
import { CallNotice, type CallNoticeData } from "../../ui/CallNotice";
import { CallRow } from "../../ui/CallRow";
import { CallerCard } from "../../ui/CallerCard";
import { EndCall } from "../../ui/EndCall";
import { MicLevel } from "../../ui/MicLevel";
import { VideoTile } from "../../ui/VideoTile";
import { icons } from "../../ui/icons";
import { color, space } from "../../ui/theme";
import { Frame, NoInsets, Part, State } from "./Show";
import { LONG_NAME, aditi, ananya, dev, kiran, longPerson, nothing, picture } from "./examples";

export function CallsGroup() {
  return (
    <>
      <Controls />
      <Part name="VideoTile">
        <State id="tile-full" label="Speaking, mic off, camera on, weak network, long name" on="bar">
          <View style={styles.tiles}>
            <VideoTile person={aditi} speaking onPress={nothing} style={styles.tile} />
            <VideoTile person={dev} muted onPress={nothing} style={styles.tile} />
          </View>
          <View style={styles.tiles}>
            <VideoTile person={ananya} video={<Picture />} pinned onPress={nothing} style={styles.tile} />
            <VideoTile person={longPerson} weakNetwork muted onPress={nothing} style={styles.tile} />
          </View>
        </State>
        <State id="tile-small" label="Small, ringing, my own picture" on="bar" row>
          <VideoTile person={kiran} tileSize="small" speaking style={styles.small} />
          <VideoTile person={dev} tileSize="small" ringing style={styles.small} />
          <VideoTile person={aditi} tileSize="own" you video={<Picture />} onPress={nothing} />
        </State>
      </Part>
      <Notices />
      <Part name="CallerCard">
        <State id="caller-ringing" label="I call somebody" on="bar">
          <CallerCard person={aditi} state="Ringing" detail="Voice call" icon={icons.call} />
        </State>
        <State id="caller-incoming" label="Somebody calls me" on="bar">
          <CallerCard kind="incoming" person={ananya} state="Incoming video call" icon={icons.cameraOn} />
        </State>
        <State id="caller-group" label="A group calls, long name" on="bar">
          <CallerCard kind="incoming" group person={longPerson} state="Incoming voice call" icon={icons.call} />
        </State>
        <State id="caller-ended" label="The call is over" on="bar">
          <CallerCard kind="ended" person={aditi} state="Call ended" detail="12 minutes" icon={icons.leave} />
        </State>
        <State id="caller-problem" label="Nobody answered" on="bar">
          <CallerCard
            kind="ended"
            problem
            person={aditi}
            state="Aditi did not answer"
            detail="You can send a message or call again later."
            icon={icons.missedCall}
          />
        </State>
      </Part>
      <Part name="CallLine">
        <State id="call-line" label="A call runs, a meeting, long title" wide>
          <CallLine icon={icons.call} title="Aditi Rao" actionLabel="Return" onAction={nothing} />
          <CallLine
            icon={icons.meetings}
            title="Podium drawings review"
            text="You are still in this meeting"
            actionLabel="Return"
            onAction={nothing}
          />
          <CallLine icon={icons.cameraOn} title={LONG_NAME} text="On another phone" actionLabel="Move here" onAction={nothing} />
        </State>
      </Part>
      <Part name="MicLevel">
        <State id="mic-level" label="Checking, silent, quiet, loud, off, not allowed">
          <MicLevel state="checking" level={0} />
          <MicLevel state="on" level={0} />
          <MicLevel state="on" level={0.4} />
          <MicLevel state="on" level={1} />
          <MicLevel state="off" level={0} />
          <MicLevel state="blocked" level={0} />
        </State>
      </Part>
    </>
  );
}

function Controls() {
  const [mic, setMic] = useState(true);
  const [camera, setCamera] = useState(false);
  return (
    <Part name="CallControl, EndCall and CallRow">
      <NoInsets>
        <State id="call-row" label="A meeting: on, off, waiting for the phone" wide>
          <CallRow>
            <CallControl
              icon={mic ? icons.micOn : icons.micOff}
              label={mic ? "Mic on" : "Mic off"}
              spokenLabel={mic ? "Turn microphone off" : "Turn microphone on"}
              off={!mic}
              onPress={() => setMic(!mic)}
            />
            <CallControl
              icon={camera ? icons.cameraOn : icons.cameraOff}
              label={camera ? "Video on" : "Video off"}
              spokenLabel={camera ? "Turn camera off" : "Turn camera on"}
              off={!camera}
              onPress={() => setCamera(!camera)}
            />
            <CallControl icon={icons.sound} label="Sound" onPress={nothing} />
            <CallControl icon={icons.present} label="Present" busy onPress={nothing} />
            <CallControl icon={icons.moreActions} label="More" onPress={nothing} />
            <EndCall group onPress={nothing} />
          </CallRow>
        </State>
        <State id="call-row-one" label="A call between two" wide>
          <CallRow>
            <CallControl icon={icons.micOn} label="Mic on" onPress={nothing} />
            <CallControl icon={icons.sound} label="Sound" onPress={nothing} />
            <EndCall onPress={nothing} />
          </CallRow>
        </State>
        <State id="call-row-ringing" label="It still rings" wide>
          <CallRow>
            <CallControl icon={icons.sound} label="Sound" onPress={nothing} />
            <EndCall ringing onPress={nothing} />
          </CallRow>
        </State>
      </NoInsets>
    </Part>
  );
}

const WEAK: CallNoticeData = { id: "weak", icon: icons.noSignal, text: "Your network is weak", stays: true };
const AGAIN: CallNoticeData = { id: "again", icon: icons.working, text: "Connecting again", stays: true, busy: true };
const MUTED: CallNoticeData = {
  id: "mic-off",
  icon: icons.micOff,
  text: "Your microphone is off. Others cannot hear you.",
  action: { label: "Turn on", onPress: nothing },
  stays: true, // in a call it leaves after 5 seconds, here it waits for the picture
};

function Notices() {
  const [joined, setJoined] = useState(0);
  const passing: CallNoticeData[] = joined
    ? [{ id: `joined-${joined}`, icon: icons.letIn, text: "Kiran joined the meeting" }]
    : [];
  return (
    <Part name="CallNotice">
      <State id="call-notice" label="With a button, over the picture">
        <Frame height={260} on="bar">
          <VideoTile person={aditi} style={styles.fill} />
          <CallNotice notices={[MUTED]} />
        </Frame>
      </State>
      <State id="call-notice-low" label="Low, in a group and a voice call">
        <Frame height={120} on="bar">
          <CallNotice notices={[AGAIN]} low />
        </Frame>
      </State>
      <State id="call-notice-queue" label="A new one covers the one that stays, for 5 seconds">
        <Frame height={120} on="bar">
          <CallNotice notices={[WEAK, ...passing]} low />
        </Frame>
        <Button label="Somebody joins" onPress={() => setJoined(joined + 1)} testID="gallery-call-joined" style={styles.start} />
      </State>
    </Part>
  );
}

// Stands for the live picture of the camera
function Picture() {
  return <Image source={picture} resizeMode="cover" style={styles.picture} />;
}

const TILE_HEIGHT = 200;
const SMALL_TILE = 120;

const styles = StyleSheet.create({
  tiles: { flexDirection: "row", gap: space.sm },
  tile: { flex: 1, minHeight: TILE_HEIGHT },
  small: { width: SMALL_TILE, height: SMALL_TILE },
  fill: { flex: 1 },
  picture: { width: "100%", height: "100%", backgroundColor: color.photoStage },
  start: { alignSelf: "flex-start" },
});
