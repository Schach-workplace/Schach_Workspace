// M9-T10.2: my microphone and camera when a host switched them off (before: CallModerationBar.tsx). Nobody can turn
// them on for me. After my own press they come on as soon as the call allows it, but never later than 30 seconds.
import { useCallback, useEffect, useRef } from "react";
import { useLocalParticipant, useLocalParticipantPermissions } from "@livekit/react-native";
import { mayPublishNow, tokenMayPublish, type RestoreAction } from "../../../../../shared/communication/callPermissions";
import { useMessage } from "../../../ui/Message";
import type { CallRoomState } from "../../calls/engine/callRoomContext";
import type { useCallMedia } from "../../calls/engine/useCallMedia";

export const RESTORE_MS = 30_000;

const deviceOf = (action: RestoreAction) => (action === "unmute_self" ? "microphone" : "camera");

export function useOwnRights({ moderation, publish, media }: Pick<CallRoomState, "moderation" | "publish"> & {
  media: ReturnType<typeof useCallMedia>;
}) {
  const say = useMessage();
  const permissions = useLocalParticipantPermissions();
  const { localParticipant } = useLocalParticipant();
  const me = moderation.state?.me;
  const wanted = useRef(new Map<RestoreAction, number>());

  const apply = useCallback(() => {
    for (const [action, until] of [...wanted.current]) {
      if (Date.now() > until) {
        wanted.current.delete(action);
        continue;
      }
      if (!mayPublishNow(permissions, deviceOf(action))) continue;
      wanted.current.delete(action);
      const on =
        action === "unmute_self" ? localParticipant.setMicrophoneEnabled(true) : localParticipant.setCameraEnabled(true);
      // The buttons show the state of the phone and its own errors
      void Promise.resolve(on).catch(() => undefined);
    }
  }, [permissions, localParticipant]);
  useEffect(apply, [apply]);

  async function restore(action: RestoreAction) {
    if (!(await moderation.run(action, action))) return;
    wanted.current.set(action, Date.now() + RESTORE_MS);
    apply();
  }
  const onlyListen = () => say({ kind: "info", title: "You listen in this meeting", detail: "Many people are here. Raise your hand when you want to speak." });
  async function toggleMicrophone() {
    if (media.microphoneOn || !me?.audioMuted) return media.toggleMicrophone();
    if (me.listener) return onlyListen();
    if (me.canUnmute) return restore("unmute_self");
    say({ kind: "info", title: "The host keeps microphones off", detail: "Raise your hand when you want to speak." });
  }
  async function toggleCamera() {
    if (media.cameraOn || !me?.videoStopped) return media.toggleCamera();
    if (me.listener) return onlyListen();
    return restore("start_video_self");
  }
  const may = (source: "microphone" | "camera") =>
    tokenMayPublish(publish?.sources, source) || mayPublishNow(permissions, source);

  return {
    media: { ...media, toggleMicrophone, toggleCamera },
    /** The button is there. When a host switched it off, the button brings it back or says why not. */
    microphone: may("microphone") || !!me?.audioMuted,
    camera: may("camera") || !!me?.videoStopped,
  };
}
