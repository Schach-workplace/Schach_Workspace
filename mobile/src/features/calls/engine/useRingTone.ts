// M8-T06.3: what is heard while it rings. waiting: the person who calls hears "tru tru". ringing: the
// person who is called hears a ring and feels it. It is silent at once when `sound` becomes null, when the
// page goes away, and as long as the phone's own call screen rings for the same call.
import { useEffect, useSyncExternalStore } from "react";
import { Platform, Vibration } from "react-native";
import { createAudioPlayer } from "expo-audio";
import { stopForCall } from "../../../callAudio";
import { callMediaModule } from "../../../calls/devices/nativeCallMedia";
import { nativelyRinging } from "../../../callsNative/inApp";
import { ringToneFile, type RingSound } from "./ringToneSound";

/** Pause, buzz, pause, buzz. It starts again until it is stopped. */
export const RING_VIBRATION = [0, 600, 400, 600, 1400];

// The phone's own call screen tells nobody when it begins to ring, so it is asked while the app rings
const PHONE_CHECK_MS = 500;
const askThePhone = (listener: () => void) => {
  const timer = setInterval(listener, PHONE_CHECK_MS);
  return () => clearInterval(timer);
};
const askNobody = () => () => undefined;

export function useRingTone(sound: RingSound | null, callId: string) {
  const phoneRings = useSyncExternalStore(sound === "ringing" ? askThePhone : askNobody, () => nativelyRinging(callId));
  // While I call, the sound of the phone already belongs to the call. Android keeps every other player silent
  // until the call is over, and on an iPhone a second player would close the call's sound and with it the
  // microphone (see callAudio.ts). So our own module plays the tone of the caller as a part of the call. An
  // iPhone without that module stays silent.
  const inCall = sound === "waiting" && !!callMediaModule()?.startWaitingTone;
  const play = sound === null || phoneRings || (sound === "waiting" && Platform.OS === "ios" && !inCall) ? null : sound;

  useEffect(() => {
    if (!play) return;
    let live = true;
    let player: ReturnType<typeof createAudioPlayer> | undefined;
    const phone = inCall ? callMediaModule() : null;
    const stop = () => {
      const was = live && !!player;
      live = false;
      if (play === "ringing") Vibration.cancel();
      phone?.stopWaitingTone?.();
      player?.pause();
      player?.remove();
      player = undefined;
      return was;
    };
    // The call takes the sound when it is answered. The waiting tone belongs to a call that has it already.
    const forget = play === "ringing" ? stopForCall(stop) : undefined;
    if (play === "ringing") Vibration.vibrate(RING_VIBRATION, true);
    void ringToneFile(play)
      .then((uri) => {
        if (!live) return;
        if (phone) return phone.startWaitingTone?.(uri);
        player = createAudioPlayer({ uri }, { keepAudioSessionActive: true });
        player.loop = true;
        player.play();
      })
      .catch(() => undefined); // no sound: the page still says that it rings
    return () => {
      forget?.();
      stop();
    };
  }, [play, callId, inCall]);
}
