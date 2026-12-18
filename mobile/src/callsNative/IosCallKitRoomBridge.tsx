// T031.03: keeps CallKit and the LiveKit room of the active call in step.
// Rendered inside LiveKitRoom (ActiveCall) on iOS; renders nothing.
// - CallKit's mute button mutes the room's microphone, and the in-app
//   microphone toggle moves CallKit's mute button;
// - remote media arriving marks an outgoing CallKit call as connected.
import { useEffect } from "react";
import { useRoomContext } from "@livekit/react-native";
import { activeIosCallKitCoordinator } from "./iosCallKitState";

type BridgeRoom = {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
  localParticipant: { isMicrophoneEnabled: boolean; setMicrophoneEnabled(enabled: boolean): Promise<unknown> };
};

// livekit-client RoomEvent names (plain strings, as in shared callLifecycle).
const TRACK_SUBSCRIBED = "trackSubscribed";
const TRACK_MUTED = "trackMuted";
const TRACK_UNMUTED = "trackUnmuted";
const LOCAL_TRACK_PUBLISHED = "localTrackPublished";

/** The bridge logic, separate from React for tests. Returns its cleanup. */
export function bindIosCallKitRoom(room: BridgeRoom, callId: string) {
  const coordinator = activeIosCallKitCoordinator();
  if (!coordinator) return () => {};
  const stopMute = coordinator.onMuteRequest(callId, (muted) => {
    void room.localParticipant.setMicrophoneEnabled(!muted).catch(() => {});
  });
  const localMute = () => coordinator.localMuteChanged(callId, !room.localParticipant.isMicrophoneEnabled);
  const connected = () => coordinator.mediaConnected(callId);
  room.on(TRACK_MUTED, localMute);
  room.on(TRACK_UNMUTED, localMute);
  room.on(LOCAL_TRACK_PUBLISHED, localMute);
  room.on(TRACK_SUBSCRIBED, connected);
  return () => {
    stopMute();
    room.off(TRACK_MUTED, localMute);
    room.off(TRACK_UNMUTED, localMute);
    room.off(LOCAL_TRACK_PUBLISHED, localMute);
    room.off(TRACK_SUBSCRIBED, connected);
  };
}

export function IosCallKitRoomBridge({ callId }: { callId: string }) {
  const room = useRoomContext() as unknown as BridgeRoom;
  useEffect(() => bindIosCallKitRoom(room, callId), [room, callId]);
  return null;
}
