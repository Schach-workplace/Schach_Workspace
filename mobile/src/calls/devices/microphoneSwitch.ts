import type { PushToTalkMicrophone } from "../../../../shared/communication/huddles";

/** The part of a LiveKit local participant the microphone switch drives. */
export interface MicrophoneParticipant {
  setMicrophoneEnabled(enabled: boolean): Promise<unknown>;
}

/**
 * T032 device control: the call's one microphone switch on the phone (batch 2
 * integration with T034 push-to-talk). The microphone button and push-to-talk
 * both go through it, so the mute state, the T032.04 interruption controller
 * (told that the person changed the microphone, so an interruption never
 * undoes the choice) and push-to-talk agree. The audio input itself follows
 * the route the T032/T030 route controls chose.
 */
export function nativeMicrophoneSwitch(
  participant: MicrophoneParticipant,
  onUserChanged?: () => void,
): PushToTalkMicrophone {
  return {
    setMicrophoneEnabled: (enabled) => {
      onUserChanged?.();
      return participant.setMicrophoneEnabled(enabled);
    },
  };
}
