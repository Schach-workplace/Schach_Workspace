// M8-T04.2: the round buttons of a call, one to one and in a group. A button the person has no right for
// is not there; the others share its place.
import { createElement } from "react";
import { StyleSheet, View } from "react-native";
import { CallControl } from "../../../ui/CallControl";
import { CallRow } from "../../../ui/CallRow";
import { EndCall } from "../../../ui/EndCall";
import { icons } from "../../../ui/icons";
import type { useCallMedia } from "../engine/useCallMedia";
import type { ScreenShare } from "../engine/useScreenShare";
import { HoldToTalk } from "../huddle/HoldToTalk";

type Media = ReturnType<typeof useCallMedia>;

export type CallControlsProps = {
  media: Pick<Media, "microphoneOn" | "cameraOn" | "toggleMicrophone" | "toggleCamera"> & Partial<Pick<Media, "talk" | "talkOn">>;
  /** This person may speak. */
  microphone?: boolean;
  /** This person may turn on a camera. */
  camera?: boolean;
  /** Voice call: a tap on Video makes it a video call. Left out: this server cannot do it. */
  onTurnOnVideo?: () => void;
  /** Video begins now. */
  turningOnVideo?: boolean;
  /** Present. Left out: the call has no such button. */
  share?: ScreenShare;
  /** Somebody else presents: the button goes away and comes back afterwards. */
  otherPresents?: boolean;
  /** Then the button says "Present instead". The caller asks before the other screen goes away. */
  onPresentInstead?: () => void;
  /** Tells why the phone cannot present now. */
  onCannotPresent?: (words: string) => void;
  onSound: () => void;
  onMore?: () => void;
  onEnd: () => void;
  /** The others go on without me: Leave. */
  group?: boolean;
  /** Nobody has answered yet: Cancel. */
  ringing?: boolean;
};

export function CallControls({
  media,
  microphone = true,
  camera = false,
  onTurnOnVideo,
  turningOnVideo = false,
  share,
  otherPresents = false,
  onPresentInstead,
  onCannotPresent,
  onSound,
  onMore,
  onEnd,
  group = false,
  ringing = false,
}: CallControlsProps) {
  const sharing = share?.state.status === "sharing" || share?.state.status === "stopping";
  const present = share && share.capability.visible && (sharing || !otherPresents) ? share : null;
  const startPresenting = (one: ScreenShare) => {
    if (one.capability.supported && one.pickerReady && one.connected) void one.controller.start();
    else onCannotPresent?.(one.capability.limitation || one.guidance || "You can present when the call is connected.");
  };
  return (
    <View>
      {share?.Picker ? createElement(share.Picker, { ref: share.pickerRef, style: styles.picker }) : null}
      <CallRow>
        {microphone && media.talkOn && media.talk ? (
          <HoldToTalk talk={media.talk} />
        ) : microphone ? (
          <CallControl
            icon={media.microphoneOn ? icons.micOn : icons.micOff}
            label={media.microphoneOn ? "Mic on" : "Mic off"}
            spokenLabel={media.microphoneOn ? "Turn microphone off" : "Turn microphone on"}
            off={!media.microphoneOn}
            onPress={() => void media.toggleMicrophone()}
            testID="call-microphone"
          />
        ) : null}
        {camera ? (
          <CallControl
            icon={media.cameraOn ? icons.cameraOn : icons.cameraOff}
            label={media.cameraOn ? "Video on" : "Video off"}
            spokenLabel={media.cameraOn ? "Turn camera off" : "Turn camera on"}
            off={!media.cameraOn}
            onPress={() => void media.toggleCamera()}
            testID="call-camera"
          />
        ) : onTurnOnVideo ? (
          <CallControl
            icon={icons.cameraOff}
            label="Video off"
            spokenLabel="Turn on video. The others keep their camera off"
            off
            busy={turningOnVideo}
            onPress={onTurnOnVideo}
            testID="call-camera"
          />
        ) : null}
        {present ? (
          <CallControl
            icon={sharing ? icons.stopPresenting : icons.present}
            label={sharing ? "Stop" : "Present"}
            spokenLabel={sharing ? "Stop presenting" : present.state.status === "requesting" ? "Waiting for permission" : "Present your screen"}
            off={sharing}
            busy={present.state.status === "requesting" || present.state.status === "stopping"}
            onPress={() => (sharing ? void present.controller.stop() : startPresenting(present))}
            testID="call-present"
          />
        ) : share && onPresentInstead ? (
          <CallControl
            icon={icons.present}
            label="Present instead"
            spokenLabel="Present your screen in the place of the other one"
            onPress={onPresentInstead}
            testID="call-present"
          />
        ) : null}
        <CallControl icon={icons.sound} label="Sound" spokenLabel="Choose where you hear the call" onPress={onSound} testID="call-sound" />
        {onMore ? (
          <CallControl icon={icons.moreActions} label="More" spokenLabel="More actions" onPress={onMore} testID="call-more" />
        ) : null}
        <EndCall group={group} ringing={ringing} onPress={onEnd} testID="call-end" />
      </CallRow>
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { position: "absolute", width: 1, height: 1, opacity: 0 },
});
