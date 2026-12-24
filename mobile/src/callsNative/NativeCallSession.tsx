// T030: rendered inside the active call's LiveKitRoom. Binds the room to the
// Telecom call (active, OS hang-up, OS mute) and shows the audio routes the
// OS reports, when Telecom owns the call; renders the AudioSession route
// controls otherwise.
import { useEffect, useState, type ReactNode } from "react";
import { useLocalParticipant, useRoomContext } from "@livekit/react-native";
import { CallIconButton } from "../ConnectPresentation";
import speakerIcon from "../../assets/tabs/speaker.png";
import headphonesIcon from "../../assets/tabs/headphones.png";
import phoneIcon from "../../assets/tabs/phone.png";
import { nativeCalls, onNativeAudio, onNativeCallAction, parseNativeAudioState, type NativeAudioState } from "./bridge";
import { bindNativeCallSession, nativeCallOwnsAudio, requestNativeRoute, routeChoices } from "./activeCall";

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

const ICONS = { speaker: speakerIcon, earpiece: phoneIcon, bluetooth: headphonesIcon, wired_headset: headphonesIcon, streaming: speakerIcon };

/**
 * Route controls. With Telecom: one button per endpoint the OS reports
 * (the current one is marked "in use"); a Bluetooth headset or a wired
 * headset appears and disappears as the OS reports it. Without Telecom:
 * `fallback`, the LiveKit AudioSession route controls (T032.01/.04).
 *
 * Integration (batch 2): exactly one owner of the route. While Telecom owns
 * the call's audio the fallback is never mounted, because its starting-route
 * and headset-following effects call AudioSession.selectAudioOutput, which
 * would fight Telecom's own routing; until the OS reports its endpoints
 * nothing is shown. `visible` hides the buttons (the app is in the
 * background); Telecom follows headsets itself.
 */
export function TelecomAudioRoutes({ callId, fallback, visible = true }: { callId: string; fallback: ReactNode; visible?: boolean }) {
  const state = useNativeAudioState(callId);
  const choices = routeChoices(state);
  if (!nativeCallOwnsAudio(callId)) return <>{fallback}</>;
  if (!visible || !state.owned || choices.length === 0) return null;
  return (
    <>
      {choices.map((choice) => (
        <CallIconButton
          key={choice.route}
          label={choice.selected ? `${choice.label} (in use)` : choice.label}
          icon={ICONS[choice.route]}
          tone={choice.selected ? "answer" : "inCall"}
          testID={`call-route-${choice.route}`}
          onPress={() => void requestNativeRoute(choice.route)}
        />
      ))}
    </>
  );
}
