// T030: rendered inside the active call's LiveKitRoom. Binds the room to the
// Telecom call (active, OS hang-up, OS mute) and reads the audio routes the
// OS reports, when Telecom owns the call. The choice of the route is in
// features/calls/sheets/useAudioRoutes.ts, which keeps one owner of the sound.
import { useEffect, useState } from "react";
import { useLocalParticipant, useRoomContext } from "@livekit/react-native";
import { nativeCalls, onNativeAudio, onNativeCallAction, parseNativeAudioState, type NativeAudioState } from "./bridge";
import { bindNativeCallSession, nativeCallOwnsAudio } from "./activeCall";

export function NativeCallSession({ callId, onHangUp }: { callId: string; onHangUp: () => void }) {
  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const owned = nativeCallOwnsAudio(callId);
  useEffect(() => {
    if (!owned) return;
    return bindNativeCallSession(room as never, callId, onHangUp, {
      setActive: (id) => void nativeCalls()?.setCallActive(id).catch(() => {}),
      setMicrophone: (enabled) => localParticipant.setMicrophoneEnabled(enabled),
      microphoneEnabled: () => localParticipant.isMicrophoneEnabled,
      onAction: onNativeCallAction,
      onAudio: onNativeAudio,
      others: () => [...room.remoteParticipants.values()].map(({ name }) => name ?? ""),
      report: ({ name, microphoneOff, weakNetwork }) =>
        void nativeCalls()?.updateCall?.(callId, name, microphoneOff, weakNetwork).catch(() => {}),
    });
    // Bound once per call: the mute state is read live, and onHangUp is stable
    // (useCallback in the call room), so the OS mute history is kept.
  }, [owned, room, callId, onHangUp, localParticipant]);
  return null;
}

/** The OS audio state while Telecom owns the call (updated by the OS). */
export function useNativeAudioState(callId: string): NativeAudioState {
  const [state, setState] = useState<NativeAudioState>({ owned: false, current: "", available: [], muted: false });
  const owned = nativeCallOwnsAudio(callId);
  useEffect(() => {
    if (!owned) return;
    let live = true;
    const stop = onNativeAudio((next) => {
      if (live) setState(next);
    });
    void nativeCalls()
      ?.audioState()
      .then((raw) => {
        if (live) setState(parseNativeAudioState(raw));
      })
      .catch(() => {});
    return () => {
      live = false;
      stop();
    };
  }, [owned, callId]);
  return state;
}
